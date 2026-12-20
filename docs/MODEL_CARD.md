# Intelligence in CourtPulse: what it is and what it is not

Written so the report claims no more than the system does. The analytics live in a separate Python service (`services/analytics`), as the proposal describes, with a TypeScript fallback in the API.

| Feature | Technique | Where |
| --- | --- | --- |
| Court recommendations | Hybrid: item-item collaborative filtering + content + spatial + habit + preferences | `app/recommend.py` |
| Cold start | Players with fewer than 3 bookings get a popularity prior and never see history-based tags | `app/recommend.py` |
| Occupancy forecast | Seasonal-naive baseline, lag blend and two ARIMA models, chosen by rolling validation | `app/forecast.py` |
| Waitlist priority | Deterministic linear score (wait, reliability, no-show penalty, affinity) | `apps/api/src/domain/waitlist.ts` |
| Pricing advice | Threshold rule on utilisation with assumed elasticities | `apps/api/src/domain/analytics.ts` |
| Fallbacks | Rule-based ranking and a TypeScript forecast when the service is slow or down | `apps/api/src/domain/recommend.ts`, `forecast.ts` |

## Recommendations
Signals, as in proposal section 3.3:

1. **Collaborative.** Cosine similarity between courts over the user × court booking matrix, applied to this player's own counts ("players who book where you book also book here").
2. **Content.** Sport and facility familiarity from the player's history, plus their Settings (favourite sport, time of day, budget).
3. **Spatial.** Distance from PostGIS (`ST_Distance` on geography), scored `exp(-km / 2.5)`; Haversine is used if only coordinates are supplied.

Plus availability (a full court is ranked lower but offers its nearest free time), habit (same weekday and hour as before) and value. Each result carries up to two explanation tags ("Players like you book here", "Matches your usual Tue 20:00", "Free at 17:00 instead").

**Limits.**
- Weights are set by hand; there is no learned model and no offline relevance metric, because there are no real users to measure against.
- The collaborative signal is learned from **generated** bookings, so it reflects the sample data's structure.
- The "collaborative" part is a similarity-based method, not a trained matrix factorisation or neural model.

## Forecast
- Target: daily occupancy (% of open time booked) for a facility's courts.
- Candidates: `seasonal_naive` (baseline), `lag_blend`, `sarima` = SARIMAX(1,0,1)(1,1,1)₇, and `arima_dow` = ARIMA(1,0,0) errors around a day-of-week profile (seven dummy variables). The second ARIMA exists because weekly differencing wastes a week of an eight-week history and was often the worst candidate.
- Validation: 4 rolling-origin folds of 7 days each. MAE, RMSE and MAPE are reported per candidate.
- **Selection rule:** a model is used only if it beats the baseline on **both** MAE and RMSE; otherwise the baseline is used and the response says `beatsBaseline: false`. This is the proposal's acceptance criterion, built in.
- 80% intervals come from the validation errors per step ahead.
- Results are cached in Redis for ten minutes; **Re-run** refreshes.

**Result (2026-12-20, sample data).** A model beat the baseline on both MAE and RMSE at 6 of 7 facilities, and the day-of-week ARIMA was chosen at three of them; at the Arena the baseline stayed. Per-facility table: [REPORT_DRAFT.md](REPORT_DRAFT.md) section 5.5.

**Limits.** The history is synthetic (the proposal's ethics section allows this where live venue data is sparse). A model that beats the baseline here shows the pipeline works, not that it predicts real demand. With perfectly repeating weeks nothing can beat the baseline, which the tests check.

## Pricing advice
A 2-hour window at or above 85% utilisation over 8 weeks gets up to +20%; at or below 35%, up to −20%. Expected lift uses assumed price elasticities (−0.6 and −1.4). These are assumptions. Nothing changes until an admin approves, and approvals apply to new bookings only.

## What to say in the report
- "Recommendations combine collaborative filtering, content and spatial signals in a Python service, with a rule-based fallback when it is unavailable."
- "Forecasts are validated against a seasonal-naive baseline with rolling-origin folds on synthetic data; a model is adopted only if it beats the baseline on MAE and RMSE."
- Do not claim accuracy on real demand, or a trained deep model.
