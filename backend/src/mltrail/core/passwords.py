"""Password hashing and policy (docs/refactor/07-security.md, Authentication)."""

import functools
from importlib import resources

from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher
from pwdlib.hashers.bcrypt import BcryptHasher

MIN_LENGTH = 12
MAX_LENGTH = 128


@functools.cache
def hasher() -> PasswordHash:
    # The first hasher hashes; bcrypt only verifies legacy hashes, which are then upgraded.
    return PasswordHash((Argon2Hasher(), BcryptHasher()))


@functools.cache
def _dummy_hash() -> str:
    return hasher().hash("not a real password, only spends the time a real check would")


def hash_password(password: str) -> str:
    return hasher().hash(password)


def verify_password(password: str, password_hash: str | None) -> tuple[bool, str | None]:
    """Return (valid, new_hash). new_hash is set when the stored hash should be upgraded.

    With no stored hash (unknown user) a dummy hash is still verified, so the response time
    doesn't reveal whether the username exists.
    """
    if password_hash is None:
        hasher().verify(password, _dummy_hash())
        return False, None
    return hasher().verify_and_update(password, password_hash)


@functools.cache
def _common_passwords() -> frozenset[str]:
    text = resources.files("mltrail.core").joinpath("data/common_passwords.txt").read_text()
    return frozenset(text.split("\n"))


def password_problem(password: str) -> str | None:
    """Why a new password is rejected, or None. Length limits apart, only known-breached
    passwords are refused: composition rules make passwords worse, not better."""
    if len(password) < MIN_LENGTH:
        return f"Use at least {MIN_LENGTH} characters."
    if len(password) > MAX_LENGTH:
        return f"Use at most {MAX_LENGTH} characters."
    if password.lower() in _common_passwords():
        return "This password appears in lists of breached passwords. Choose another one."
    return None
