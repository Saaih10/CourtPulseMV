"""Hybrid venue recommendation.

Three signals, as in the proposal:

1. Collaborative / history: item-item cosine similarity over who booked which court, applied to this player's own history
   ("players who book where you book also book here").
2. Content: sport, surface, indoor/outdoor and price tier against what this player has booked before and what they chose in Settings.
3. Spatial: distance to the venue (the API computes it with PostGIS; Haversine is used here when only coordinates are given).

Cold start: a player with fewer than three bookings has no reliable history, so the collaborative weight is replaced by a
popularity prior and the explanation tags never claim a history that does not exist.
"""
from __future__ import annotations

import math
from collections import defaultdict

import numpy as np
from sklearn.metrics.pairwise import cosine_similarity

MODEL_VERSION = "hybrid-v2"
COLD_START_BOOKINGS = 3
DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _item_similarity(interactions: list[list], courts: list[str]) -> tuple[np.ndarray, dict[str, int]]:
    """Cosine similarity between courts, from the user x court booking counts."""
    users = sorted({u for u, _, _ in interactions})
    uidx = {u: i for i, u in enumerate(users)}
    cidx = {c: i for i, c in enumerate(courts)}
    m = np.zeros((max(1, len(users)), len(courts)))
    for u, c, n in interactions:
        if c in cidx:
            m[uidx[u], cidx[c]] += n
    if m.sum() == 0:
        return np.zeros((len(courts), len(courts))), cidx
    sim = cosine_similarity(m.T)
    np.fill_diagonal(sim, 0.0)
    return np.nan_to_num(sim), cidx


def rank(payload: dict) -> dict:
    cands: list[dict] = payload["candidates"]
    user = payload.get("user") or {}
    history: list[dict] = user.get("history") or []
    prefs = payload.get("prefs") or {}
    req = payload.get("requested") or {"dow": 0, "hour": 20}
    interactions = payload.get("interactions") or []

    total_bookings = sum(h["n"] for h in history)
    cold = total_bookings < COLD_START_BOOKINGS
    court_ids = [c["courtId"] for c in cands]

    # --- collaborative signal: item-item similarity applied to this player's own counts
    all_courts = sorted({c for _, c, _ in interactions} | set(court_ids))
    sim, cidx = _item_similarity(interactions, all_courts)
    mine = np.zeros(len(all_courts))
    for h in history:
        if h["courtId"] in cidx:
            mine[cidx[h["courtId"]]] += h["n"]
    cf_raw = sim @ mine if mine.sum() else np.zeros(len(all_courts))
    cf_max = cf_raw.max() if cf_raw.size and cf_raw.max() > 0 else 1.0

    # popularity prior (used when there is no history): share of all bookings that went to this court
    pop_count: dict[str, float] = defaultdict(float)
    for _, c, n in interactions:
        pop_count[c] += n
    pop_max = max(pop_count.values()) if pop_count else 1.0

    # --- content profile of the player
    sport_n: dict[str, float] = defaultdict(float)
    for h in history:
        sport_n[h["sport"]] += h["n"]
    fav_sport = max(sport_n, key=sport_n.get) if sport_n else None
    fac_n: dict[str, float] = defaultdict(float)
    for h in history:
        fac_n[h["facilityId"]] += h["n"]
    rates = sorted(c["rate"] for c in cands) or [1]
    med = rates[len(rates) // 2]

    def in_window(w: str, hour: int) -> bool:
        return w == "any" or (hour < 12 if w == "morning" else 12 <= hour < 17 if w == "afternoon" else hour >= 17)

    out = []
    for c in cands:
        d = c.get("distanceKm")
        if d is None and payload.get("origin"):
            o = payload["origin"]
            d = haversine_km(o["lat"], o["lng"], c["lat"], c["lng"])
        spatial = 0.5 if d is None else math.exp(-d / 2.5)
        availability = 1.0 if c["available"] else 0.45
        value = max(0.0, min(1.0, 1 - (c["rate"] - med) / med)) if med else 0.5

        collab = 0.0 if cold else float(cf_raw[cidx[c["courtId"]]] / cf_max) if c["courtId"] in cidx else 0.0
        popularity = float(pop_count.get(c["courtId"], 0.0) / pop_max) if pop_max else 0.0
        content = 0.0
        if not cold and fav_sport:
            content += 0.6 * (sport_n.get(c["sport"], 0.0) / max(sport_n.values()))
        if not cold:
            content += 0.4 * min(1.0, fac_n.get(c["facilityId"], 0.0) / 6)
        habit_n = sum(h["n"] for h in history if h["facilityId"] == c["facilityId"] and h["dow"] == req["dow"] and h["hour"] == req["hour"])
        habit = min(1.0, habit_n / 3)

        likes_sport = bool(prefs.get("sport")) and c["sport"] == prefs["sport"]
        in_budget = prefs.get("maxPrice") is not None and c["rate"] <= prefs["maxPrice"]
        in_win = prefs.get("window", "any") != "any" and in_window(prefs["window"], req["hour"])

        score = (
            0.28 * availability
            + 0.22 * spatial
            + (0.16 * collab if not cold else 0.10 * popularity * c.get("pop", 1.0))
            + 0.14 * content
            + 0.08 * habit
            + 0.06 * value
            + 0.12 * (1.0 if likes_sport else 0.0)
            + 0.08 * (1.0 if in_win else 0.0)
            + 0.06 * (1.0 if in_budget else 0.0)
        )

        tags: list[tuple[float, str]] = []
        if likes_sport:
            tags.append((1.0, "Your preferred sport"))
        if in_budget:
            tags.append((0.95, "Within your budget"))
        if not c["available"] and c.get("alternativeStart"):
            tags.append((0.9, f"Free at {c['alternativeStart']} instead"))
        if habit_n >= 2:
            tags.append((0.85, f"Matches your usual {DOW[req['dow']]} {req['hour']:02d}:00"))
        elif not cold and fac_n.get(c["facilityId"], 0) >= 3:
            tags.append((0.8, "You play here often"))
        if not cold and collab >= 0.6:
            tags.append((0.7, "Players like you book here"))
        if d is not None and d <= 1.5:
            tags.append((0.6, f"{d:.1f} km away"))
        if c["available"] and c.get("pop", 1.0) < 0.9:
            tags.append((0.4, "Usually quiet at this time"))
        if c["rate"] <= 0.9 * med:
            tags.append((0.35, "Good value nearby"))
        tags.sort(key=lambda t: -t[0])

        out.append({"courtId": c["courtId"], "score": round(float(score), 3), "reasons": [t[1] for t in tags[:2]]})
    return {"engine": "python-hybrid", "modelVersion": MODEL_VERSION, "coldStart": cold, "scores": out}
