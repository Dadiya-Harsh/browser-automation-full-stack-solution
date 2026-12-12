"""Fernet encryption for portal passwords. The only module that touches the Fernet key."""

from cryptography.fernet import Fernet, InvalidToken

from app.config import Settings

MASK = "••••••"


class CryptoError(Exception):
    """Encryption is misconfigured or a ciphertext can't be decrypted. Never carries secrets."""


def _fernet(settings: Settings) -> Fernet:
    key = settings.fernet_key.get_secret_value()
    if not key:
        raise CryptoError("FERNET_KEY is not set")
    try:
        return Fernet(key.encode())
    except ValueError as exc:
        # Chained on purpose: the message never repeats the key.
        raise CryptoError("FERNET_KEY is not a valid Fernet key") from exc


def encrypt(plaintext: str, settings: Settings) -> str:
    return _fernet(settings).encrypt(plaintext.encode()).decode()


def decrypt(token: str, settings: Settings) -> str:
    try:
        return _fernet(settings).decrypt(token.encode()).decode()
    except InvalidToken as exc:
        raise CryptoError("Stored value can't be decrypted with the current FERNET_KEY") from exc


def mask_secret(value: str | None) -> str:
    """Fixed-width mask so neither the value nor its length leaks into logs or previews."""
    return MASK if value else ""
