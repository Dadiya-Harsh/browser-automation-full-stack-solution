import pytest
from cryptography.fernet import Fernet
from pydantic import SecretStr

from app.config import Settings, get_settings
from app.services import crypto

PLAINTEXT = "s3cret-pässword"


def _settings(key: str) -> Settings:
    return get_settings().model_copy(update={"fernet_key": SecretStr(key)})


@pytest.fixture
def settings() -> Settings:
    return _settings(Fernet.generate_key().decode())


def test_encrypt_then_decrypt_round_trips(settings: Settings) -> None:
    token = crypto.encrypt(PLAINTEXT, settings)

    assert token != PLAINTEXT
    assert PLAINTEXT not in token
    assert crypto.decrypt(token, settings) == PLAINTEXT


def test_encrypting_twice_gives_different_ciphertext(settings: Settings) -> None:
    assert crypto.encrypt(PLAINTEXT, settings) != crypto.encrypt(PLAINTEXT, settings)


def test_decrypt_with_a_different_key_fails(settings: Settings) -> None:
    token = crypto.encrypt(PLAINTEXT, settings)
    other = _settings(Fernet.generate_key().decode())

    with pytest.raises(crypto.CryptoError):
        crypto.decrypt(token, other)


def test_decrypt_of_garbage_fails(settings: Settings) -> None:
    with pytest.raises(crypto.CryptoError):
        crypto.decrypt("not-a-token", settings)


def test_empty_key_is_refused() -> None:
    with pytest.raises(crypto.CryptoError, match="not set"):
        crypto.encrypt(PLAINTEXT, _settings(""))


def test_invalid_key_is_refused_without_echoing_it() -> None:
    bad_key = "definitely-not-a-fernet-key"

    with pytest.raises(crypto.CryptoError, match="not a valid") as info:
        crypto.encrypt(PLAINTEXT, _settings(bad_key))

    assert bad_key not in str(info.value)


def test_mask_secret_hides_value_and_length() -> None:
    assert crypto.mask_secret("abc") == crypto.mask_secret("a-much-longer-secret") == crypto.MASK
    assert crypto.mask_secret("") == ""
    assert crypto.mask_secret(None) == ""
