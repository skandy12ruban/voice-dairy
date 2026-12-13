import logging
import os
import threading
import time
from contextlib import contextmanager

import pymysql
from fastapi import HTTPException

log = logging.getLogger("diary")

CONNECTION = {
    "host": os.getenv("MYSQL_HOST", "mysql"),
    "port": int(os.getenv("MYSQL_PORT", "3306")),
    "user": "diary",
    "password": os.getenv("MYSQL_PASSWORD", "voice-diary"),
    "database": "diary",
    "connect_timeout": 3,
    "read_timeout": 15,
    "write_timeout": 15,
    "init_command": "SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED",
}
FAIL_FAST_SECONDS = 2
MAX_AT_ONCE = 25

TABLES = (
    """CREATE TABLE IF NOT EXISTS diaries (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        secret_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
        last_version BIGINT UNSIGNED NOT NULL DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""",
    """CREATE TABLE IF NOT EXISTS memories (
        diary_id BIGINT UNSIGNED NOT NULL,
        memory_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        version BIGINT UNSIGNED NOT NULL,
        body MEDIUMTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
        PRIMARY KEY (diary_id, memory_id),
        FOREIGN KEY (diary_id) REFERENCES diaries (id) ON DELETE CASCADE
    )""",
    """CREATE TABLE IF NOT EXISTS files (
        diary_id BIGINT UNSIGNED NOT NULL,
        file_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        memory_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        stored_name CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
        content_type VARCHAR(100) NOT NULL,
        PRIMARY KEY (diary_id, file_id),
        FOREIGN KEY (diary_id, memory_id) REFERENCES memories (diary_id, memory_id) ON DELETE CASCADE
    )""",
    """CREATE TABLE IF NOT EXISTS files_to_remove (
        stored_name CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
        remove_after TIMESTAMP NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS writer_proposals (
        id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
        diary_id BIGINT UNSIGNED NOT NULL,
        memory_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        version BIGINT UNSIGNED NOT NULL,
        removal JSON NOT NULL,
        expires_at DATETIME NOT NULL,
        FOREIGN KEY (diary_id) REFERENCES diaries (id) ON DELETE CASCADE
    )""",
)

_tables_ready = threading.Event()
_retry_at = 0.0
_slots = threading.BoundedSemaphore(MAX_AT_ONCE)


def _unavailable() -> HTTPException:
    return HTTPException(503, "diary storage is unavailable, try again soon", headers={"Retry-After": "5"})


def _connect() -> pymysql.Connection:
    global _retry_at
    if time.monotonic() < _retry_at:
        raise _unavailable()
    try:
        return pymysql.connect(**CONNECTION)
    except pymysql.err.OperationalError:
        _retry_at = time.monotonic() + FAIL_FAST_SECONDS
        raise


@contextmanager
def transaction():
    if not _slots.acquire(blocking=False):
        raise _unavailable()
    try:
        with _connect() as connection, connection.cursor() as cursor:
            if not _tables_ready.is_set():
                for table in TABLES:
                    cursor.execute(table)
                _tables_ready.set()
            yield cursor
            connection.commit()
    except (pymysql.err.OperationalError, pymysql.err.InterfaceError) as e:
        log.warning("diary storage unavailable: %s %s", type(e).__name__, e.args[0] if e.args else "")
        raise _unavailable() from None
    finally:
        _slots.release()
