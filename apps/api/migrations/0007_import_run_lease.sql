-- A running import refreshes its heartbeat; a run without one for minutes
-- belongs to a process that died and is reclaimed by any instance.
ALTER TABLE import_runs ADD COLUMN heartbeat_at TIMESTAMPTZ;
