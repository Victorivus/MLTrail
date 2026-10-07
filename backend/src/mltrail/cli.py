"""Operator commands: `mltrail create-user …` (inside the api container or with uv run)."""

import argparse
import getpass
import os
import sys

from pydantic import TypeAdapter, ValidationError
from sqlalchemy import select

from mltrail.api.schemas import Username
from mltrail.core.passwords import hash_password, password_problem
from mltrail.core.settings import Settings
from mltrail.db.engine import make_engine
from mltrail.db.models import User, UserRole
from mltrail.db.session import make_session_factory


def _read_password() -> str:
    # For scripts; interactive use prompts so the password stays out of shell history.
    from_env = os.environ.get("MLTRAIL_NEW_PASSWORD")
    if from_env:
        return from_env
    password = getpass.getpass("Password: ")
    if password != getpass.getpass("Repeat password: "):
        sys.exit("Passwords don't match.")
    return password


def create_user(args: argparse.Namespace) -> None:
    try:
        username = TypeAdapter(Username).validate_python(args.username)
    except ValidationError:
        sys.exit("Usernames are 3-32 letters, digits, '.', '_' or '-'.")
    password = _read_password()
    if (problem := password_problem(password)) is not None:
        sys.exit(problem)
    engine = make_engine(Settings())
    try:
        with make_session_factory(engine).begin() as db:
            if db.scalar(select(User.id).where(User.username == username)) is not None:
                sys.exit(f"User {username!r} already exists.")
            role = UserRole.ADMIN if args.admin else UserRole.USER
            db.add(
                User(
                    username=username,
                    email=args.email,
                    password_hash=hash_password(password),
                    role=role,
                )
            )
    finally:
        engine.dispose()
    print(f"Created {role.value} {username!r}.")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="mltrail")
    commands = parser.add_subparsers(required=True)
    create = commands.add_parser("create-user", help="Create an account (no invite needed).")
    create.add_argument("username")
    create.add_argument("email")
    create.add_argument("--admin", action="store_true")
    create.set_defaults(handler=create_user)
    args = parser.parse_args(argv)
    args.handler(args)
