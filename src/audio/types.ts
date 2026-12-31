/** Why the microphone could not be opened. The UI turns each kind into guidance (Task 8). */
export type MicErrorKind = "denied" | "no-device" | "unknown";

export class MicError extends Error {
  readonly kind: MicErrorKind;

  constructor(kind: MicErrorKind, cause?: unknown) {
    super(`Microphone unavailable: ${kind}`, cause === undefined ? undefined : { cause });
    this.name = "MicError";
    this.kind = kind;
  }
}

/**
 * Maps a `getUserMedia` rejection to a MicError: NotAllowedError → "denied",
 * NotFoundError / OverconstrainedError → "no-device", anything else → "unknown".
 */
export function toMicError(err: unknown): MicError {
  if (err instanceof MicError) return err;
  const name =
    typeof err === "object" && err !== null && "name" in err && typeof err.name === "string"
      ? err.name
      : "";
  switch (name) {
    case "NotAllowedError":
      return new MicError("denied", err);
    case "NotFoundError":
    case "OverconstrainedError":
      return new MicError("no-device", err);
    default:
      return new MicError("unknown", err);
  }
}

/** A start() that a later stop() overtook. Not a failure: the UI ignores it. */
export class StartCancelledError extends Error {
  constructor() {
    super("Audio start was cancelled by stop()");
    this.name = "StartCancelledError";
  }
}
