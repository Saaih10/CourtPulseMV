# Intelligence in CourtPulse: what it is and what it is not

The proposal asks for "AI-based recommendations" and "time-series forecasting". This page states plainly what the code does, so the report does not claim more than the system delivers. It is written for a marker who may read the source.

## Summary
| Feature | Technique | Trained model? | Where |
| --- | --- | --- | --- |
| Court recommendations | Weighted scoring (content-based plus a popularity term) | No | `apps/web/lib/demo/routes.ts`, `/api/recommendations` |
| Preferences in ranking | Extra weights for sport, time of day, budget | No | same endpoint, set in Settings |
| Waitlist priority | Linear score of wait, reliability, no-show penalty, affinity | No | `lib/demo/waitlist.ts` |
| Demand forecast | Two statistical models, chosen by a rolling backtest | Fitted on the sample history at run time | `lib/demo/forecast.ts` |
| Dynamic pricing advice | Threshold rule on utilisation with elasticity assumptions | No | `lib/demo/pricing.ts` |

None of this runs in Python and none of it is a neural network or a trained recommender. In the report, call the recommender a **hybrid scoring prototype** and the forecast **statistical baselines with rolling-origin validation**. Both are honest, defensible names.

## Recommendations
For each court that is free at the chosen time, or has a free time within 3 hours of it:

```
score = 0.30 * availability            (1 if free at the requested time, 0.45 if only an alternative time is free)
      + 0.25 * proximity               (exp(-distance_km / 2.5); 0.5 when location is off)
      + 0.25 * familiarity * popularity (0.8 for the player's usual facility, 0.35 otherwise)
      + 0.10 * habit                   (matches the player's usual weekday and hour)
      + 0.10 * value                   (cheaper than the median price in the pool)
      + 0.12 * preferred sport         (Settings)
      + 0.08 * preferred time of day   (Settings)
      + 0.06 * within budget           (Settings)
```
Each result carries up to two plain-language reasons ("You play here often", "Free at 17:00 instead", "Your preferred sport"). That makes the ranking explainable, which matters for trust.

**Limits.**
- The "history" for the sample player is hard-coded in the seed data (a Tuesday 20:00 habit at one court). A real system would learn it from the player's booking log.
- The weights are chosen by hand, not tuned on data. There is no precision or recall figure because there are no real users to measure against.
- No collaborative filtering ("players like you") is implemented. Describe the method as content-based with a popularity prior.

## Demand forecast
- Target: daily occupancy for a facility's courts.
- Models: a lag blend and a seasonal naive baseline.
- Validation: 4 rolling-origin folds of 7 days. The model with the lower mean absolute error (MAE) is used. MAE, RMSE, MAPE and an 80% interval are reported, and the admin hub plots actual against both models.
- Data: 8 weeks of generated history. The sample data comes from a seeded random generator with a demand curve (busy evenings and weekends, quiet mornings), so the forecast is learning a pattern that was put there on purpose. **Do not present the accuracy numbers as evidence the model works on real demand.**

## Pricing advice
- A 2-hour window that is 85% or more full for the last 8 weeks gets a suggestion of up to +20%; one that is 35% or less gets up to -20%. In between, nothing.
- The expected revenue effect uses assumed price elasticities (-0.6 when raising a price, -1.4 when cutting). These are assumptions, not estimates from data, and the interface labels the output advisory.
- Nothing changes until an admin approves it, and approvals apply to new bookings only.

## What to say in the report
- "The recommender is a transparent weighted-scoring prototype. It is designed so a trained model can replace the scoring function without changing the API."
- "Forecasting uses two statistical baselines validated by rolling-origin backtesting, on synthetic data. Accuracy on real data is future work."
- "A Python training pipeline is out of scope for the local prototype."
