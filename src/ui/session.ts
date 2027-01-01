// The practice session in progress: one per tab, shared by the screens of a flow (warm-up →
// baseline), so it lives here rather than in a component. It counts voiced time (spec §8.1
// session.voiced_seconds) from the engine's frames.
import { useCallback, useSyncExternalStore } from "react";
import type { AudioEngine } from "../audio/engine";
import { audioEngine } from "../audio/engine-instance";
import { analysisSizes } from "../audio/pitch-core";
import type { EngineFrame } from "../domain/pitch/engine";
import type { Level, Repo } from "../db/repo";
import { useRepo } from "./RepoProvider";

/** How often the voiced seconds counted so far are written. */
export const VOICED_FLUSH_MS = 5000;

type SessionRepo = { sessions: Pick<Repo["sessions"], "start" | "addVoicedSeconds" | "end"> };
type FrameSource = Pick<AudioEngine, "onFrame" | "context" | "stream">;

export interface SessionStore {
  subscribe(onChange: () => void): () => void;
  /** The open session's id, or null. */
  getSnapshot(): number | null;
  /** Starts a session, or returns the id of the one already open (or opening). */
  begin(repo: SessionRepo, level: Level): Promise<number>;
  /**
   * Writes the remaining voiced seconds, ends the session and clears the store. No-op if none is
   * open, or if `id` is given and isn't the open session's (a screen ending only what it began).
   */
  finish(id?: number): Promise<void>;
  /**
   * Writes the voiced seconds counted so far now, keeping the session open (e.g. when a screen
   * turns the mic off mid-session). No-op if none is open.
   */
  flush(): Promise<void>;
}

export function createSessionStore(
  engine: FrameSource,
  { flushMs = VOICED_FLUSH_MS }: { flushMs?: number } = {},
): SessionStore {
  const subscribers = new Set<() => void>();
  let id: number | null = null;
  let repo: SessionRepo | null = null;
  let opening: Promise<number> | null = null;
  let unsubscribe: (() => void) | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  /** Voiced seconds counted but not yet written. */
  let unwritten = 0;
  /** Seconds per frame: the analyser's hop at the engine's rate (ADR-0002 D9), cached per rate. */
  let hopRate = 0;
  let hopSec = 0;

  const notify = () => {
    for (const cb of subscribers) cb();
  };

  function onFrame(f: EngineFrame): void {
    if (!f.voiced) return;
    const rate = engine.context?.sampleRate;
    if (!rate) return;
    if (rate !== hopRate) {
      hopRate = rate;
      hopSec = analysisSizes(rate).hop / rate;
    }
    unwritten += hopSec;
  }

  async function flush(): Promise<void> {
    if (id === null || repo === null || unwritten <= 0) return;
    const sid = id;
    const seconds = unwritten;
    unwritten = 0;
    try {
      await repo.sessions.addVoicedSeconds(sid, seconds);
    } catch {
      // Try again at the next flush.
      if (id === sid) unwritten += seconds;
    }
  }

  return {
    subscribe(onChange) {
      subscribers.add(onChange);
      return () => {
        subscribers.delete(onChange);
      };
    },

    getSnapshot() {
      return id;
    },

    begin(r, level) {
      if (id !== null) return Promise.resolve(id);
      if (opening) return opening;
      const p = (async () => {
        const label = engine.stream?.getAudioTracks()[0]?.label || undefined;
        const newId = await r.sessions.start(level, label);
        id = newId;
        repo = r;
        unwritten = 0;
        unsubscribe = engine.onFrame(onFrame);
        timer = setInterval(() => void flush(), flushMs);
        notify();
        return newId;
      })();
      opening = p;
      p.then(
        () => {
          if (opening === p) opening = null;
        },
        () => {
          if (opening === p) opening = null;
        },
      );
      return p;
    },

    flush,

    async finish(only) {
      if (opening) await opening.catch(() => {});
      if (id === null || repo === null) return;
      if (only !== undefined && only !== id) return;
      const sid = id;
      const r = repo;
      const seconds = unwritten;
      clearInterval(timer);
      unsubscribe?.();
      unsubscribe = null;
      id = null;
      repo = null;
      unwritten = 0;
      notify();
      try {
        if (seconds > 0) await r.sessions.addVoicedSeconds(sid, seconds);
      } finally {
        await r.sessions.end(sid);
      }
    },
  };
}

/** The app's one session store, on the shared engine. */
export const appSession: SessionStore = createSessionStore(audioEngine);

/** The open session (shared across screens) and how to begin and finish it. */
export function useSession(): {
  sessionId: number | null;
  begin(level: Level): Promise<number>;
  finish(id?: number): Promise<void>;
  flush(): Promise<void>;
} {
  const repo = useRepo();
  const sessionId = useSyncExternalStore(appSession.subscribe, appSession.getSnapshot);
  const begin = useCallback((level: Level) => appSession.begin(repo, level), [repo]);
  const finish = useCallback((id?: number) => appSession.finish(id), []);
  const flush = useCallback(() => appSession.flush(), []);
  return { sessionId, begin, finish, flush };
}
