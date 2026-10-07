import hashlib
import hmac
import secrets


def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_digest(secret: str, token: str) -> bytes:
    """What the database stores instead of a token. Keyed, so a leaked table is useless."""
    return hmac.new(secret.encode(), token.encode(), hashlib.sha256).digest()


def csrf_token(secret: str, session_hash: bytes) -> str:
    """The CSRF token for a session: derived from it, so it needs no storage of its own."""
    return hmac.new(secret.encode(), b"csrf:" + session_hash, hashlib.sha256).hexdigest()


def tokens_match(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())
