import json
import logging

from app.core.logging import JsonFormatter


def _format(**extra: object) -> dict[str, object]:
    record = logging.getLogger("test").makeRecord(
        "test", logging.INFO, __file__, 1, "llm call", (), None, extra=extra
    )
    parsed: dict[str, object] = json.loads(JsonFormatter().format(record))
    return parsed


def test_extra_fields_are_included_in_the_json_line() -> None:
    line = _format(provider="groq", model="m", prompt_tokens=12, latency_ms=340)

    assert line["provider"] == "groq"
    assert line["prompt_tokens"] == 12
    assert line["latency_ms"] == 340


def test_standard_fields_are_not_duplicated_as_extras() -> None:
    line = _format()

    assert set(line) == {"ts", "level", "logger", "message"}


def test_non_json_extra_values_are_stringified() -> None:
    line = _format(path=object)

    assert isinstance(line["path"], str)
