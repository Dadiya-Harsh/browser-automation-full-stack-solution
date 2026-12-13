"""Cap the size of a request body for chosen routes, before it is parsed into models.

Pydantic limits (field counts, truncated strings) only apply after the whole body is read and
decoded, so a client could still make the server buffer a huge JSON document. The limit is
checked on the declared `Content-Length` and again on the bytes actually received, so a chunked
body or a lying header is stopped too.
"""

from http import HTTPStatus

from fastapi import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send


class BodySizeLimitMiddleware:
    def __init__(self, app: ASGIApp, limits: dict[tuple[str, str], int]) -> None:
        self._app = app
        self._limits = limits

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        limit = (
            self._limits.get((scope["method"], scope["path"])) if scope["type"] == "http" else None
        )
        if limit is None:
            await self._app(scope, receive, send)
            return
        await self._app(scope, _limited(scope, receive, limit), send)


def _too_large(limit: int) -> HTTPException:
    # FastAPI turns any other exception raised while reading the body into a 400, but passes an
    # HTTPException through; the app's handler then renders it in the standard error shape.
    return HTTPException(
        HTTPStatus.REQUEST_ENTITY_TOO_LARGE, f"Request body is larger than {limit} bytes"
    )


def _limited(scope: Scope, receive: Receive, limit: int) -> Receive:
    declared = dict(scope["headers"]).get(b"content-length", b"")
    if declared.isdigit() and int(declared) > limit:
        # Refuse before any of the body is read.
        async def refuse() -> Message:
            raise _too_large(limit)

        return refuse

    received = 0

    async def counted() -> Message:
        nonlocal received
        message = await receive()
        if message["type"] == "http.request":
            received += len(message.get("body", b""))
            if received > limit:
                raise _too_large(limit)
        return message

    return counted
