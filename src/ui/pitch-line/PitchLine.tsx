import { useEffect, useRef } from "react";
import { en } from "../../i18n/en";
import type { FrameRing } from "./frame-ring";
import { clampedLatestT, layoutPitchLine, viewRange } from "./layout";

export const HISTORY_SEC = 10;
/** Semitones shown above and below the target at minimum; the view grows to fit the voice. */
export const VIEW_HALF_SPAN = 7;

/** Neutral colours: zone colours live in the readout, and nothing here is red (§3.4). */
const LANE_FILL = "rgba(100, 116, 139, 0.18)";
const LANE_CENTRE = "rgba(100, 116, 139, 0.55)";
const LINE_STROKE = "#334155";
/** Target lane height: the week-1 tolerance, ±50 cents. */
const LANE_HALF_SEMITONES = 0.5;

/** Where the view is centred when there is no target (warm-ups): about the middle of adult voices. */
const NO_TARGET_CENTRE = 52;

/** `targetMidi: null` draws the voice alone, with no target lane. */
type Props = { ring: FrameRing; targetMidi: number | null };

/** Canvas pitch line, redrawn on every animation frame from the frame ring. */
export function PitchLine({ ring, targetMidi }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const targetRef = useRef(targetMidi);

  useEffect(() => {
    targetRef.current = targetMidi;
  }, [targetMidi]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const g = canvas?.getContext("2d");
    if (!canvas || !g) return;
    let raf = 0;

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;

      const target = targetRef.current;
      const centre = target ?? NO_TARGET_CENTRE;
      const frames = ring.toArray();
      const now = clampedLatestT(frames) ?? 0;
      const range = viewRange(frames, {
        now,
        historySec: HISTORY_SEC,
        targetMidi: centre,
        halfSpan: VIEW_HALF_SPAN,
      });
      const { segments, yOf } = layoutPitchLine(frames, {
        now,
        historySec: HISTORY_SEC,
        width,
        height,
        ...range,
      });

      g.clearRect(0, 0, width, height);
      if (target !== null) {
        const laneTop = yOf(target + LANE_HALF_SEMITONES);
        g.fillStyle = LANE_FILL;
        g.fillRect(0, laneTop, width, yOf(target - LANE_HALF_SEMITONES) - laneTop);
        g.strokeStyle = LANE_CENTRE;
        g.lineWidth = dpr;
        g.beginPath();
        g.moveTo(0, yOf(target));
        g.lineTo(width, yOf(target));
        g.stroke();
      }

      g.strokeStyle = LINE_STROKE;
      g.lineWidth = 3 * dpr;
      g.lineJoin = "round";
      g.lineCap = "round";
      for (const seg of segments) {
        const [first, ...rest] = seg;
        if (!first) continue;
        g.beginPath();
        g.moveTo(first[0], first[1]);
        for (const [x, y] of rest) g.lineTo(x, y);
        if (rest.length === 0) g.lineTo(first[0] + 0.1, first[1]);
        g.stroke();
      }
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [ring]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={en.pitchLineLabel}
      style={{ display: "block", width: "100%", maxWidth: 720, height: 240 }}
    />
  );
}
