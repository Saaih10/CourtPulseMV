-- Guided-tour progress: which steps each account has really done. Steps are recorded by the actions themselves
-- (booking, scanning, approving a price), not by clicking a checklist.
CREATE TABLE demo_progress (
  user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  step    text NOT NULL,
  at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, step)
);
