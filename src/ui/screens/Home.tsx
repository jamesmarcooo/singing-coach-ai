import { useEffect, useState } from "react";
import type { StoredRangeResult } from "../../db/repo";
import { en } from "../../i18n/en";
import { homeComfortableText } from "../range-wording";
import { useRepo } from "../RepoProvider";

/**
 * The range entry (Week 3 plan Task 8): the result if there is one with a range to show, else the
 * test. `primary` is this card's only when there is no result, so Home has one primary button.
 */
function RangeCard({ result }: { result: StoredRangeResult | null }) {
  if (result === null) {
    return (
      <div className="card actions card-gap-below">
        <a className="button" href="#/range">
          {en.homeFindRange}
        </a>
      </div>
    );
  }
  const line = homeComfortableText(result);
  return (
    <div className="card actions card-gap-below">
      {line !== null && <p>{line}</p>}
      <a className="button secondary" href="#/range/result">
        {en.homeSeeRange}
      </a>
      <a className="button secondary" href="#/range">
        {en.homeRedoRange}
      </a>
    </div>
  );
}

export function Home() {
  const repo = useRepo();
  /** Undefined while loading. A result with no full range counts as none (E13). */
  const [result, setResult] = useState<StoredRangeResult | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    repo.range.latest().then(
      (r) => {
        if (active) setResult(r?.full ? r : null);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [repo]);

  // Wait for the card, so the buttons don't move under a tap.
  if (result === undefined && !failed) return null;

  return (
    <>
      {failed && <p role="alert">{en.settingsFailed}</p>}
      {result !== undefined && <RangeCard result={result} />}
      <nav className="actions">
        <a className={result === null ? "button secondary" : "button"} href="#/practice">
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
