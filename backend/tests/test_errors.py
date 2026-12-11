from typing import Annotated

import httpx
import pytest
from fastapi import FastAPI
from pydantic import BaseModel, Field

from app.core.errors import INTERNAL_ERROR_MESSAGE, AppError, ErrorCode, register_error_handlers

SECRET = "super-secret-internal-detail"


class Payload(BaseModel):
    start_url: str = Field(min_length=5)


def _build_app() -> FastAPI:
    app = FastAPI()
    register_error_handlers(app)

    @app.get("/app-error")
    async def app_error() -> None:
        raise AppError(ErrorCode.NOT_FOUND, "Workflow not found", 404, {"id": "abc"})

    @app.get("/app-error-plain")
    async def app_error_plain() -> None:
        raise AppError(ErrorCode.CONFLICT, "Run is not paused", 409)

    @app.post("/validate")
    async def validate(payload: Payload) -> None:
        return None

    @app.get("/query")
    async def query(limit: Annotated[int, Field(ge=1)]) -> None:
        return None

    @app.get("/boom")
    async def boom() -> None:
        raise RuntimeError(SECRET)

    return app


@pytest.fixture
async def client() -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=_build_app(), raise_app_exceptions=False)
    return httpx.AsyncClient(transport=transport, base_url="http://test")


async def test_app_error_returns_the_documented_shape(client: httpx.AsyncClient) -> None:
    response = await client.get("/app-error")

    assert response.status_code == 404
    assert response.json() == {
        "error": {"code": "not_found", "message": "Workflow not found", "details": {"id": "abc"}}
    }


async def test_app_error_without_details_returns_null_details(client: httpx.AsyncClient) -> None:
    response = await client.get("/app-error-plain")

    assert response.status_code == 409
    assert response.json() == {
        "error": {"code": "conflict", "message": "Run is not paused", "details": None}
    }


async def test_validation_error_returns_422_with_the_failing_field(
    client: httpx.AsyncClient,
) -> None:
    response = await client.post("/validate", json={"start_url": "x"})

    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert error["details"]["field"] == "start_url"
    assert error["details"]["errors"][0]["field"] == "start_url"
    assert error["message"].startswith("start_url: ")


async def test_missing_body_field_is_reported_as_validation_error(
    client: httpx.AsyncClient,
) -> None:
    response = await client.post("/validate", json={})

    assert response.status_code == 422
    assert response.json()["error"]["details"]["field"] == "start_url"


async def test_unhandled_error_returns_500_without_leaking_internals(
    client: httpx.AsyncClient,
) -> None:
    response = await client.get("/boom")

    assert response.status_code == 500
    assert response.json() == {
        "error": {"code": "internal_error", "message": INTERNAL_ERROR_MESSAGE, "details": None}
    }
    assert SECRET not in response.text


async def test_unknown_route_uses_the_error_shape(client: httpx.AsyncClient) -> None:
    response = await client.get("/nope")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


async def test_wrong_method_uses_the_error_shape(client: httpx.AsyncClient) -> None:
    response = await client.post("/boom")

    assert response.status_code == 405
    assert set(response.json()["error"]) == {"code", "message", "details"}
