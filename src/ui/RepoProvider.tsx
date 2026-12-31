// Opens the app's database once, and gives the screens below it the Repo.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { DbError } from "../db/client";
import { getAppDb } from "../db/db-instance";
import type { Repo } from "../db/repo";
import { en } from "./i18n/en";

const RepoContext = createContext<Repo | null>(null);

type State =
  { kind: "loading" } | { kind: "ready"; repo: Repo } | { kind: "failed"; message: string };

/** Only a failed or timed-out open means another tab holds the storage. */
export function openErrorMessage(err: unknown): string {
  const locked = err instanceof DbError && ["init-failed", "init-timeout"].includes(err.code);
  return locked ? en.dbLocked : en.dbError;
}

export function RepoProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let active = true;
    getAppDb().then(
      ({ repo }) => {
        if (active) setState({ kind: "ready", repo });
      },
      (err: unknown) => {
        if (active) setState({ kind: "failed", message: openErrorMessage(err) });
      },
    );
    return () => {
      active = false;
    };
  }, []);

  if (state.kind === "loading") return <p>{en.dbSpike.opening}</p>;
  if (state.kind === "failed") {
    return (
      <p role="alert" className="card">
        {state.message}
      </p>
    );
  }
  return <RepoContext value={state.repo}>{children}</RepoContext>;
}

export function useRepo(): Repo {
  const repo = useContext(RepoContext);
  if (!repo) throw new Error("useRepo must be used inside a ready RepoProvider");
  return repo;
}
