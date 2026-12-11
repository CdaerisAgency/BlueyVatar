-- Last time each scheduled maintenance job ran, so a restart does not run a job again straight away.
-- Holds no per-account data.
CREATE TABLE job_runs (
  job     text PRIMARY KEY,
  ran_at  timestamptz NOT NULL
);
