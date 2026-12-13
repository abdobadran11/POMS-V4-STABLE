-- T06 POMS Monitor publisher (contract poms.monitor.envelope.v2). 0022 belongs to the request-lifecycle branch; this file is 0023.
-- Everything here is local to ONE machine: the device registry, the enrolment sessions and the publisher state hold the counters and the signed bytes that must survive a restart but must NEVER be rolled back by a restore
-- (an old copy of the counter or of a revoked device would be a security flaw), so every table is `poms:backup=never`. After a disaster the publisher starts empty and the owner re-enrols the devices (new epoch).
-- No table holds an employee name or id: a device label is a free note typed by the owner and never leaves this database.
CREATE TABLE monitor_publisher_state (
  id smallint PRIMARY KEY CHECK (id = 1),
  status text NOT NULL DEFAULT 'INIT' CHECK (status IN ('INIT','NORMAL','TERMINAL_REISSUE','IDLE_NO_RECIPIENTS','HALTED')),
  enabled boolean NOT NULL DEFAULT false,
  office text NOT NULL CHECK (office ~ '^[A-Za-z0-9_-]{8,64}$'),
  epoch text NOT NULL CHECK (epoch ~ '^[A-Za-z0-9_-]{22}$'),
  ksv integer NOT NULL DEFAULT 1 CHECK (ksv >= 1),
  keyset jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_reserved_seq bigint NOT NULL DEFAULT 0 CHECK (last_reserved_seq >= 0),
  last_published_seq bigint NOT NULL DEFAULT 0 CHECK (last_published_seq >= 0 AND last_published_seq <= last_reserved_seq),
  gen bigint NOT NULL DEFAULT 0 CHECK (gen >= 0),
  registry_version bigint NOT NULL DEFAULT 0 CHECK (registry_version >= 0),
  registry_digest text NOT NULL DEFAULT '',
  pending jsonb,
  terminal jsonb,
  window_frozen jsonb,
  enroll_guard jsonb NOT NULL DEFAULT '{"locked_streak":0,"blocked":false}'::jsonb,
  last_cycle_at timestamptz,
  last_published_at timestamptz,
  last_published_digest text NOT NULL DEFAULT '',
  halt_reason text NOT NULL DEFAULT '',
  alert jsonb,
  upload_failures integer NOT NULL DEFAULT 0 CHECK (upload_failures >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
COMMENT ON TABLE monitor_publisher_state IS 'poms:backup=never';
--> statement-breakpoint
CREATE TABLE monitor_devices (
  rid text PRIMARY KEY CHECK (rid ~ '^[A-Za-z0-9_-]{22}$'),
  dpk text NOT NULL,
  dkid text NOT NULL UNIQUE,
  state text NOT NULL CHECK (state IN ('pending','active','revoked','expired','rejected')),
  label text NOT NULL DEFAULT '' CHECK (char_length(label) <= 80),
  req_digest text NOT NULL,
  session_id text NOT NULL,
  bundle_gen bigint,
  bundle_issued_at timestamptz,
  approved_by_uid text NOT NULL DEFAULT '',
  approved_at timestamptz,
  activated_at timestamptz,
  ended_at timestamptz,
  ended_by_uid text NOT NULL DEFAULT '',
  end_reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (state <> 'active' OR activated_at IS NOT NULL)
);
--> statement-breakpoint
COMMENT ON TABLE monitor_devices IS 'poms:backup=never';
--> statement-breakpoint
-- a rid is never reused and a device that ended never comes back: rows are never deleted and a terminal state is final (the registry digest in the publisher state catches a bypass too)
CREATE FUNCTION monitor_devices_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'monitor_devices rows are never deleted (rid is never reused)'; END IF;
  IF OLD.rid <> NEW.rid OR OLD.dkid <> NEW.dkid OR OLD.dpk <> NEW.dpk THEN RAISE EXCEPTION 'monitor_devices identity is immutable'; END IF;
  IF OLD.state IN ('revoked','expired','rejected') AND NEW.state <> OLD.state THEN RAISE EXCEPTION 'monitor_devices: % is final', OLD.state; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER monitor_devices_guard_trg BEFORE UPDATE OR DELETE ON monitor_devices FOR EACH ROW EXECUTE FUNCTION monitor_devices_guard();
--> statement-breakpoint
CREATE TABLE monitor_enroll_sessions (
  id text PRIMARY KEY,
  ch_id text NOT NULL UNIQUE CHECK (ch_id ~ '^[A-Za-z0-9_-]{22}$'),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','used','expired','cancelled','locked')),
  phase text NOT NULL DEFAULT 'created' CHECK (phase IN ('created','requested','approved')),
  label text NOT NULL DEFAULT '' CHECK (char_length(label) <= 80),
  expires_at timestamptz NOT NULL,
  request_text text,
  req_digest text,
  device_rid text REFERENCES monitor_devices(rid),
  pop_expected text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 3),
  bundle_fp text,
  device_fp text,
  created_by_uid text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
--> statement-breakpoint
CREATE INDEX monitor_enroll_sessions_open_idx ON monitor_enroll_sessions(state, created_at);
--> statement-breakpoint
COMMENT ON TABLE monitor_enroll_sessions IS 'poms:backup=never';
--> statement-breakpoint
CREATE TABLE monitor_events (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,
  actor text NOT NULL DEFAULT 'system',
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);
--> statement-breakpoint
CREATE INDEX monitor_events_at_idx ON monitor_events(at DESC);
--> statement-breakpoint
COMMENT ON TABLE monitor_events IS 'poms:backup=never';
