import { useEffect, useState } from "react";
import type { StoredRangeResult } from "../../db/repo";
import { noteName } from "../../domain/pitch/notes";
import type { VoiceTypeGuess } from "../../domain/range/voice-type";
import { en } from "../../i18n/en";
import { KeyboardStrip } from "../keyboard/KeyboardStrip";
import { visibleSpan } from "../keyboard/layout";
import { navigate } from "../navigate";
import { resultWording } from "../range-wording";
import { useRepo } from "../RepoProvider";

/** The strip's drawing width in SVG units; it scales to the page. */
const STRIP_WIDTH = 480;

function voiceTypeLine(voiceType: VoiceTypeGuess): string {
  switch (voiceType.kind) {
    case "likely":
      return en.voiceLikely(en.voiceTypeNames[voiceType.type]);
    case "between": {
      const [a, b] = voiceType.types;
      return en.voiceBetween(en.voiceTypeNames[a], en.voiceTypeNames[b]);
    }
    default:
      return en.voiceNone;
  }
}

/**
 * M7/M8 result (Week 3 plan Task 8): the latest range test in plain words and on the keyboard
 * strip, note numbers only under "Advanced" (§3.4). It claims no more than was measured: a
 * fallback range is called a first guess, and with no range at all there is no keyboard either.
 * The end reasons of the test aren't stored, so they aren't shown.
 */
export function RangeResult() {
  const repo = useRepo();
  /** Undefined while loading; null when no range has been saved. */
  const [result, setResult] = useState<StoredRangeResult | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [now] = useState(() => new Date());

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
  const back = (
    <p>
      <a href="#/">{en.backToHome}</a>
    </p>
  );
  const practice = (className?: string) => (
    <p>
      <button type="button" className={className} onClick={() => navigate("#/practice")}>
        {en.goToPractice}
      </button>
    </p>
  );
  if (result === null) {
    return (
      <section>
        <h2>{en.rangeTitle}</h2>
        <p>
          <a className="button" href="#/range">
            {en.homeFindRange}
          </a>
        </p>
        {back}
      </section>
    );
  }

  const { full, comfortable, comfortableSource, voiceType } = result;

  // Nothing range-shaped to show: an empty keyboard would read as a score of zero (E8).
  if (full === null) {
    return (
      <section>
        <h2>{en.rangeTitle}</h2>
        <div className="card">
          <p>{en.rangeNoneYet}</p>
          {/* H7. */}
          <p className="health-note">{en.rangeH7}</p>
        </div>
        <p>
          <a className="button" href="#/range">
            {en.homeRedoRange}
          </a>
        </p>
        {practice("secondary")}
        {back}
      </section>
    );
  }

  const words = resultWording(result, now);

  return (
    <section>
      <h2>{words.title}</h2>
      <div className="card">
        {words.comfortable !== null && (
          <p>
            <strong>{words.comfortable}</strong>
          </p>
        )}
        {/* Too few held notes to measure the comfortable range from them (ADR-0003 D4). */}
        {comfortableSource !== "sustains" && <p>{en.rangeNeedMore}</p>}
        {/* No heat here: this is one test's snapshot, not the voice model (E14). */}
        <KeyboardStrip
          {...visibleSpan(full)}
          width={STRIP_WIDTH}
          full={full}
          comfortable={comfortable}
          comfortableLabel={
            comfortableSource === "fallback" ? en.rangeLegendComfortableEstimate : undefined
          }
        />
        <p>{voiceTypeLine(voiceType)}</p>
        <p>{words.snapshot}</p>
        <p>{en.rangeUsedFor}</p>
        <details>
          <summary>{en.advanced}</summary>
          <p>{en.rangeFullLine(noteName(full.low), noteName(full.high))}</p>
          <p>{en.rangeMidiFull(full.low, full.high)}</p>
          {comfortable !== null && (
            <p>{en.rangeMidiComfortable(comfortable.low, comfortable.high)}</p>
          )}
        </details>
        {/* H7. */}
        <p className="health-note">{en.rangeH7}</p>
      </div>

      {practice()}
      {back}
    </section>
  );
}
