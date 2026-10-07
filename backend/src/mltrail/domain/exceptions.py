"""Errors the domain and services raise; the API maps each to an RFC 9457 response."""


class DomainError(Exception):
    """Base class. The message is shown to users, so keep it free of internals."""

    status = 400
    # A stable problem type the client can branch on (e.g. "no-active-model"), if any.
    type: str | None = None

    @property
    def extra(self) -> dict[str, object]:
        """Extra fields for the problem body."""
        return {}


class NotFound(DomainError):
    status = 404


class Conflict(DomainError):
    status = 409


class ValidationFailed(DomainError):
    status = 422
