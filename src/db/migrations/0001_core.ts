// Schema v1: the core tables of spec §8.1, copied verbatim. Never edit this file once shipped;
// schema changes are new numbered migrations.

export const version = 1;

export const statements: readonly string[] = [
  `CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`,
  `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)          -- JSON values; includes provider, model, api key, language, tolerance, notation, latency offsets`,
  `CREATE TABLE profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  birth_year INTEGER, sex TEXT, region TEXT, languages TEXT,                 -- 'en;fil'
  speaking_midi REAL, level TEXT NOT NULL DEFAULT 'L0',
  created_at TEXT NOT NULL
)`,
  `CREATE TABLE session (
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL, ended_at TEXT,
  level_at_start TEXT NOT NULL,
  warmup_done INTEGER NOT NULL DEFAULT 0,
  voiced_seconds REAL NOT NULL DEFAULT 0,
  health_flags TEXT NOT NULL DEFAULT '[]',                                    -- JSON array
  device_label TEXT
)`,
  `CREATE TABLE attempt (
  id INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                                                         -- 'exercise' | 'song' | 'range' | 'baseline'
  exercise_id TEXT, song_id TEXT, transpose INTEGER,
  started_at TEXT NOT NULL, duration_ms INTEGER NOT NULL,
  score REAL, hit_rate REAL, mean_abs_cents REAL, bias_cents REAL, stability_sd_cents REAL,
  params TEXT NOT NULL DEFAULT '{}'                                           -- JSON: targets, tolerance, level
)`,
  `CREATE INDEX attempt_session ON attempt(session_id)`,
  `CREATE TABLE note_event (                                                     -- one row per scored target note
  attempt_id INTEGER NOT NULL REFERENCES attempt(id) ON DELETE CASCADE,
  target_midi INTEGER NOT NULL, start_ms INTEGER NOT NULL, dur_ms INTEGER NOT NULL,
  score REAL NOT NULL, mean_cents REAL, sd_cents REAL, onset_ms INTEGER
)`,
  `CREATE INDEX note_event_midi ON note_event(target_midi)`,
  `CREATE TABLE pitch_trace (
  attempt_id INTEGER PRIMARY KEY REFERENCES attempt(id) ON DELETE CASCADE,
  frame_hz REAL NOT NULL,                                                     -- e.g. 187.5
  codec TEXT NOT NULL,                                                        -- 'f32-u8-i8-delta-v1'
  data BLOB NOT NULL
)`,
  `CREATE TABLE note_stats (                                                     -- learned voice model (6.2)
  midi INTEGER PRIMARY KEY,
  alpha REAL NOT NULL, beta REAL NOT NULL,
  sum_abs_cents REAL NOT NULL DEFAULT 0, n INTEGER NOT NULL DEFAULT 0,
  bias_cents REAL NOT NULL DEFAULT 0, sd_cents REAL, last_seen TEXT
)`,
  `CREATE TABLE range_result (
  id INTEGER PRIMARY KEY, session_id INTEGER REFERENCES session(id),
  full_low_midi REAL, full_high_midi REAL, comf_low_midi REAL, comf_high_midi REAL,
  voice_type TEXT, voice_type_confidence TEXT, created_at TEXT NOT NULL
)`,
  `CREATE TABLE baseline (
  id INTEGER PRIMARY KEY, session_id INTEGER REFERENCES session(id),
  match_hit_rate REAL, match_mean_abs_cents REAL, discrimination_threshold_cents REAL,
  created_at TEXT NOT NULL
)`,
];
