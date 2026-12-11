import pytest
from sqlalchemy.engine import make_url

from app.config import load_settings

TRICKY_PASSWORD = "p@ss:w/rd#%?&=+ "


@pytest.fixture
def db_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DB_DRIVER", "postgresql+asyncpg")
    monkeypatch.setenv("DB_HOST", "db.internal")
    monkeypatch.setenv("DB_PORT", "5433")
    monkeypatch.setenv("DB_USER", "autofill")
    monkeypatch.setenv("DB_PASSWORD", TRICKY_PASSWORD)
    monkeypatch.setenv("DB_NAME", "autofill")


@pytest.mark.usefixtures("db_env")
def test_database_url_keeps_special_password_characters_out_of_the_host() -> None:
    url = load_settings().database_url

    rendered = url.render_as_string(hide_password=False)
    parsed = make_url(rendered)

    assert parsed.password == TRICKY_PASSWORD
    assert parsed.host == "db.internal"
    assert parsed.port == 5433
    assert "%40" in rendered  # the password's `@` is escaped
    assert rendered.count("@") == 1  # the only raw `@` is the user/host separator


@pytest.mark.usefixtures("db_env")
def test_database_url_hides_the_password_when_printed() -> None:
    url = load_settings().database_url

    assert TRICKY_PASSWORD not in str(url)
    assert TRICKY_PASSWORD not in repr(load_settings())


def test_settings_fail_when_a_database_variable_is_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for name in ("DB_DRIVER", "DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD", "DB_NAME"):
        monkeypatch.delenv(name, raising=False)

    with pytest.raises(ValueError, match="db_host"):
        load_settings()
