from fastapi.testclient import TestClient


def test_health_does_not_need_the_database(offline_client: TestClient) -> None:
    response = offline_client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_ready_when_database_is_reachable(client: TestClient) -> None:
    response = client.get("/api/ready")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_not_ready_when_database_is_down(offline_client: TestClient) -> None:
    response = offline_client.get("/api/ready")

    assert response.status_code == 503
    assert response.headers["content-type"] == "application/problem+json"
    body = response.json()
    assert body["status"] == 503
    assert body["detail"] == "The database is unreachable."
    # Connection details must not leak to the client.
    assert "127.0.0.1" not in response.text
