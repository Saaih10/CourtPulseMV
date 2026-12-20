import numpy as np
import pytest

from app import forecast as fc

TODAY = "2026-12-20"


def make_series(n=56, noise=2.0, seed=1, trend=0.0):
    rng = np.random.default_rng(seed)
    week = np.array([55, 48, 52, 50, 61, 92, 88], dtype=float)  # a weekly shape: busy at the weekend
    vals = [float(np.clip(week[i % 7] + trend * i + rng.normal(0, noise), 0, 100)) for i in range(n)]
    start = np.datetime64(TODAY) - n
    return [{"date": str(start + i), "v": v} for i, v in enumerate(vals)]


def test_returns_the_shape_the_web_app_expects():
    r = fc.run(make_series(), 14, TODAY)
    assert set(r) >= {"model", "metrics", "daily", "backtest", "history"}
    assert len(r["daily"]) == 14
    assert r["backtest"]["folds"] == 4 and r["backtest"]["foldDays"] == 7
    assert len(r["backtest"]["actual"]) == 28
    for p in r["backtest"]["predictions"].values():
        assert len(p) == 28
    for d in r["daily"]:
        assert 0 <= d["lo"] <= d["yhat"] <= d["hi"] <= 100


@pytest.mark.parametrize("horizon", [7, 14, 30])
def test_supports_7_14_and_30_day_horizons(horizon):
    assert len(fc.run(make_series(), horizon, TODAY)["daily"]) == horizon


def test_candidates_include_arima_and_the_baseline_with_mae_and_rmse():
    r = fc.run(make_series(), 14, TODAY)
    assert {"sarima", "seasonal_naive", "lag_blend"} <= set(r["metrics"]["candidates"])
    for m in r["metrics"]["candidates"].values():
        assert m["mae"] >= 0 and m["rmse"] >= m["mae"] - 1e-6


def test_a_model_is_only_chosen_if_it_beats_the_baseline_on_both_metrics():
    for seed in range(5):
        r = fc.run(make_series(seed=seed), 14, TODAY)
        if r["model"] != fc.BASELINE:
            assert r["metrics"]["beatsBaseline"] == {"mae": True, "rmse": True}
            base = r["metrics"]["candidates"][fc.BASELINE]
            assert r["metrics"]["mae"] < base["mae"] and r["metrics"]["rmse"] < base["rmse"]
        else:
            assert r["metrics"]["beatsBaseline"] == {"mae": False, "rmse": False}


def test_a_perfectly_repeating_week_keeps_the_baseline_because_nothing_can_beat_zero_error():
    r = fc.run(make_series(noise=0.0), 14, TODAY)
    assert r["model"] == fc.BASELINE
    assert r["metrics"]["mae"] == 0


def test_survives_a_model_that_cannot_be_fitted(monkeypatch):
    def boom(hist, h):
        raise RuntimeError("did not converge")

    monkeypatch.setitem(fc.MODELS, "sarima", boom)
    r = fc.run(make_series(), 14, TODAY)
    assert "sarima" not in r["metrics"]["candidates"]
    assert r["model"] in r["metrics"]["candidates"]


def test_short_history_does_not_crash():
    r = fc.run(make_series(n=20), 7, TODAY)
    assert len(r["daily"]) == 7
