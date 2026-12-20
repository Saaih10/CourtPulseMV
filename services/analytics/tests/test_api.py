from fastapi.testclient import TestClient

from app.main import app
from tests.test_forecast import TODAY, make_series
from tests.test_recommend import court, payload

client = TestClient(app)


def test_health():
    assert client.get("/health").json()["ok"] is True


def test_forecast_endpoint_returns_a_forecast():
    r = client.post("/forecast", json={"series": make_series(), "horizon": 14, "today": TODAY})
    assert r.status_code == 200
    assert len(r.json()["daily"]) == 14


def test_forecast_rejects_an_empty_series():
    assert client.post("/forecast", json={"series": [], "horizon": 14, "today": TODAY}).status_code == 422


def test_recommend_endpoint_ranks_candidates():
    r = client.post("/recommend", json=payload([court("a"), court("b")]))
    assert r.status_code == 200
    assert len(r.json()["scores"]) == 2


def test_recommend_rejects_a_missing_candidate_list():
    assert client.post("/recommend", json={"user": {}}).status_code == 422
