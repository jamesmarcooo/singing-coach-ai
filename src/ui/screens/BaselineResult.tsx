import { useEffect, useState } from "react";
import { MATCH_OFFSETS } from "../../domain/exercises/baseline";
import { discriminationWords, matchSummary } from "../../domain/exercises/baseline-copy";
import type { Baseline } from "../../db/repo";
import { en } from "../../i18n/en";
import { CoolDown } from "../cool-down";
import { navigate } from "../navigate";
import { useRepo } from "../RepoProvider";

/** M6 result: plain words first (§3.4); cents only under "Advanced"; optional cool-down (H6). */
export function BaselineResult() {
  const repo = useRepo();
  const [baseline, setBaseline] = useState<Baseline | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [coolingDown, setCoolingDown] = useState(false);

  useEffect(() => {
    let active = true;
    repo.baselines.latestCompleted().then(
      (b) => {
        if (active) setBaseline(b);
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
  if (baseline === undefined) return null;
  if (baseline === null) {
    return (
      <section>
        <h2>{en.baselineResultTitle}</h2>
        <p>{en.resultNone}</p>
        <p>
          <a href="#/">{en.backToHome}</a>
        </p>
      </section>
    );
  }

  const total = MATCH_OFFSETS.length;
  const hits = Math.round(baseline.matchHitRate * total);
  const threshold = baseline.discriminationThresholdCents;
  const mean = baseline.matchMeanAbsCents;

  return (
    <section>
      <h2>{en.resultHeadline}</h2>
      <div className="card">
        {/* Ear first (J1, §3.1): the listening result leads. */}
        <p>{discriminationWords(threshold)}</p>
        <p>{matchSummary(hits, total)}</p>
        <details>
          <summary>{en.advanced}</summary>
          <p>{en.advancedThreshold(Math.round(threshold))}</p>
          <p>{en.advancedMeanCents(mean === null ? null : Math.round(mean))}</p>
        </details>
      </div>

      <p>
        <button type="button" onClick={() => navigate("#/practice")}>
          {en.goToPractice}
        </button>
      </p>

      {/* H6: the optional cool-down, after the primary next step. */}
      {coolingDown ? (
        <CoolDown />
      ) : (
        <p>
          <button type="button" className="secondary" onClick={() => setCoolingDown(true)}>
            {en.coolDown}
          </button>
        </p>
      )}
    </section>
  );
}
