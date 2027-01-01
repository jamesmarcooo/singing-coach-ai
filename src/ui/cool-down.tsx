// H6 cool-down: the warm-up's W4 card with a countdown, offered after a baseline or a range test.
import { useEffect, useRef, useState } from "react";
import { isFastMode } from "../debug";
import { WARMUPS } from "../domain/exercises/warmups";
import { en } from "../i18n/en";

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
export function CoolDown() {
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
