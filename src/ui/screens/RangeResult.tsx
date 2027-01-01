import { useEffect, useState } from "react";
import type { StoredRangeResult } from "../../db/repo";
import { noteName } from "../../domain/pitch/notes";
import type { VoiceTypeGuess } from "../../domain/range/voice-type";
import type { NoteStat } from "../../domain/voice-model/model";
import { en } from "../../i18n/en";
import { KeyboardStrip } from "../keyboard/KeyboardStrip";
import { visibleSpan } from "../keyboard/layout";
import { navigate } from "../navigate";
import { useRepo } from "../RepoProvider";

/** The strip's drawing width in SVG units; it scales to the page. */
const STRIP_WIDTH = 480;

type Loaded = { result: StoredRangeResult | null; stats: ReadonlyMap<number, NoteStat> };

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
 * strip, note numbers only under "Advanced" (§3.4). With thin data it claims no range it doesn't
 * have. The end reasons of the test aren't stored, so they aren't shown.
 */
export function RangeResult() {
  const repo = useRepo();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      repo.range.latest(),
      // The heat is extra: without it the strip still shows the ranges.
      repo.voiceModel.load(new Date().toISOString()).catch(() => new Map<number, NoteStat>()),
    ]).then(
      ([result, stats]) => {
        if (active) setLoaded({ result, stats });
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
  if (loaded === null) return null;
  const { result, stats } = loaded;
  const back = (
    <p>
      <a href="#/">{en.backToHome}</a>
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

  return (
    <section>
      <h2>{en.rangeResultTitle}</h2>
      <div className="card">
        {comfortable !== null && (
          <p>
            <strong>
              {en.rangeComfortableLine(noteName(comfortable.low), noteName(comfortable.high))}
            </strong>
          </p>
        )}
        {/* Too few held notes to measure the comfortable range from them (ADR-0003 D4). */}
        {comfortableSource !== "sustains" && <p>{en.rangeNeedMore}</p>}
        <KeyboardStrip
          {...visibleSpan(full)}
          width={STRIP_WIDTH}
          full={full}
          comfortable={comfortable}
          stats={stats}
        />
        <p>{voiceTypeLine(voiceType)}</p>
        <p>{en.rangeSnapshot}</p>
        {full !== null && <p>{en.rangeUsedFor}</p>}
        {full !== null && (
          <details>
            <summary>{en.advanced}</summary>
            <p>{en.rangeFullLine(noteName(full.low), noteName(full.high))}</p>
            <p>{en.rangeMidiFull(full.low, full.high)}</p>
            {comfortable !== null && (
              <p>{en.rangeMidiComfortable(comfortable.low, comfortable.high)}</p>
            )}
          </details>
        )}
        {/* H7. */}
        <p className="health-note">{en.rangeH7}</p>
      </div>

      <p>
        <button type="button" onClick={() => navigate("#/practice")}>
          {en.goToPractice}
        </button>
      </p>
      {back}
    </section>
  );
}
