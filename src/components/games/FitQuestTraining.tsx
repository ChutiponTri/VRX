"use client";

import React, { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { poseState } from "@/components/poseStore";
import { hrStore } from "@/components/hrStore";
import {
  circuitProgress, countCircuitRep, detectRep, getExercises, newRepState,
} from "@/lib/fitQuest";

interface GameProps {
  onGameOver: (score: number) => void;
}

const COUNTDOWN_SECONDS = 3;
const REST_SECONDS = 5;

/**
 * Pro mode: the same 4-exercise circuit as normal mode, repeated until the
 * session time (15 or 30 min) runs out. TrainingArena owns the clock.
 */
export default function FitQuestTraining({ onGameOver }: GameProps) {
  const diff = useSearchParams().get("diff") || "Medium";
  const exercises = getExercises(diff);

  const [phase, setPhase] = useState<"COUNTDOWN" | "ACTIVE" | "REST">("COUNTDOWN");
  const [secondsLeft, setSecondsLeft] = useState(COUNTDOWN_SECONDS);
  // On-screen copy of circuitProgress, which carries over between rounds
  const [progress, setProgress] = useState(() => ({ ...circuitProgress }));
  const [score, setScore] = useState(0);

  const scoreRef = useRef(0);
  const feedbackRef = useRef<HTMLDivElement>(null);

  // TrainingArena unmounts this at the end of each round: hand over the score
  useEffect(() => {
    return () => onGameOver(scoreRef.current);
  }, [onGameOver]);

  // COUNTDOWN and REST timers
  useEffect(() => {
    if (phase === "ACTIVE") return;
    const t = setTimeout(() => {
      if (secondsLeft > 1) {
        setSecondsLeft(secondsLeft - 1);
      } else if (phase === "REST") {
        setPhase("COUNTDOWN");
        setSecondsLeft(COUNTDOWN_SECONDS);
      } else {
        setPhase("ACTIVE");
      }
    }, 1000);
    return () => clearTimeout(t);
  }, [phase, secondsLeft]);

  // Tracking loop
  useEffect(() => {
    if (phase !== "ACTIVE") return;
    const circuit = getExercises(diff);
    const repState = newRepState();
    let rafId: number;

    const loop = () => {
      const { repCompleted, feedback } = detectRep(
        circuit[circuitProgress.exIndex].id, poseState, repState,
      );
      if (feedbackRef.current && feedback) feedbackRef.current.innerText = feedback;

      if (repCompleted) {
        // 10 points per rep, scaled by the heart-rate intensity
        scoreRef.current += Math.round(10 * hrStore.intensityMultiplier);
        setScore(scoreRef.current);
        const exerciseDone = countCircuitRep(circuit);
        setProgress({ ...circuitProgress });
        if (exerciseDone) {
          setPhase("REST");
          setSecondsLeft(REST_SECONDS);
          return;
        }
      }
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [phase, diff]);

  const currentEx = exercises[progress.exIndex];

  return (
    <div className="absolute inset-0 z-20 pointer-events-none flex p-8 max-xl:p-4 compact:px-2 compact:pt-(--hud-top) justify-between">

      {/* Left HUD: Current Mission */}
      {phase === "ACTIVE" && (
        <div data-hud="game" className="w-80 max-xl:w-64 compact:w-56 bg-slate-900/80 border border-cyan-500/30 rounded-2xl p-6 max-xl:p-4 compact:p-3 backdrop-blur-md self-start flex flex-col gap-4 compact:gap-1.5">
          <div className="flex justify-between text-xs text-cyan-400 font-bold tracking-widest uppercase">
            <span>Exercise {progress.exIndex + 1}/{exercises.length}</span>
            <span>Set {progress.set}</span>
          </div>
          <h2 className="text-3xl max-xl:text-2xl compact:text-lg compact:leading-tight font-black text-white">{currentEx.name}</h2>

          <div className="flex items-end justify-between w-full">
            <div className="flex items-baseline gap-2">
              <span className="text-6xl compact:text-4xl font-mono font-bold" style={{ color: currentEx.color }}>{progress.reps}</span>
              <span className="text-2xl compact:text-base text-slate-400 font-mono">/ {currentEx.reps}</span>
            </div>
            <div className="flex flex-col items-end">
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mb-1">Score</span>
              <span className="text-3xl compact:text-xl font-mono font-bold text-yellow-400">{score}</span>
            </div>
          </div>

          <div className="h-4 compact:h-2 bg-slate-800 rounded-full overflow-hidden w-full">
            <div
              className="h-full transition-all duration-300"
              style={{ width: `${(progress.reps / currentEx.reps) * 100}%`, background: currentEx.color }}
            />
          </div>

          <div ref={feedbackRef} className="py-2 px-4 compact:py-1 compact:text-xs bg-slate-800/80 rounded-lg text-sm font-bold text-center text-white border border-slate-700" />
        </div>
      )}

      {phase === "COUNTDOWN" && (
        <div data-rest-overlay className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 z-30 compact:pt-10 text-center">
          <div className="text-cyan-400 font-bold tracking-[0.3em] uppercase mb-4">Get Ready</div>
          <div className="text-[150px] compact:text-[110px] font-black font-mono leading-none text-white">{secondsLeft}</div>
          <div className="text-2xl text-slate-300 mt-4">{currentEx.name}</div>
        </div>
      )}

      {/* By now progress already points at the next exercise */}
      {phase === "REST" && (
        <div data-rest-overlay className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 z-30 compact:pt-10 text-center">
          <div className="text-5xl compact:text-3xl mb-4 compact:mb-1">💧</div>
          <div className="text-green-400 font-bold text-3xl compact:text-2xl uppercase mb-4 compact:mb-1">Rest</div>
          <div className="text-[120px] compact:text-[90px] font-black font-mono leading-none text-white">{secondsLeft}s</div>
          <div className="text-xl text-slate-300 mt-4">Next up: <span className="font-bold text-cyan-400">{currentEx.name}</span></div>
        </div>
      )}
    </div>
  );
}
