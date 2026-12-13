import hashlib
import json
import os
import re
import secrets
import threading
import time
import uuid
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, ValidationError

import db
import privacy

router = APIRouter()

FILES = Path(os.getenv("DIARY_FILES", "/files"))
MAX_FILE_BYTES = 40 * 1024 * 1024
MAX_MEMORY_BYTES = 1_000_000
UPLOAD_HOURS = 1
CLEANUP_SECONDS = 60
EARLIEST_TIMEZONE = timezone(timedelta(hours=14))
PLAYABLE_OR_VIEWABLE = re.compile(r'(?!image/svg)(audio|video|image)/[a-z0-9.+-]+(; ?codecs="?[a-z0-9., +-]+"?)?', re.IGNORECASE)
NEVER_A_PAGE = {"Content-Disposition": "attachment", "Content-Security-Policy": "sandbox; default-src 'none'", "X-Content-Type-Options": "nosniff"}

Id = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,100}$")]


@dataclass(frozen=True)
class StoredMemory:
    memory: dict
    version: int


class VersionConflict(Exception):
    def __init__(self, current: StoredMemory | None):
        super().__init__("the memory changed")
        self.current = current


def _a_date(value: str) -> str:
    datetime.fromisoformat(value)
    return value


def _not_after_today(value: str) -> str:
    when = datetime.fromisoformat(value)
    if when.tzinfo is None:
        when = when.replace(tzinfo=EARLIEST_TIMEZONE)
    if when - datetime.now(timezone.utc) > timedelta(days=1):
        raise ValueError("future date")
    return value


class Shape(BaseModel):
    model_config = ConfigDict(strict=True, extra="allow")


class FollowUp(Shape):
    question: str
    answer: str
    audioId: Id | None = None


class Understanding(Shape):
    mode: str
    title: str
    summary: str
    emotions: list[str]
    category: str | None
    people: list[str]
    place: str | None


class Location(Shape):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    area: str | None = None
    areaLang: str | None = None


class Memory(Shape):
    id: Id
    createdAt: Annotated[str, AfterValidator(_a_date)]
    memoryDate: Annotated[str, AfterValidator(_not_after_today)]
    language: str
    originalTranscript: str
    editedTranscript: str | None = None
    transcriptStatus: Literal["confirmed"]
    engine: str
    followUps: list[FollowUp]
    ai: Understanding
    audioId: Id | None = None
    durationSec: float | None = None
    location: Location | None = None
    photos: list[Id] | None = None
    favourite: bool
    status: Literal["archived"] | None = None


def _checked(memory: dict) -> str:
    try:
        body = json.dumps(memory, ensure_ascii=False, allow_nan=False, sort_keys=True)
        body = body.encode("utf-16", "surrogatepass").decode("utf-16", "replace")
        Memory.model_validate_json(body)
    except ValidationError as e:
        raise RequestValidationError([{"loc": ("body", "memory", *x["loc"])} for x in e.errors(include_input=False)]) from None
    except (ValueError, RecursionError):
        raise RequestValidationError([{"loc": ("body", "memory")}]) from None
    if len(body.encode()) > MAX_MEMORY_BYTES:
        raise HTTPException(413, "memory is too large")
    return body


def _secret_hash(authorization: Annotated[str, Header()] = "") -> str:
    scheme, _, secret = authorization.partition(" ")
    if scheme.lower() != "bearer" or not secret:
        raise HTTPException(401, "unknown diary")
    return hashlib.sha256(secret.encode()).hexdigest()


def current_diary(_: Annotated[None, Depends(privacy.standard_only)], secret_hash: Annotated[str, Depends(_secret_hash)]) -> int:
    with db.transaction() as cursor:
        cursor.execute("SELECT id FROM diaries WHERE secret_hash = %s", (secret_hash,))
        found = cursor.fetchone()
    if not found:
        raise HTTPException(401, "unknown diary")
    return found[0]


CurrentDiary = Annotated[int, Depends(current_diary)]


def _lock(cursor, diary_id: int):
    if not cursor.execute("SELECT id FROM diaries WHERE id = %s FOR UPDATE", (diary_id,)):
        raise HTTPException(401, "unknown diary")


def _find(cursor, diary_id: int, memory_id: str) -> StoredMemory | None:
    cursor.execute("SELECT body, version FROM memories WHERE diary_id = %s AND memory_id = %s", (diary_id, memory_id))
    found = cursor.fetchone()
    return StoredMemory(json.loads(found[0]), found[1]) if found else None


def list_memories(diary_id: int) -> list[StoredMemory]:
    with db.transaction() as cursor:
        cursor.execute("SELECT body, version FROM memories WHERE diary_id = %s ORDER BY memory_id", (diary_id,))
        return [StoredMemory(json.loads(body), version) for body, version in cursor.fetchall()]


def get_memory(diary_id: int, memory_id: str) -> StoredMemory | None:
    with db.transaction() as cursor:
        return _find(cursor, diary_id, memory_id)


def put_memory(diary_id: int, memory: dict, base_version: int | None) -> StoredMemory:
    body = _checked(memory)
    wanted = json.loads(body)
    with db.transaction() as cursor:
        _lock(cursor, diary_id)
        current = _find(cursor, diary_id, wanted["id"])
        if current and current.memory == wanted:
            return current
        if base_version != (current.version if current else None):
            raise VersionConflict(current)
        cursor.execute("UPDATE diaries SET last_version = LAST_INSERT_ID(last_version + 1) WHERE id = %s", (diary_id,))
        version = cursor.lastrowid
        cursor.execute(
            "INSERT INTO memories (diary_id, memory_id, version, body) VALUES (%s, %s, %s, %s) AS new"
            " ON DUPLICATE KEY UPDATE version = new.version, body = new.body",
            (diary_id, wanted["id"], version, body),
        )
        return StoredMemory(wanted, version)


def _release_files(cursor, where: str, *values):
    cursor.execute(f"INSERT INTO files_to_remove SELECT stored_name, NOW() FROM files WHERE {where}", values)
    cursor.execute(f"DELETE FROM files WHERE {where}", values)


def _remove_released_files():
    with db.transaction() as cursor:
        cursor.execute("SELECT stored_name FROM files_to_remove WHERE remove_after <= NOW() FOR UPDATE SKIP LOCKED")
        for (stored_name,) in cursor.fetchall():
            (FILES / stored_name).unlink(missing_ok=True)
            cursor.execute("DELETE FROM files_to_remove WHERE stored_name = %s", (stored_name,))


def delete_memory(diary_id: int, memory_id: str, base_version: int | None = None) -> None:
    with db.transaction() as cursor:
        _lock(cursor, diary_id)
        current = _find(cursor, diary_id, memory_id)
        if current and base_version not in (None, current.version):
            raise VersionConflict(current)
        _release_files(cursor, "diary_id = %s AND memory_id = %s", diary_id, memory_id)
        cursor.execute("DELETE FROM memories WHERE diary_id = %s AND memory_id = %s", (diary_id, memory_id))
    _remove_released_files()


def delete_file(diary_id: int, file_id: str) -> None:
    with db.transaction() as cursor:
        _lock(cursor, diary_id)
        _release_files(cursor, "diary_id = %s AND file_id = %s", diary_id, file_id)
    _remove_released_files()


def _require_memory(cursor, diary_id: int, memory_id: str):
    if not _find(cursor, diary_id, memory_id):
        raise HTTPException(404, "no such memory")


def _expect_upload(diary_id: int, memory_id: str) -> str:
    stored_name = uuid.uuid4().hex
    with db.transaction() as cursor:
        _require_memory(cursor, diary_id, memory_id)
        cursor.execute("INSERT INTO files_to_remove VALUES (%s, NOW() + INTERVAL %s HOUR)", (stored_name, UPLOAD_HOURS))
    return stored_name


def _keep_upload(diary_id: int, memory_id: str, file_id: str, stored_name: str, content_type: str):
    with db.transaction() as cursor:
        _lock(cursor, diary_id)
        _require_memory(cursor, diary_id, memory_id)
        if not cursor.execute("DELETE FROM files_to_remove WHERE stored_name = %s", (stored_name,)):
            raise HTTPException(408, "the upload took too long")
        _release_files(cursor, "diary_id = %s AND file_id = %s", diary_id, file_id)
        cursor.execute(
            "INSERT INTO files (diary_id, file_id, memory_id, stored_name, content_type) VALUES (%s, %s, %s, %s, %s)",
            (diary_id, file_id, memory_id, stored_name, content_type),
        )


async def _write(chunks, path: Path):
    size = 0
    with path.open("wb") as stored:
        async for chunk in chunks:
            size += len(chunk)
            if size > MAX_FILE_BYTES:
                raise HTTPException(413, "file is too large")
            stored.write(chunk)
        if not size:
            raise HTTPException(422, "file is empty")
        stored.flush()
        await run_in_threadpool(os.fsync, stored.fileno())


@router.on_event("startup")
def keep_removing_released_files():
    def clean():
        while True:
            try:
                _remove_released_files()
            except Exception as e:
                db.log.warning("file cleanup will be retried: %s", type(e).__name__)
            time.sleep(CLEANUP_SECONDS)

    threading.Thread(target=clean, daemon=True).start()


@router.post("/api/diary", status_code=201, dependencies=[Depends(privacy.standard_only)])
def create_diary():
    secret = secrets.token_urlsafe(32)
    with db.transaction() as cursor:
        cursor.execute("INSERT INTO diaries (secret_hash) VALUES (%s)", (_secret_hash(f"Bearer {secret}"),))
    return {"secret": secret}


@router.delete("/api/diary", status_code=204)
def delete_diary(secret_hash: Annotated[str, Depends(_secret_hash)]):
    with db.transaction() as cursor:
        cursor.execute("SELECT id FROM diaries WHERE secret_hash = %s FOR UPDATE", (secret_hash,))
        found = cursor.fetchone()
        if found:
            _release_files(cursor, "diary_id = %s", found[0])
            cursor.execute("DELETE FROM diaries WHERE id = %s", found)
    _remove_released_files()


@router.get("/api/memories")
def read_memories(diary_id: CurrentDiary):
    return JSONResponse({"memories": [asdict(stored) for stored in list_memories(diary_id)]})


class PutMemoryIn(BaseModel):
    memory: dict
    baseVersion: int | None


@router.put("/api/memories/{memory_id}")
def write_memory(memory_id: Id, body: PutMemoryIn, diary_id: CurrentDiary):
    if body.memory.get("id") != memory_id:
        raise RequestValidationError([{"loc": ("body", "memory", "id")}])
    try:
        return {"version": put_memory(diary_id, body.memory, body.baseVersion).version}
    except VersionConflict as conflict:
        return JSONResponse(asdict(conflict.current) if conflict.current else None, 409)


@router.delete("/api/memories/{memory_id}", status_code=204)
def remove_memory(memory_id: Id, diary_id: CurrentDiary):
    delete_memory(diary_id, memory_id)


@router.get("/api/files")
def read_file_ids(diary_id: CurrentDiary):
    with db.transaction() as cursor:
        cursor.execute("SELECT file_id FROM files WHERE diary_id = %s ORDER BY file_id", (diary_id,))
        return {"ids": [file_id for (file_id,) in cursor.fetchall()]}


@router.put("/api/files/{file_id}", status_code=204)
async def write_file(file_id: Id, memoryId: Id, request: Request, diary_id: CurrentDiary):
    content_type = request.headers.get("content-type", "")
    if len(content_type) > 100 or not PLAYABLE_OR_VIEWABLE.fullmatch(content_type):
        content_type = "application/octet-stream"
    stored_name = await run_in_threadpool(_expect_upload, diary_id, memoryId)
    await _write(request.stream(), FILES / stored_name)
    await run_in_threadpool(_keep_upload, diary_id, memoryId, file_id, stored_name, content_type)


@router.get("/api/files/{file_id}")
def read_file(file_id: Id, diary_id: CurrentDiary):
    with db.transaction() as cursor:
        cursor.execute("SELECT stored_name, content_type FROM files WHERE diary_id = %s AND file_id = %s", (diary_id, file_id))
        found = cursor.fetchone()
    if not found or not (FILES / found[0]).exists():
        raise HTTPException(404, "no such file")
    return FileResponse(FILES / found[0], media_type=found[1], headers=NEVER_A_PAGE)


@router.delete("/api/files/{file_id}", status_code=204)
def remove_file(file_id: Id, diary_id: CurrentDiary):
    delete_file(diary_id, file_id)
