"""CourtPulse MV analytics service: forecasting and recommendation, kept apart from the transactional API.

If this service is slow or down, the API falls back to its own rule-based ranking and TypeScript forecast, so the
booking flow never depends on it.
"""
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from . import forecast as fc
from . import recommend as rc

app = FastAPI(title="CourtPulse analytics", version="2.0")


class Point(BaseModel):
    date: str
    v: float


class ForecastIn(BaseModel):
    series: list[Point] = Field(min_length=1, max_length=400)
    horizon: int = 14
    today: str


@app.get("/health")
def health():
    return {"ok": True, "recommender": rc.MODEL_VERSION}


@app.post("/forecast")
def forecast(body: ForecastIn):
    try:
        return fc.run([p.model_dump() for p in body.series], body.horizon, body.today)
    except Exception as exc:  # the API treats any failure here as "use the fallback"
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/recommend")
def recommend(body: dict):
    if not isinstance(body.get("candidates"), list):
        raise HTTPException(status_code=422, detail="candidates is required")
    try:
        return rc.rank(body)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
