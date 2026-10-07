"""Errors the domain and services raise; the API maps each to an RFC 9457 response."""


class DomainError(Exception):
    """Base class. The message is shown to users, so keep it free of internals."""

    status = 400


class NotFound(DomainError):
    status = 404


class Conflict(DomainError):
    status = 409


class ValidationFailed(DomainError):
    status = 422
