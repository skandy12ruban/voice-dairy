from contextvars import ContextVar

from fastapi import HTTPException

_standard: ContextVar[bool] = ContextVar("standard", default=False)


class OutsideCallRefused(RuntimeError):
    pass


class DiaryMode:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            _standard.set(dict(scope["headers"]).get(b"x-diary-mode") == b"standard")
        await self.app(scope, receive, send)


def is_standard() -> bool:
    return _standard.get()


def standard_only():
    if not is_standard():
        raise HTTPException(403, "not available in private mode")


def allow_outside_call():
    if not is_standard():
        raise OutsideCallRefused("outside calls are off in private mode")
