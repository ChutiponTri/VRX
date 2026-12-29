// How well the player keeps up in Pro mode. Games that set the pace report hits
// and misses here; self-paced games (Walking, FitQuest) report nothing.

const MIN_EVENTS = 3; // too few to judge below this
const DECAY = 0.75;   // per 5 s tick, so roughly the last 20 s count

let hits = 0;
let misses = 0;

export const performanceStore = {
  hit(weight = 1) { hits += weight; },
  miss(weight = 1) { misses += weight; },
  reset() { hits = 0; misses = 0; },

  /** Share of recent targets handled (0-1), or null when there is too little to judge. Call once per tick. */
  takeSuccessRate(): number | null {
    const total = hits + misses;
    const rate = total >= MIN_EVENTS ? hits / total : null;
    hits *= DECAY;
    misses *= DECAY;
    return rate;
  },
};
