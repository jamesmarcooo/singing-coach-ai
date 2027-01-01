/**
 * Adaptive 2-down/1-up staircase for the higher/lower listening check (spec §3.2 E1). Pure.
 *
 * Two correct answers in a row shrink the difference (× down); the count starts again after a step
 * down or a wrong answer. A wrong answer widens it (× up). A reversal is a change of direction and
 * records the difference before that change. A step that the floor or ceiling cancels out leaves
 * the difference unchanged, so it has no direction and cannot make a reversal.
 */

export type StaircaseTrial = { baseMidi: number; deltaCents: number; higherFirst: boolean };

export interface Staircase {
  /** The trial to play; the same one until it is answered. Throws once done. */
  next(): StaircaseTrial;
  /** Answers the trial from next(). Throws if there is none. */
  answer(saidFirstHigher: boolean): void;
  readonly done: boolean;
  /** Answered trials. */
  readonly trials: number;
  readonly reversals: readonly number[];
  /**
   * How far along the run is, in [0, 1]: trials / maxTrials or reversals / reversalsToStop,
   * whichever is further. Never goes back; 1 exactly when done.
   */
  readonly progress: number;
  /** Geometric mean of the last reversals; the current difference if there are none. */
  thresholdCents(): number;
}

export type StaircaseOptions = {
  rootMidi: number;
  rng: () => number;
  startCents?: number;
  minCents?: number;
  maxCents?: number;
  down?: number;
  up?: number;
  reversalsToStop?: number;
  maxTrials?: number;
  thresholdReversals?: number;
};

/** The base note is the root moved by a whole number of semitones in [−3, 3]. */
const BASE_SPREAD = 3;

export function createStaircase(opts: StaircaseOptions): Staircase {
  const { rootMidi, rng, startCents = 200, minCents = 10, maxCents = 400 } = opts;
  const { down = 0.7, up = 1.4, reversalsToStop = 8, maxTrials = 30 } = opts;
  const { thresholdReversals = 6 } = opts;

  let delta = startCents;
  let correctRun = 0;
  let direction: "down" | "up" | null = null;
  let trials = 0;
  let pending: StaircaseTrial | null = null;
  const reversals: number[] = [];
  const done = () => reversals.length >= reversalsToStop || trials >= maxTrials;

  function step(to: number, towards: "down" | "up"): void {
    if (to === delta) return;
    if (direction !== null && direction !== towards) reversals.push(delta);
    direction = towards;
    delta = to;
  }

  return {
    next() {
      if (done()) throw new Error("Staircase: done");
      pending ??= {
        baseMidi: rootMidi + Math.floor(rng() * (2 * BASE_SPREAD + 1)) - BASE_SPREAD,
        deltaCents: delta,
        higherFirst: rng() < 0.5,
      };
      return { ...pending };
    },
    answer(saidFirstHigher) {
      if (pending === null) throw new Error("Staircase: no trial to answer");
      const correct = saidFirstHigher === pending.higherFirst;
      pending = null;
      trials++;
      if (!correct) {
        correctRun = 0;
        step(Math.min(maxCents, delta * up), "up");
      } else if (++correctRun === 2) {
        correctRun = 0;
        step(Math.max(minCents, delta * down), "down");
      }
    },
    get done() {
      return done();
    },
    get trials() {
      return trials;
    },
    get reversals() {
      return reversals;
    },
    get progress() {
      return Math.min(1, Math.max(trials / maxTrials, reversals.length / reversalsToStop));
    },
    thresholdCents() {
      const last = reversals.slice(-thresholdReversals);
      if (last.length === 0) return delta;
      return Math.exp(last.reduce((sum, d) => sum + Math.log(d), 0) / last.length);
    },
  };
}
