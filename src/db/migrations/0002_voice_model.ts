// Schema v2: the voice model (S8) and complete range results (ADR-0003 D8). Never edit this file
// once shipped; schema changes are new numbered migrations.

export const version = 2;

export const statements: readonly string[] = [
  // The full VoiceTypeGuess as JSON; voice_type / voice_type_confidence keep a summary.
  `ALTER TABLE range_result ADD COLUMN voice_type_json TEXT`,
  // 'sustains' | 'fallback' | NULL, so a stored result is a complete RangeAnalysis.
  `ALTER TABLE range_result ADD COLUMN comfortable_source TEXT`,
  // When the voice model's weekly decay was last applied (data, not DDL). Kept if already set.
  `INSERT OR IGNORE INTO settings (key, value) VALUES ('voiceModelDecayedAt', json_quote(strftime('%Y-%m-%dT%H:%M:%fZ','now')))`,
];
