import { describe, expect, it, vi } from "vitest";
import type { Level } from "../../../src/db/repo";
import { createSessionStore } from "../../../src/ui/session";
import { createSessionOwnership } from "../../../src/ui/session-ownership";

// Warmup's leave-cleanup ends only the session the warm-up itself began (Task 8 `begunHere`).

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const engine = { context: null, stream: null, onFrame: () => () => {} };
  const store = createSessionStore(engine, { flushMs: 60_000 });
  let next = 1;
  const sessions = {
    start: vi.fn<(level: Level) => Promise<number>>(async () => next++),
    addVoicedSeconds: vi.fn(async () => {}),
    end: vi.fn<(id: number) => Promise<void>>(async () => {}),
  };
  const finish = vi.fn((id: number) => store.finish(id));
  return { store, repo: { sessions }, sessions, finish };
}

describe("session ownership (warm-up leave-cleanup)", () => {
  it("a session already open when the screen mounts is not finished by its release", async () => {
    const { store, repo, sessions, finish } = setup();
    const id = await store.begin(repo, "L0"); // opened elsewhere (e.g. before the warm-up)
    const own = createSessionOwnership();
    // The screen sees an open session, so it never begins (or tracks) one.
    own.release(finish);
    await flush();
    expect(finish).not.toHaveBeenCalled();
    expect(sessions.end).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toBe(id);
  });

  it("finishes the session the screen began", async () => {
    const { store, repo, sessions, finish } = setup();
    const own = createSessionOwnership();
    own.track(store.begin(repo, "L0"));
    await flush();
    own.release(finish);
    await flush();
    expect(finish).toHaveBeenCalledWith(1);
    expect(sessions.end).toHaveBeenCalledWith(1);
    expect(store.getSnapshot()).toBeNull();
  });

  it("a begin still in flight at release is finished once it resolves", async () => {
    const { store, repo, sessions, finish } = setup();
    let open!: (id: number) => void;
    sessions.start.mockImplementationOnce(() => new Promise<number>((r) => (open = r)));
    const own = createSessionOwnership();
    own.track(store.begin(repo, "L0"));
    own.release(finish);
    expect(finish).not.toHaveBeenCalled();
    open(7);
    await flush();
    expect(finish).toHaveBeenCalledWith(7);
    expect(sessions.end).toHaveBeenCalledWith(7);
  });

  it("a begin that was called off (resolves null) finishes nothing", async () => {
    const { finish } = setup();
    const own = createSessionOwnership();
    own.track(Promise.resolve(null));
    own.release(finish);
    await flush();
    expect(finish).not.toHaveBeenCalled();
  });

  it("releases once: a second release does nothing", async () => {
    const { store, repo, finish } = setup();
    const own = createSessionOwnership();
    own.track(store.begin(repo, "L0"));
    await flush();
    own.release(finish);
    own.release(finish);
    await flush();
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("a rejected begin finishes nothing and doesn't throw", async () => {
    const { finish } = setup();
    const own = createSessionOwnership();
    const failed = Promise.reject(new Error("db"));
    failed.catch(() => {});
    own.track(failed);
    own.release(finish);
    await flush();
    expect(finish).not.toHaveBeenCalled();
  });
});
