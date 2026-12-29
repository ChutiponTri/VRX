// FitQuest rules shared by normal mode and Pro mode, so both play the same.
import { poseState } from "@/components/poseStore";

type Point = { x: number; y: number };
type Pose = Pick<
  typeof poseState,
  | "leftHip" | "rightHip" | "leftKnee" | "rightKnee" | "leftAnkle" | "rightAnkle"
  | "leftWrist" | "rightWrist" | "leftShoulder" | "rightShoulder"
>;

export type Exercise = {
  id: "marching" | "squat" | "squat-punch" | "squat-kick";
  name: string;
  reps: number;
  color: string;
};

export function getExercises(diff: string): Exercise[] {
  const mult = diff.includes("Easy") ? 0.5 : diff.includes("Medium") ? 1.0 : 1.5;
  return [
    { id: "marching", name: "High Knees", reps: Math.ceil(20 * mult), color: "#00e5ff" },
    { id: "squat", name: "Squats", reps: Math.ceil(15 * mult), color: "#aaff00" },
    { id: "squat-punch", name: "Squat + Punch", reps: Math.ceil(10 * mult), color: "#ff6b35" },
    { id: "squat-kick", name: "Squat + Kick", reps: Math.ceil(10 * mult), color: "#a78bfa" },
  ];
}

// ─── Pro mode progress ───────────────────────────────────────────────────────

/**
 * Where the player is in the 4-exercise circuit. The game unmounts between
 * 3-minute rounds, so this lives outside it and the next round carries on.
 */
export const circuitProgress = { exIndex: 0, reps: 0, set: 1 };

export function resetCircuit() {
  circuitProgress.exIndex = 0;
  circuitProgress.reps = 0;
  circuitProgress.set = 1;
}

/** Counts one rep. Returns true when it completed the exercise and moved on. */
export function countCircuitRep(exercises: Exercise[]): boolean {
  circuitProgress.reps += 1;
  if (circuitProgress.reps < exercises[circuitProgress.exIndex].reps) return false;
  circuitProgress.reps = 0;
  circuitProgress.exIndex += 1;
  if (circuitProgress.exIndex === exercises.length) {
    circuitProgress.exIndex = 0;
    circuitProgress.set += 1;
  }
  return true;
}

// ─── Rep detection ───────────────────────────────────────────────────────────

export type RepState = {
  formPhase: "idle" | "up" | "down";
  kickReady: boolean; // gate: must confirm standing before counting a kick
};

export const newRepState = (): RepState => ({ formPhase: "idle", kickReady: false });

/** Angle at b, in degrees. Untracked joints (-100) count as a straight limb. */
function getAngle(a: Point, b: Point, c: Point) {
  if (a.x === -100 || b.x === -100 || c.x === -100) return 180;
  const radians = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x);
  const angle = Math.abs((radians * 180) / Math.PI);
  return angle > 180 ? 360 - angle : angle;
}

/** Advances `state` by one frame. */
export function detectRep(
  exercise: Exercise["id"],
  pose: Pose,
  state: RepState,
): { repCompleted: boolean; feedback: string } {
  let repCompleted = false;
  let feedback = "";

  const lAngle = getAngle(pose.leftHip, pose.leftKnee, pose.leftAnkle);
  const rAngle = getAngle(pose.rightHip, pose.rightKnee, pose.rightAnkle);

  if (exercise === "marching") {
    // Lift a knee to < 120°, then return both legs to > 155° to count
    const isLifted = lAngle < 120 || rAngle < 120;
    const isDown = lAngle > 155 && rAngle > 155;

    if (state.formPhase === "idle" && isLifted) {
      state.formPhase = "up";
      feedback = "Good lift!";
    } else if (state.formPhase === "up" && isDown) {
      state.formPhase = "idle";
      repCompleted = true;
    } else if (state.formPhase === "idle") {
      feedback = "Lift knees higher!";
    }
    return { repCompleted, feedback };
  }

  const kneeAngle = Math.min(lAngle, rAngle);
  const isDown = kneeAngle < 110;
  const isUp = kneeAngle > 160;

  if (exercise === "squat-kick") {
    // idle → down → up → confirmed standing → kick → idle
    // A kick is a knee above its hip (y grows downward). More reliable than the
    // knee angle, since a straight standing leg also measures ~170°.
    const kneeAboveHip =
      pose.leftKnee.y < pose.leftHip.y || pose.rightKnee.y < pose.rightHip.y;

    if (state.formPhase === "idle") {
      if (isDown) {
        state.formPhase = "down";
        feedback = "Going down...";
      } else {
        feedback = "Squat down!";
      }
    } else if (state.formPhase === "down") {
      if (isUp) {
        state.formPhase = "up";
        state.kickReady = false;
        feedback = "Stand tall!";
      }
    } else if (!state.kickReady) {
      state.kickReady = !kneeAboveHip;
      feedback = state.kickReady ? "Now kick!" : "Stand tall first!";
    } else if (kneeAboveHip) {
      state.formPhase = "idle";
      state.kickReady = false;
      repCompleted = true;
    } else {
      feedback = "Kick forward!";
    }
    return { repCompleted, feedback };
  }

  // Squat, and squat-punch (which also needs a wrist above its shoulder)
  const isPunching =
    exercise !== "squat-punch" ||
    pose.leftWrist.y < pose.leftShoulder.y ||
    pose.rightWrist.y < pose.rightShoulder.y;

  if (state.formPhase === "idle" && isDown) {
    state.formPhase = "down";
  } else if (state.formPhase === "down") {
    feedback = isPunching ? "Now stand up!" : "Punch at the bottom!";
    if (isUp && isPunching) {
      state.formPhase = "idle";
      repCompleted = true;
    }
  } else {
    feedback = kneeAngle > 110 && kneeAngle < 160 ? "Deeper!" : "Ready";
  }
  return { repCompleted, feedback };
}
