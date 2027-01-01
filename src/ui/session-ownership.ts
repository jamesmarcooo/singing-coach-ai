/**
 * Which session a screen began, so its leave-cleanup ends only that one (Task 8 `begunHere`). A
 * session that was already open when the screen mounted is never tracked, so never finished here.
 */
export interface SessionOwnership {
  /** Records a begin made by this screen; it resolves with the id, or null if it was called off. */
  track(begin: Promise<number | null>): void;
  /**
   * Ends the session this screen began, waiting for a begin still in flight. Afterwards nothing is
   * tracked, so a second call does nothing.
   */
  release(finish: (id: number) => Promise<void>): void;
}

const noop = () => {};

export function createSessionOwnership(): SessionOwnership {
  let own: number | null = null;
  let pending: Promise<number | null> | null = null;

  return {
    track(begin) {
      pending = begin;
      begin.then(
        (id) => {
          if (pending !== begin) return;
          pending = null;
          if (id !== null) own = id;
        },
        () => {
          if (pending === begin) pending = null;
        },
      );
    },

    release(finish) {
      const id = own;
      const inFlight = pending;
      own = null;
      pending = null;
      if (id !== null) finish(id).catch(noop);
      else if (inFlight) inFlight.then((x) => (x !== null ? finish(x) : undefined)).catch(noop);
    },
  };
}
