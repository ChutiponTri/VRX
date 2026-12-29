"use client";

import React, { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { poseState } from "../poseStore";
import { scoreStore } from "@/components/scoreStore";
import { detectRep, getExercises, newRepState } from "@/lib/fitQuest";

interface GameProps {
  onGameOver: (score: number) => void;
}

export default function FitQuest({ onGameOver }: GameProps) {
  const searchParams = useSearchParams();
  const diff = searchParams.get("diff") || "Easy";
  
  const EXERCISES = getExercises(diff);

  // Game Phase State
  const [phase, setPhase] = useState<"COUNTDOWN" | "ACTIVE" | "REST" | "DONE">("COUNTDOWN");
  const [exIndex, setExIndex] = useState(0);
  const [countdown, setCountdown] = useState(3);
  const [restTime, setRestTime] = useState(5);

  // HUD Refs (For 60FPS DOM Updates)
  const repsRef = useRef<HTMLSpanElement>(null);
  const scoreRef = useRef<HTMLSpanElement>(null); // NEW: Score Ref
  const progressRef = useRef<HTMLDivElement>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);

  // Game Logic Ref Store
  const logic = useRef({
    currentReps: 0,
    score: 0,
    rep: newRepState(),
  });

  // Phase Timers
  useEffect(() => {
    if (phase === "COUNTDOWN") {
      if (countdown > 0) {
        const t = setTimeout(() => setCountdown(c => c - 1), 1000);
        return () => clearTimeout(t);
      } else {
        setPhase("ACTIVE");
      }
    } else if (phase === "REST") {
      if (restTime > 0) {
        const t = setTimeout(() => setRestTime(c => c - 1), 1000);
        return () => clearTimeout(t);
      } else {
        setExIndex(prev => prev + 1);
        setPhase("COUNTDOWN");
        setCountdown(3);
        logic.current.currentReps = 0;
        logic.current.rep = newRepState();
      }
    } else if (phase === "DONE") {
      setTimeout(() => onGameOver(logic.current.score), 2000);
    }
  }, [phase, countdown, restTime, onGameOver]);

  // Main Tracking Loop
  useEffect(() => {
    let rafId: number;

    const loop = () => {
      // Exercise Detection Logic
      if (phase === "ACTIVE") {
        const ex = EXERCISES[exIndex];
        const { repCompleted, feedback } = detectRep(ex.id, poseState, logic.current.rep);

        // Apply Rep Completion
        if (repCompleted) {
          logic.current.currentReps += 1;
          logic.current.score += 10; // ปรับจาก +100 เป็น +10 สำหรับหลักสิบค่ะ
          scoreStore.current = logic.current.score;
          
          // Update DOM
          if (repsRef.current) repsRef.current.innerText = logic.current.currentReps.toString();
          if (scoreRef.current) scoreRef.current.innerText = logic.current.score.toString(); // NEW: Update score
          if (progressRef.current) progressRef.current.style.width = `${(logic.current.currentReps / ex.reps) * 100}%`;
          
          if (logic.current.currentReps >= ex.reps) {
            if (exIndex === EXERCISES.length - 1) setPhase("DONE");
            else { setPhase("REST"); setRestTime(5); }
          }
        }
        if (feedbackRef.current && feedback) feedbackRef.current.innerText = feedback;
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [phase, exIndex]);

  const currentEx = EXERCISES[exIndex];

  return (
    <div className="absolute inset-0 z-20 pointer-events-none flex p-8 max-xl:p-4 compact:px-2 compact:pt-(--hud-top) justify-between">
      
      {/* Left HUD: Current Mission */}
      {phase === "ACTIVE" && currentEx && (
        <div data-hud="game" className="w-80 max-xl:w-64 compact:w-56 bg-slate-900/80 border border-cyan-500/30 rounded-2xl p-6 max-xl:p-4 compact:p-3 backdrop-blur-md self-start flex flex-col gap-4 compact:gap-1.5">
            <div className="text-xs text-cyan-400 font-bold tracking-widest uppercase mb-2 compact:mb-0 compact:text-[10px]">CURRENT MISSION</div>
            <h2 className="text-3xl max-xl:text-2xl compact:text-lg compact:leading-tight font-black text-white">{currentEx.name}</h2>
            
            <div className="flex items-end justify-between w-full">
              <div className="flex items-baseline gap-2">
                <span ref={repsRef} className="text-6xl compact:text-4xl font-mono font-bold" style={{ color: currentEx.color }}>0</span>
                <span className="text-2xl compact:text-base text-slate-400 font-mono">/ {currentEx.reps}</span>
              </div>
              
              {/* NEW: Score Display */}
              <div className="flex flex-col items-end">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mb-1">Score</span>
                <span ref={scoreRef} className="text-3xl compact:text-xl font-mono font-bold text-yellow-400">{logic.current.score}</span>
              </div>
            </div>

            <div className="h-4 compact:h-2 bg-slate-800 rounded-full overflow-hidden w-full mt-2">
              <div ref={progressRef} className="h-full transition-all duration-300" style={{ width: "0%", background: currentEx.color }} />
            </div>
            
            <div ref={feedbackRef} className="mt-4 compact:mt-0 py-2 px-4 compact:py-1 compact:text-xs bg-slate-800/80 rounded-lg text-sm font-bold text-center text-white border border-slate-700" />
        </div>
      )}

      {/* Center Overlays */}
      {phase === "COUNTDOWN" && (
        <div data-rest-overlay className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 z-30 compact:pt-10 text-center">
          <div className="text-cyan-400 font-bold tracking-[0.3em] uppercase mb-4">Get Ready</div>
          <div className="text-[150px] compact:text-[110px] font-black font-mono leading-none text-white">{countdown > 0 ? countdown : "GO!"}</div>
          <div className="text-2xl text-slate-300 mt-4">{EXERCISES[exIndex]?.name}</div>
        </div>
      )}

      {phase === "REST" && (
        <div data-rest-overlay className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 z-30 compact:pt-10 text-center">
          <div className="text-5xl compact:text-3xl mb-4 compact:mb-1">💧</div>
          <div className="text-green-400 font-bold text-3xl compact:text-2xl uppercase mb-4 compact:mb-1">Rest</div>
          <div className="text-[120px] compact:text-[90px] font-black font-mono leading-none text-white">{restTime}s</div>
          <div className="text-xl text-slate-300 mt-4">Next up: <span className="font-bold text-cyan-400">{EXERCISES[exIndex + 1]?.name}</span></div>
        </div>
      )}

    </div>
  );
}