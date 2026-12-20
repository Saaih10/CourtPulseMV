-- CourtPulse MV schema.
-- The rule "two active bookings on one court can never overlap" is enforced by the database itself:
-- a GiST exclusion constraint over (court, time range). No application bug or race can bypass it.

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE users (
  id            text PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  role          text NOT NULL CHECK (role IN ('USER', 'ADMIN', 'SUPER_ADMIN')),
  region        text CHECK (region IN ('HULHUMALE', 'MALE')),
  password_hash text,                              -- Argon2id. NULL only for sample accounts with one-click sign-in
  can_login     boolean NOT NULL DEFAULT true,     -- false for the sample players, who are not real mailboxes
  active        boolean NOT NULL DEFAULT true,
  completed     integer NOT NULL DEFAULT 0 CHECK (completed >= 0),
  no_shows      integer NOT NULL DEFAULT 0 CHECK (no_shows >= 0),
  failed_logins integer NOT NULL DEFAULT 0,
  locked_until  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE facilities (
  id      text PRIMARY KEY,
  name    text NOT NULL UNIQUE,
  island  text NOT NULL CHECK (island IN ('MALE', 'HULHUMALE_1', 'HULHUMALE_2')),
  address text NOT NULL,
  lat     double precision NOT NULL,
  lng     double precision NOT NULL,
  geo     geography(Point, 4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography) STORED
);
CREATE INDEX facilities_geo_idx ON facilities USING gist (geo);

CREATE TABLE courts (
  id          text PRIMARY KEY,
  facility_id text NOT NULL REFERENCES facilities (id),
  name        text NOT NULL,
  sport       text NOT NULL CHECK (sport IN ('FUTSAL', 'BADMINTON', 'TURF_FOOTBALL')),
  surface     text NOT NULL,
  indoor      boolean NOT NULL,
  rate        integer NOT NULL CHECK (rate BETWEEN 50 AND 5000),
  opens       integer NOT NULL CHECK (opens % 60 = 0),     -- minutes after local midnight
  closes      integer NOT NULL CHECK (closes % 60 = 0),
  pop         numeric(4, 2) NOT NULL DEFAULT 1,
  UNIQUE (facility_id, name)
);

CREATE TABLE bookings (
  id              text PRIMARY KEY,
  ref             text NOT NULL UNIQUE,
  court_id        text NOT NULL REFERENCES courts (id),
  user_id         text NOT NULL REFERENCES users (id),
  start_at        timestamptz NOT NULL,
  end_at          timestamptz NOT NULL,
  -- half-open interval [start, end): 18:00-19:00 and 19:00-20:00 do not overlap
  during          tstzrange GENERATED ALWAYS AS (tstzrange(start_at, end_at, '[)')) STORED,
  status          text NOT NULL CHECK (status IN ('HELD', 'CONFIRMED', 'CHECKED_IN', 'CANCELLED', 'NO_SHOW', 'EXPIRED')),
  source          text NOT NULL,
  price           integer NOT NULL,
  hold_expires_at timestamptz,
  checked_in_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  entry_id        text,
  guest_name      text,
  CHECK (end_at > start_at),
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (court_id WITH =, during WITH &&) WHERE (status IN ('HELD', 'CONFIRMED', 'CHECKED_IN'))
);
CREATE INDEX bookings_user_idx ON bookings (user_id, start_at DESC);
CREATE INDEX bookings_court_time_idx ON bookings (court_id, start_at);
CREATE INDEX bookings_status_idx ON bookings (status, start_at);

CREATE TABLE waitlist_entries (
  id                text PRIMARY KEY,
  court_id          text NOT NULL REFERENCES courts (id),
  user_id           text NOT NULL REFERENCES users (id),
  start_at          timestamptz NOT NULL,
  end_at            timestamptz NOT NULL,
  flex_minutes      integer NOT NULL DEFAULT 0,
  any_court         boolean NOT NULL DEFAULT false,
  max_price         integer,
  status            text NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'OFFERED', 'CLAIMED', 'DECLINED', 'EXPIRED', 'CANCELLED')),
  score             numeric(8, 2) NOT NULL DEFAULT 0,
  breakdown         jsonb NOT NULL DEFAULT '{}',
  joined_at         timestamptz NOT NULL DEFAULT now(),
  offered_at        timestamptz,
  offer_expires_at  timestamptz,
  offered_booking_id text
);
CREATE INDEX waitlist_slot_idx ON waitlist_entries (court_id, start_at, status);
CREATE INDEX waitlist_user_idx ON waitlist_entries (user_id);
CREATE UNIQUE INDEX waitlist_one_active_per_slot ON waitlist_entries (user_id, court_id, start_at) WHERE status IN ('WAITING', 'OFFERED');

CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  chain      text NOT NULL,                 -- one hash chain per court, plus 'global'
  at         timestamptz NOT NULL DEFAULT now(),
  event      text NOT NULL,
  actor_type text NOT NULL,
  actor_name text,
  booking_id text,
  court_id   text,
  payload    jsonb NOT NULL DEFAULT '{}',
  prev_hash  text,
  hash       text NOT NULL
);
CREATE INDEX audit_chain_idx ON audit_log (chain, id);
CREATE INDEX audit_court_idx ON audit_log (court_id, id DESC);
-- Append-only: the application role may insert and read, never edit or delete.
CREATE FUNCTION audit_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_log is append-only'; END $$;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

CREATE TABLE rate_rules (
  id          text PRIMARY KEY,
  court_id    text NOT NULL REFERENCES courts (id),
  dow         integer NOT NULL CHECK (dow BETWEEN 0 AND 6),
  start_min   integer NOT NULL,
  end_min     integer NOT NULL,
  rate        integer NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pricing_recs (
  id         text PRIMARY KEY,
  court_id   text NOT NULL REFERENCES courts (id),
  data       jsonb NOT NULL,
  status     text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'DISMISSED')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id          text PRIMARY KEY,
  user_id     text NOT NULL REFERENCES users (id),
  channel     text NOT NULL CHECK (channel IN ('email', 'sms')),
  kind        text NOT NULL,
  to_addr     text NOT NULL,
  subject     text NOT NULL,
  body        text NOT NULL,
  status      text NOT NULL CHECK (status IN ('sent', 'scheduled', 'logged', 'failed')),
  send_at     timestamptz,
  provider_id text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

CREATE TABLE preferences (
  user_id   text PRIMARY KEY REFERENCES users (id),
  sport     text,
  time_window text NOT NULL DEFAULT 'any',
  max_price integer
);

CREATE TABLE qr_scans (
  jti text PRIMARY KEY,                       -- a pass code can be scanned once: replays hit the primary key
  at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app_meta (
  key   text PRIMARY KEY,
  value text NOT NULL
);

CREATE TABLE idempotency_keys (
  key        text PRIMARY KEY,
  fingerprint text NOT NULL,
  status     integer NOT NULL,
  response   jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
