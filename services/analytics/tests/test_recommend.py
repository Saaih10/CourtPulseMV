from app import recommend as rc


def court(cid, fid="f1", sport="FUTSAL", rate=450, d=3.0, available=True, pop=1.0, alt=None):
    return {
        "courtId": cid, "courtName": cid, "facilityId": fid, "facilityName": fid, "island": "MALE", "sport": sport, "surface": "indoor-synthetic",
        "indoor": True, "lat": 4.17, "lng": 73.5, "distanceKm": d, "available": available, "alternativeStart": alt, "priceMvr": rate, "rate": rate, "pop": pop,
    }


def payload(cands, history=None, interactions=None, prefs=None, req=None):
    return {"user": {"id": "u", "history": history or []}, "interactions": interactions or [], "candidates": cands, "prefs": prefs or {}, "requested": req or {"dow": 2, "hour": 20}}


def by_id(res):
    return {s["courtId"]: s for s in res["scores"]}


def test_scores_every_candidate_once_with_the_agreed_shape():
    res = rc.rank(payload([court("a"), court("b")]))
    assert res["engine"] == "python-hybrid" and res["modelVersion"] == rc.MODEL_VERSION
    assert [s["courtId"] for s in res["scores"]] == ["a", "b"]
    assert all(isinstance(s["score"], float) and isinstance(s["reasons"], list) and len(s["reasons"]) <= 2 for s in res["scores"])


def test_cold_start_never_claims_a_history_that_does_not_exist():
    res = rc.rank(payload([court("a"), court("b", fid="f2")]))
    assert res["coldStart"] is True
    for s in res["scores"]:
        assert not any(("play here" in r) or ("usual" in r) or ("like you" in r) for r in s["reasons"])


def test_history_unlocks_habit_and_familiarity_tags_and_lifts_the_familiar_venue():
    hist = [{"courtId": "a", "facilityId": "f1", "sport": "FUTSAL", "dow": 2, "hour": 20, "n": 5}]
    res = rc.rank(payload([court("a", fid="f1"), court("b", fid="f2")], history=hist))
    s = by_id(res)
    assert res["coldStart"] is False
    assert s["a"]["score"] > s["b"]["score"]
    assert any("usual Tue 20:00" in r for r in s["a"]["reasons"])


def test_collaborative_signal_prefers_courts_that_players_like_you_also_book():
    # users u1..u4 all book courts a and b; nobody books c. Our player has only booked a.
    inter = [[f"u{i}", c, 4] for i in range(1, 5) for c in ("a", "b")] + [["u9", "c", 1]]
    hist = [{"courtId": "a", "facilityId": "fa", "sport": "FUTSAL", "dow": 0, "hour": 9, "n": 4}]
    res = rc.rank(payload([court("b", fid="fb"), court("c", fid="fc")], history=hist, interactions=inter))
    s = by_id(res)
    assert s["b"]["score"] > s["c"]["score"]
    assert "Players like you book here" in s["b"]["reasons"]


def test_a_full_court_offers_the_nearest_free_time_as_its_tag():
    res = rc.rank(payload([court("a", available=False, alt="19:00")]))
    assert "Free at 19:00 instead" in by_id(res)["a"]["reasons"]


def test_preferences_raise_the_score_and_explain_themselves():
    plain = by_id(rc.rank(payload([court("a", sport="BADMINTON", rate=200)])))["a"]
    pref = by_id(rc.rank(payload([court("a", sport="BADMINTON", rate=200)], prefs={"sport": "BADMINTON", "maxPrice": 300, "window": "evening"})))["a"]
    assert pref["score"] > plain["score"]
    assert "Your preferred sport" in pref["reasons"] and "Within your budget" in pref["reasons"]


def test_nearer_courts_rank_higher_all_else_equal():
    s = by_id(rc.rank(payload([court("near", d=0.5), court("far", d=12)])))
    assert s["near"]["score"] > s["far"]["score"]


def test_haversine_matches_a_known_distance():
    # Malé to Hulhumalé is about 8 km
    assert 6 < rc.haversine_km(4.1755, 73.509, 4.2302, 73.5441) < 9
