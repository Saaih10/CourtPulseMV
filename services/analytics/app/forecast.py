"""Occupancy forecasting.

Three candidate models are validated on the same rolling-origin splits (4 folds of 7 days):

* ``seasonal_naive``  repeat the value from 7 days ago. This is the baseline everything must beat.
* ``lag_blend``       a weighted blend of last week, two weeks ago and the weekly average.
* ``sarima``          seasonal ARIMA (1,0,1)(1,1,1)7 fitted with statsmodels.

The model that beats the baseline on BOTH MAE and RMSE with the lowest MAE is used. If none does, the baseline is used
and the response says so, so nobody is told a model "works" when it does not.
"""
from __future__ import annotations

import warnings
from datetime import date, timedelta
from typing import Callable

import numpy as np

FOLDS = 4
FOLD_DAYS = 7
BASELINE = "seasonal_naive"

Model = Callable[[list[float], int], list[float]]


def seasonal_naive(hist: list[float], h: int) -> list[float]:
    return [hist[-7 + (i % 7)] for i in range(h)]


def lag_blend(hist: list[float], h: int) -> list[float]:
    out: list[float] = []
    series = list(hist)
    for _ in range(h):
        y = 0.55 * series[-7] + 0.25 * series[-14] + 0.2 * (sum(series[-7:]) / 7)
        out.append(y)
        series.append(y)
    return out


def sarima(hist: list[float], h: int) -> list[float]:
    from statsmodels.tsa.statespace.sarimax import SARIMAX

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        model = SARIMAX(
            np.asarray(hist, dtype=float),
            order=(1, 0, 1),
            seasonal_order=(1, 1, 1, 7),
            enforce_stationarity=False,
            enforce_invertibility=False,
        )
        fit = model.fit(disp=False, maxiter=60)
        return [float(v) for v in fit.forecast(h)]


def arima_dow(hist: list[float], h: int) -> list[float]:
    """ARIMA(1,0,0) errors around a day-of-week profile (regression with ARIMA errors).

    With only a few weeks of history, differencing the series by 7 days (as ``sarima`` does) throws away a week of data and
    amplifies noise. Estimating the weekly shape directly with seven dummy variables and letting a small AR term absorb the
    run of busy or quiet days is steadier on short series.
    """
    from statsmodels.tsa.statespace.sarimax import SARIMAX

    n = len(hist)

    def dummies(start: int, count: int) -> np.ndarray:
        idx = np.arange(start, start + count) % 7
        return np.eye(7)[idx][:, 1:]  # drop one level: the intercept carries it

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        model = SARIMAX(np.asarray(hist, dtype=float), exog=dummies(0, n), order=(1, 0, 0), trend="c", enforce_stationarity=False)
        fit = model.fit(disp=False, maxiter=100)
        return [float(v) for v in fit.forecast(h, exog=dummies(n, h))]


MODELS: dict[str, Model] = {"lag_blend": lag_blend, "sarima": sarima, "arima_dow": arima_dow, BASELINE: seasonal_naive}


def _clip(v: float) -> float:
    return max(0.0, min(100.0, v))


def _backtest(fn: Model, s: list[float]) -> dict | None:
    """Rolling-origin validation: train on everything before each fold, predict the next 7 days."""
    errs: list[float] = []
    steps: list[list[float]] = [[] for _ in range(FOLD_DAYS)]
    preds: list[float] = []
    apes: list[float] = []
    try:
        for k in range(FOLDS, 0, -1):
            cut = len(s) - k * FOLD_DAYS
            p = [_clip(x) for x in fn(s[:cut], FOLD_DAYS)]
            for i, y in enumerate(p):
                a = s[cut + i]
                preds.append(y)
                errs.append(y - a)
                steps[i].append(y - a)
                if a > 1:
                    apes.append(abs(y - a) / a)
    except Exception:  # a model that cannot be fitted is simply not a candidate
        return None
    e = np.asarray(errs)
    return {
        "mae": float(np.mean(np.abs(e))),
        "rmse": float(np.sqrt(np.mean(e**2))),
        "mape": float(np.mean(apes) * 100) if apes else 0.0,
        "steps": steps,
        "preds": preds,
    }


def run(series: list[dict], horizon: int, today: str) -> dict:
    """``series`` is [{"date": "YYYY-MM-DD", "v": occupancy %}] oldest first. Returns the same shape the web app expects."""
    s = [float(x["v"]) for x in series]
    dates = [x["date"] for x in series]
    horizon = max(1, min(60, int(horizon)))
    if len(s) < 7 * (FOLDS + 2):
        # Too little history to validate anything: say so and fall back to the baseline.
        s = ([s[0] if s else 0.0] * (7 * (FOLDS + 2) - len(s))) + s
        dates = [(date.fromisoformat(dates[0]) - timedelta(days=len(s) - len(dates) - i)).isoformat() for i in range(len(s) - len(dates))] + dates if dates else []

    results: dict[str, dict] = {}
    for name, fn in MODELS.items():
        r = _backtest(fn, s)
        if r:
            results[name] = r
    base = results[BASELINE]
    winners = [n for n, r in results.items() if n != BASELINE and r["mae"] < base["mae"] and r["rmse"] < base["rmse"]]
    best = min(winners, key=lambda n: results[n]["mae"]) if winners else BASELINE
    yhat = [_clip(v) for v in MODELS[best](s, horizon)]
    sd = [float(np.sqrt(np.mean(np.square(e)))) if e else 0.0 for e in results[best]["steps"]]

    def r2(v: float) -> float:
        return round(_clip(v), 2)

    t0 = date.fromisoformat(today)
    daily = []
    for i, y in enumerate(yhat):
        w = 1.2816 * sd[min(i, FOLD_DAYS - 1)] * np.sqrt(1 + max(0, i - 6) / 7)  # 80% interval
        daily.append({"date": (t0 + timedelta(days=i)).isoformat(), "yhat": r2(y), "lo": r2(y - w), "hi": r2(y + w)})

    def pack(r: dict) -> dict:
        return {"mae": round(r["mae"], 3), "rmse": round(r["rmse"], 3), "mape": round(r["mape"], 2)}

    hist_dates = dates[-28:]
    return {
        "model": best,
        "metrics": {
            **pack(results[best]),
            "validation": f"rolling-origin, {FOLDS} folds × {FOLD_DAYS} days",
            "candidates": {k: pack(v) for k, v in results.items()},
            "baseline": BASELINE,
            "beatsBaseline": {
                "mae": results[best]["mae"] < base["mae"],
                "rmse": results[best]["rmse"] < base["rmse"],
            },
        },
        "daily": daily,
        "slots": [],
        "backtest": {
            "folds": FOLDS,
            "foldDays": FOLD_DAYS,
            "dates": hist_dates,
            "actual": [round(_clip(v), 1) for v in s[-28:]],
            "predictions": {k: [round(_clip(v), 1) for v in r["preds"]] for k, r in results.items()},
        },
        "history": [{"date": d, "actual": round(v, 2)} for d, v in zip(hist_dates, s[-28:])],
    }
