// Kysely table types for the SQLite schema (spec §8.1). Keep in step with src/db/migrations/.
// `Generated` marks columns SQLite fills in when an insert omits them (row ids and defaults).
import type { Generated } from "kysely";

export interface SchemaMigrationsTable {
  version: number;
  applied_at: string;
}

export interface SettingsTable {
  key: string;
  /** JSON. */
  value: string;
}

export interface ProfileTable {
  /** Always 1: there is one profile. */
  id: number;
  birth_year: number | null;
  sex: string | null;
  region: string | null;
  /** Semicolon-separated, e.g. "en;fil". */
  languages: string | null;
  speaking_midi: number | null;
  level: Generated<string>;
  created_at: string;
}

export interface SessionTable {
  id: Generated<number>;
  started_at: string;
  ended_at: string | null;
  level_at_start: string;
  warmup_done: Generated<number>;
  voiced_seconds: Generated<number>;
  /** JSON array. */
  health_flags: Generated<string>;
  device_label: string | null;
}

export interface AttemptTable {
  id: Generated<number>;
  session_id: number;
  /** 'exercise' | 'song' | 'range' | 'baseline' */
  kind: string;
  exercise_id: string | null;
  song_id: string | null;
  transpose: number | null;
  started_at: string;
  duration_ms: number;
  score: number | null;
  hit_rate: number | null;
  mean_abs_cents: number | null;
  bias_cents: number | null;
  stability_sd_cents: number | null;
  /** JSON: targets, tolerance, level. */
  params: Generated<string>;
}

export interface NoteEventTable {
  attempt_id: number;
  target_midi: number;
  start_ms: number;
  dur_ms: number;
  score: number;
  mean_cents: number | null;
  sd_cents: number | null;
  onset_ms: number | null;
}

export interface PitchTraceTable {
  attempt_id: number;
  frame_hz: number;
  /** e.g. 'f32-u8-i8-delta-v1' */
  codec: string;
  data: Uint8Array;
}

export interface NoteStatsTable {
  midi: number;
  alpha: number;
  beta: number;
  sum_abs_cents: Generated<number>;
  n: Generated<number>;
  bias_cents: Generated<number>;
  sd_cents: number | null;
  last_seen: string | null;
}

export interface RangeResultTable {
  id: Generated<number>;
  session_id: number | null;
  full_low_midi: number | null;
  full_high_midi: number | null;
  comf_low_midi: number | null;
  comf_high_midi: number | null;
  voice_type: string | null;
  voice_type_confidence: string | null;
  created_at: string;
  /** v2. JSON: the full VoiceTypeGuess. */
  voice_type_json: string | null;
  /** v2. 'sustains' | 'fallback' | null. */
  comfortable_source: string | null;
}

export interface BaselineTable {
  id: Generated<number>;
  session_id: number | null;
  match_hit_rate: number | null;
  match_mean_abs_cents: number | null;
  discrimination_threshold_cents: number | null;
  created_at: string;
}

export interface DB {
  schema_migrations: SchemaMigrationsTable;
  settings: SettingsTable;
  profile: ProfileTable;
  session: SessionTable;
  attempt: AttemptTable;
  note_event: NoteEventTable;
  pitch_trace: PitchTraceTable;
  note_stats: NoteStatsTable;
  range_result: RangeResultTable;
  baseline: BaselineTable;
}
