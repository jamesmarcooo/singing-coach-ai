import { useEffect, useRef } from "react";
import { en } from "../../i18n/en";
import type { FrameRing } from "./frame-ring";
import { clampedLatestT, laneCentre, layoutPitchLine, nextHeldMidi, viewRange } from "./layout";

export const HISTORY_SEC = 10;
/** Semitones shown above and below the target at minimum; the view grows to fit the voice. */
export const VIEW_HALF_SPAN = 7;

/** Neutral colours: zone colours live in the readout, and nothing here is red (§3.4). */
const LANE_FILL = "rgba(100, 116, 139, 0.18)";
const LANE_CENTRE = "rgba(100, 116, 139, 0.55)";
const LINE_STROKE = "#334155";
/** Default lane half-height: the week-1 tolerance, ±50 cents. */
const DEFAULT_TOL_CENTS = 50;

/** Where the view is centred when there is no target (warm-ups): about the middle of adult voices. */
const NO_TARGET_CENTRE = 52;

const NO_FRAMES: readonly never[] = [];

type Props = {
  ring: FrameRing;
  /** null draws the voice alone, with no target lane. */
  targetMidi: number | null;
  /** The lane spans the target ± this many cents. */
  tolCents?: number;
  /** Draw the lane in the octave the learner is singing in (see laneCentre). */
  octaveFold?: boolean;
};

/** Canvas pitch line, redrawn on every animation frame from the frame ring. */
export function PitchLine({
  ring,
  targetMidi,
  tolCents = DEFAULT_TOL_CENTS,
  octaveFold = false,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const targetRef = useRef(targetMidi);
  /** The last voiced median, held through silence so the lane keeps its octave; per ring clear. */
  const heldRef = useRef<{ midi: number | null; clears: number }>({ midi: null, clears: 0 });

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
      const frames = ring.toArray();
      const now = clampedLatestT(frames) ?? 0;
      const held = heldRef.current;
      if (held.clears !== ring.clears) {
        held.clears = ring.clears;
        held.midi = null;
      }
      if (octaveFold) held.midi = nextHeldMidi(frames, now, held.midi);
      // A held value already accounts for this window; without one, laneCentre reads the frames.
      const laneFrames = held.midi === null ? frames : NO_FRAMES;
      const lane =
        target === null ? null : laneCentre(target, laneFrames, now, octaveFold, held.midi);
      const range = viewRange(frames, {
        now,
        historySec: HISTORY_SEC,
        // The view is centred on the lane, so a folded lane is never off-screen.
        targetMidi: lane ?? NO_TARGET_CENTRE,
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
      if (lane !== null) {
        const halfSemitones = tolCents / 100;
        const laneTop = yOf(lane + halfSemitones);
        g.fillStyle = LANE_FILL;
        g.fillRect(0, laneTop, width, yOf(lane - halfSemitones) - laneTop);
        g.strokeStyle = LANE_CENTRE;
        g.lineWidth = dpr;
        g.beginPath();
        g.moveTo(0, yOf(lane));
        g.lineTo(width, yOf(lane));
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
  }, [ring, tolCents, octaveFold]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={en.pitchLineLabel}
      style={{ display: "block", width: "100%", maxWidth: 720, height: 240 }}
    />
  );
}
