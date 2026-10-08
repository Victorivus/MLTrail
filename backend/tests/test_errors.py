from fastapi.testclient import TestClient


def test_responses_carry_a_request_id(offline_client: TestClient) -> None:
    first = offline_client.get("/api/health").headers["X-Request-ID"]
    second = offline_client.get("/api/health").headers["X-Request-ID"]

    assert len(first) == 32
    assert first != second


def test_client_cannot_choose_the_request_id(offline_client: TestClient) -> None:
    response = offline_client.get("/api/health", headers={"X-Request-ID": "forged"})

    assert response.headers["X-Request-ID"] != "forged"


def test_unknown_route_is_a_problem(offline_client: TestClient) -> None:
    response = offline_client.get("/api/nope")

    assert response.status_code == 404
    assert response.headers["content-type"] == "application/problem+json"
    body = response.json()
    assert body["title"] == "Not Found"
    assert body["request_id"] == response.headers["X-Request-ID"]


def test_unhandled_error_hides_details(offline_client: TestClient) -> None:
    app = offline_client.app

    @app.get("/api/boom")  # type: ignore[attr-defined, untyped-decorator]
    def boom() -> None:
        raise RuntimeError("secret internals")

    response = offline_client.get("/api/boom")

    assert response.status_code == 500
    assert response.headers["content-type"] == "application/problem+json"
    assert "secret internals" not in response.text
    assert len(response.json()["request_id"]) == 32


def test_validation_errors_list_fields(offline_client: TestClient) -> None:
    app = offline_client.app

    @app.get("/api/echo")  # type: ignore[attr-defined, untyped-decorator]
    def echo(n: int) -> int:
        return n

    response = offline_client.get("/api/echo", params={"n": "x"})

    assert response.status_code == 422
    errors = response.json()["errors"]
    assert errors[0]["loc"] == ["query", "n"]


def test_database_work_is_committed_before_the_response_is_sent() -> None:
    """A login's session must exist by the time the client sees the 204 (see deps.py).

    The race itself can't be reproduced here: the test client waits for post-response code.
    """
    from typing import get_args

    from mltrail.api.deps import SessionDep

    depends = get_args(SessionDep)[1]
    assert depends.scope == "function"
