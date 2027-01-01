import { useEffect, useRef, useState } from "react";
import { isFastMode } from "../../debug";
import { MATCH_OFFSETS } from "../../domain/exercises/baseline";
import { discriminationWords, matchSummary } from "../../domain/exercises/baseline-copy";
import { WARMUPS } from "../../domain/exercises/warmups";
import type { Baseline } from "../../db/repo";
import { en } from "../../i18n/en";
import { navigate } from "../navigate";
import { useRepo } from "../RepoProvider";

/** `?debug=1&fast=1`: the cool-down lasts 1 s (e2e). */
const FAST_COOL_DOWN_SEC = 1;
const TICK_MS = 200;
const W4 = WARMUPS.find((w) => w.id === "W4")!;

/** Splits "Title: instruction" copy, as the warm-up cards do. */
function splitCard(text: string): { title: string | null; instruction: string } {
  const at = text.indexOf(": ");
  return at < 0
    ? { title: null, instruction: text }
    : { title: text.slice(0, at), instruction: text.slice(at + 2) };
}

/**
 * H6 cool-down: the W4 card with a countdown. The session has already ended, so nothing is
 * recorded and the mic stays off.
 */
function CoolDown() {
  const [durationMs] = useState(() => (isFastMode() ? FAST_COOL_DOWN_SEC : W4.durationSec) * 1000);
  const [secondsLeft, setSecondsLeft] = useState(() => Math.ceil(durationMs / 1000));
  const startedAt = useRef<number | null>(null);

  useEffect(() => {
    startedAt.current ??= performance.now();
    const timer = setInterval(() => {
      const left = Math.max(0, durationMs - (performance.now() - startedAt.current!));
      setSecondsLeft(Math.ceil(left / 1000));
      if (left <= 0) clearInterval(timer);
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [durationMs]);

  const card = splitCard(en.warmups[W4.titleKey]);
  return (
    <div className="card">
      {card.title && <h3>{card.title}</h3>}
      <p>{card.instruction}</p>
      <p data-testid="countdown" aria-live="off" style={{ fontSize: "1.5rem", fontWeight: 600 }}>
        {en.warmupTimeLeft(secondsLeft)}
      </p>
      {secondsLeft === 0 && <p>{en.coolDownDone}</p>}
    </div>
  );
}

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
