from fastapi.testclient import TestClient

from server.app import app

client = TestClient(app)


def test_list_boards():
    r = client.get("/api/boards")
    assert r.status_code == 200
    boards = r.json()["boards"]
    slugs = [b["slug"] for b in boards]
    assert "practice-a" in slugs
    board = next(b for b in boards if b["slug"] == "practice-a")
    assert board["name"] == "Practice Board A"
    assert board["step_count"] >= 1
    assert board["part_count"] >= 3


def test_board_detail():
    r = client.get("/api/boards/practice-a")
    assert r.status_code == 200
    data = r.json()
    assert data["slug"] == "practice-a"
    assert data["recipe"]["name"] == "Practice Board A"
    assert data["recipe"]["steps"][0]["parts"][0]["id"] == "R1"
    assert "resistor" in data["catalog"]


def test_board_detail_404():
    r = client.get("/api/boards/no-such-board")
    assert r.status_code == 404


def test_spa_served_at_root():
    r = client.get("/")
    assert r.status_code == 200
    assert "text/html" in r.headers["content-type"]


def test_spa_served_for_client_routes():
    r = client.get("/board/practice-a/collect/0")
    assert r.status_code == 200
    assert "text/html" in r.headers["content-type"]


def test_api_not_shadowed_by_spa():
    r = client.get("/api/boards")
    assert r.headers["content-type"].startswith("application/json")
