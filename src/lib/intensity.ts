// Pro mode: how the game's intensity multiplier follows the player's heart rate.
// Pure functions, called once every ADAPT_INTERVAL_MS while a game is running.

export const ADAPT_INTERVAL_MS = 5000;

const STEP = 0.15;
const MIN = 0.5;
const NORMAL_MAX = 2.5;
// Challenge: for players the normal range can't push into their zone
const CHALLENGE_AFTER_TICKS = 18; // 90 s below the zone without a break
const CHALLENGE_MAX = { General: 3.5, Patient: 3.0 };
// Low heart rate can also mean the player can't keep up: speeding up then makes it worse
const KEEPING_UP = 0.7;  // handles at least this share of targets: may speed up
const STRUGGLING = 0.5;  // handles less than this: slow back down towards 1.0x
/** This far above the zone counts as danger: ease off twice as fast. */
export const DANGER_RATIO = 1.15;

export type Intensity = { multiplier: number; belowZoneTicks: number };

export const isChallenge = (multiplier: number) => multiplier > NORMAL_MAX;

export function nextIntensity(
  current: Intensity,
  hr: number,
  zone: { min: number; max: number },
  profile: "General" | "Patient",
  /** Share of recent targets handled (0-1); null if the game is self-paced */
  successRate: number | null = null,
): Intensity {
  let { multiplier } = current;

  // No reading: hold, and don't count it as time spent below the zone
  if (hr <= 0) return { multiplier, belowZoneTicks: 0 };

  if (hr > zone.max) {
    multiplier -= hr > zone.max * DANGER_RATIO ? STEP * 2 : STEP;
    return { multiplier: round(Math.max(MIN, multiplier)), belowZoneTicks: 0 };
  }
  if (successRate !== null && successRate < STRUGGLING) {
    if (multiplier > 1) multiplier = Math.max(1, multiplier - STEP);
    return { multiplier: round(multiplier), belowZoneTicks: 0 };
  }
  const canSpeedUp = successRate === null || successRate >= KEEPING_UP;
  if (hr >= zone.min || !canSpeedUp) return { multiplier, belowZoneTicks: 0 };

  const belowZoneTicks = current.belowZoneTicks + 1;
  const max = belowZoneTicks > CHALLENGE_AFTER_TICKS ? CHALLENGE_MAX[profile] : NORMAL_MAX;
  // Never lower it here: after a challenge it may already be above the normal max
  if (multiplier < max) multiplier = Math.min(max, multiplier + STEP);
  return { multiplier: round(multiplier), belowZoneTicks };
}

/** Keeps repeated 0.15 steps from drifting. */
const round = (value: number) => Math.round(value * 100) / 100;
