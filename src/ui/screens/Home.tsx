import { useEffect, useState } from "react";
import type { StoredRangeResult } from "../../db/repo";
import { noteName } from "../../domain/pitch/notes";
import { en } from "../../i18n/en";
import { useRepo } from "../RepoProvider";

/** The range entry (Week 3 plan Task 8): the test if there's no result yet, else the result. */
function RangeCard() {
  const repo = useRepo();
  const [result, setResult] = useState<StoredRangeResult | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    repo.range.latest().then(
      (r) => {
        if (active) setResult(r);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [repo]);

  if (failed) return <p role="alert">{en.settingsFailed}</p>;
  if (result === undefined) return null;
  if (result === null) {
    return (
      <div className="card actions card-gap-below">
        <a className="button" href="#/range">
          {en.homeFindRange}
        </a>
      </div>
    );
  }
  const { comfortable } = result;
  return (
    <div className="card actions card-gap-below">
      {comfortable !== null && (
        <p>{en.homeComfortableLine(noteName(comfortable.low), noteName(comfortable.high))}</p>
      )}
      <a className="button" href="#/range/result">
        {en.homeSeeRange}
      </a>
      <a className="button secondary" href="#/range">
        {en.homeRedoRange}
      </a>
    </div>
  );
}

export function Home() {
  return (
    <>
      <RangeCard />
      <nav className="actions">
        <a className="button" href="#/practice">
          {en.homeFreePractice}
        </a>
        <a className="button secondary" href="#/settings">
          {en.homeSettings}
        </a>
        <a className="button secondary" href="#/welcome">
          {en.homeRedoFirstRun}
        </a>
      </nav>
    </>
  );
}
