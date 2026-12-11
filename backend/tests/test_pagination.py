import uuid
from typing import Annotated

import httpx
import pytest
from fastapi import Depends, FastAPI
from sqlalchemy import Select, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import register_error_handlers
from app.core.pagination import (
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE,
    Page,
    PageParams,
    get_page_params,
    paginate,
)
from app.models import User

ROW_COUNT = 25


def _build_app() -> FastAPI:
    app = FastAPI()
    register_error_handlers(app)

    @app.get("/items", response_model=Page[int])
    async def items(params: Annotated[PageParams, Depends(get_page_params)]) -> Page[int]:
        return Page(items=[params.offset], page=params.page, page_size=params.page_size, total=0)

    return app


@pytest.fixture
async def client() -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=_build_app()), base_url="http://t")


def test_offset_is_zero_on_the_first_page() -> None:
    assert PageParams(page=1, page_size=20).offset == 0


def test_offset_skips_the_previous_pages() -> None:
    assert PageParams(page=3, page_size=20).offset == 40


async def test_params_default_to_the_documented_values(client: httpx.AsyncClient) -> None:
    body = (await client.get("/items")).json()

    assert body["page"] == 1
    assert body["page_size"] == DEFAULT_PAGE_SIZE


async def test_max_page_size_is_accepted(client: httpx.AsyncClient) -> None:
    response = await client.get("/items", params={"page_size": MAX_PAGE_SIZE})

    assert response.status_code == 200


@pytest.mark.parametrize(
    ("params", "field"),
    [
        ({"page_size": MAX_PAGE_SIZE + 1}, "page_size"),
        ({"page_size": 0}, "page_size"),
        ({"page": 0}, "page"),
        ({"page": "abc"}, "page"),
    ],
)
async def test_invalid_params_return_422(
    client: httpx.AsyncClient, params: dict[str, str | int], field: str
) -> None:
    response = await client.get("/items", params=params)

    assert response.status_code == 422
    assert response.json()["error"]["details"]["field"] == field


@pytest.fixture
async def seeded_prefix(session: AsyncSession) -> str:
    prefix = uuid.uuid4().hex[:8]
    session.add_all(
        User(email=f"{prefix}-{index:02d}@example.com", password_hash="x")
        for index in range(ROW_COUNT)
    )
    await session.flush()
    return prefix


def _query(prefix: str) -> Select[tuple[str]]:
    return select(User.email).where(User.email.like(f"{prefix}-%")).order_by(User.email)


async def test_paginate_returns_the_first_page_and_total(
    session: AsyncSession, seeded_prefix: str
) -> None:
    page = await paginate(session, _query(seeded_prefix), PageParams(page=1, page_size=10))

    assert (page.page, page.page_size, page.total) == (1, 10, ROW_COUNT)
    assert page.items == [f"{seeded_prefix}-{i:02d}@example.com" for i in range(10)]


async def test_paginate_returns_a_partial_last_page(
    session: AsyncSession, seeded_prefix: str
) -> None:
    page = await paginate(session, _query(seeded_prefix), PageParams(page=3, page_size=10))

    assert len(page.items) == ROW_COUNT - 20
    assert page.total == ROW_COUNT


async def test_paginate_past_the_end_returns_no_items_but_the_total(
    session: AsyncSession, seeded_prefix: str
) -> None:
    page = await paginate(session, _query(seeded_prefix), PageParams(page=9, page_size=10))

    assert page.items == []
    assert page.total == ROW_COUNT


async def test_paginate_with_no_matches_returns_zero_total(session: AsyncSession) -> None:
    page = await paginate(session, _query("no-such-prefix"), PageParams())

    assert page.items == []
    assert page.total == 0
