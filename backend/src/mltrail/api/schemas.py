"""Shared request/response building blocks."""

from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

from mltrail.core.passwords import MAX_LENGTH, password_problem


class Schema(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)


def _acceptable_password(value: str) -> str:
    problem = password_problem(value)
    if problem is not None:
        raise ValueError(problem)
    return value


# A password being set. Login only bounds the length, so old passwords keep working.
NewPassword = Annotated[str, AfterValidator(_acceptable_password)]
AnyPassword = Annotated[str, Field(min_length=1, max_length=MAX_LENGTH)]
Username = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=3, max_length=32, pattern=r"^[\w.-]+$")
]
