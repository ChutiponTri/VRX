"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { useQuery, useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { Id } from "../../../convex/_generated/dataModel";

import { hrStore } from "@/components/hrStore";
import { performanceStore } from "@/components/performanceStore";
import { resetCircuit } from "@/lib/fitQuest";
import { ADAPT_INTERVAL_MS, DANGER_RATIO, isChallenge, nextIntensity } from "@/lib/intensity";
import TouchlessCursor from "@/components/TouchlessCursor";
import DwellButton from "@/components/DwellButton";

import MediaPipeEngine from "@/components/engines/MediaPipeEngine";

import RealtimeHRGraph from "@/components/RealtimeHRGraph";
import GiveUpManager from "@/components/GiveUpManager";
import HeartRateWarning from "@/components/HeartRateWarning";

// Loaded on demand: each session only needs one game and its engine
const SquatSurferPoseEngine = dynamic(() => import("@/components/engines/SquatSurferPoseEngine"), { ssr: false });
const MuayThaiPoseEngine = dynamic(() => import("@/components/engines/MuayThaiPoseEngine"), { ssr: false });
const RichOrMessPoseEngine = dynamic(() => import("@/components/engines/RichOrMessPoseEngine"), { ssr: false });
const FitQuestPoseEngine = dynamic(() => import("@/components/engines/FitQuestPoseEngine"), { ssr: false });
const RPGFitQuestPoseEngine = dynamic(() => import("@/components/engines/RPGFitQuestPoseEngine"), { ssr: false });
const SquatSurferTraining = dynamic(() => import("@/components/games/SquatSurferTraining"), { ssr: false });
const RPGFitQuestTraining = dynamic(() => import("@/components/games/RPGFitQuestTraining"), { ssr: false });
const RichOrMessTraining = dynamic(() => import("@/components/games/RichOrMessTraining"), { ssr: false });
const MuayThaiArenaTraining = dynamic(() => import("@/components/games/MuayThaiArenaTraining"), { ssr: false });
const FitQuestTraining = dynamic(() => import("@/components/games/FitQuestTraining"), { ssr: false });

// Added "CALIBRATING" to the phases
type RoundPhase = "AWAITING_CONNECTION" | "CALIBRATING" | "PLAYING" | "REST" | "RESULTS";

export default function TrainingArena({ searchParams }: {
  searchParams: {
    userId?: string;
    game?: string;
    diff?: string;
    rounds?: string;
    duration?: string;
  }
}) {
  const router = useRouter();

  const userId = searchParams.userId as Id<"users">;
  const gameName = searchParams.game || "Block Jump Game";
  const diff = searchParams.diff || "Medium";
  const targetRounds = searchParams.rounds ? parseInt(searchParams.rounds) : 5;
  const roundDuration = searchParams.duration ? parseInt(searchParams.duration) : 180; // 3 min per round default

  const activeUser = useQuery(api.users.getPlayer, userId ? { userId } : "skip");
  const saveTraining = useMutation(api.users.saveTrainingSession);
  const hrTimelineRef = useRef<number[]>([]);
  const hasSavedRef = useRef(false);

  const [phase, setPhase] = useState<RoundPhase>("AWAITING_CONNECTION");
  const [connectionError, setConnectionError] = useState<string | null>(null);

  // --- NEW RHR CALIBRATION STATE ---
  const [rhr, setRhr] = useState<number>(0);
  const [rhrSamples, setRhrSamples] = useState<number[]>([]);

  const [round, setRound] = useState(1);
  const [timeLeft, setTimeLeft] = useState(roundDuration);
  const totalScoreRef = useRef(0);
  const gaveUpRef = useRef(false);

  const [targetMin, setTargetMin] = useState(0);
  const [targetMax, setTargetMax] = useState(0);

  // Force React to re-render the HUD with the Bluetooth HR
  const [displayHR, setDisplayHR] = useState(0);

  const [hrTimelineLive, setHrTimelineLive] = useState<number[]>([]);

  const bgVideoRef = useRef<HTMLVideoElement>(null);
  const poseCanvasRef = useRef<HTMLCanvasElement>(null);
  const isFullScreenCamera = [
    "Muay Thai Game", "Muay Thai Arena",
    "Squat Game", "Rich Or Mess",
    "FitQuest"
  ].includes(gameName);

  const [isEngineReady, setIsEngineReady] = useState(false);
  // รีเซ็ตสถานะ Engine เมื่อเริ่มเล่นใหม่
  useEffect(() => {
    if (phase === "PLAYING") {
      setIsEngineReady(false);
    }
  }, [phase]);

  // Stable reference: the pose engine restarts whenever this changes
  const handleEngineReady = React.useCallback(() => {
    setIsEngineReady(true);
  }, []);


  // Start FitQuest from its first exercise; clean up Bluetooth on unmount
  useEffect(() => {
    resetCircuit();
    performanceStore.reset();
    return () => {
      hrStore.disconnect();
    };
  }, []);

  // 1. Calculate Target HR Zone (Waits until RHR is calibrated)
  useEffect(() => {
    if (!activeUser?.user || rhr === 0) return;

    // Fixed destructuring to match what calculateTHRZone actually returns
    const { targetMin, targetMax } = calculateTHRZone(activeUser.user.age, rhr, activeUser.user.profile, diff)
    setTargetMax(targetMax);
    setTargetMin(targetMin);
  }, [activeUser, diff, rhr]);

  // 2. Real-time HR Display Sync
  useEffect(() => {
    const interval = setInterval(() => {
      const current = hrStore.currentHR;
      setDisplayHR(current);

      // อัปเดตข้อมูลกราฟเฉพาะตอนที่กำลังเล่น หรือกำลังพัก
      if ((phase === "PLAYING" || phase === "REST") && current > 0) {

        // ใช้ functional update (prev) เพื่อให้ได้ค่า array ล่าสุดเสมอ
        setHrTimelineLive(prev => {
          const newData = [...prev, current];

          // 💡 ถ้าอยาก console.log เพื่อเช็คข้อมูล ให้ log ตรงนี้ครับถึงจะเห็นของจริง
          // console.log("🔥 HR Graph Data:", newData); 

          return newData;
        });
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [phase]);

  // --- NEW: CALIBRATION ENGINE ---
  useEffect(() => {
    if (phase !== "CALIBRATING") return;

    // Sample the HR once a second
    const interval = setInterval(() => {
      const currentHR = hrStore.currentHR;

      // Only collect valid, non-zero HR readings
      if (currentHR > 0) {
        setRhrSamples(prev => {
          const newSamples = [...prev, currentHR];

          // Once we have 5 samples, average them and start the game
          if (newSamples.length >= 5) {
            const sum = newSamples.reduce((a, b) => a + b, 0);
            const avgRhr = Math.round(sum / newSamples.length);

            setRhr(avgRhr);
            setPhase("PLAYING");
            clearInterval(interval);
          }
          return newSamples;
        });
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [phase]);

  // 1. Wrap handleGameOver in useCallback so its reference never changes
  const handleGameOver = React.useCallback((roundScore: number) => {
    totalScoreRef.current += roundScore;
  }, []);

  const handleGiveUp = React.useCallback(() => {
    gaveUpRef.current = true;
    setPhase("RESULTS");
  }, []);

  // Save once, on the results screen. The game reports its round score while
  // unmounting, so saving any earlier would lose the final round.
  useEffect(() => {
    if (phase !== "RESULTS" || hasSavedRef.current) return;
    hasSavedRef.current = true;
    if (gaveUpRef.current && totalScoreRef.current === 0) return; // nothing worth recording
    saveTraining({
      userId,
      gameName,
      difficulty: diff,
      totalScore: totalScoreRef.current,
      roundsCompleted: gaveUpRef.current ? Math.max(1, round - 1) : targetRounds,
      hrTargetMin: targetMin,
      hrTargetMax: targetMax,
      hrTimeline: hrTimelineRef.current,
    }).catch(err => console.error("Failed to save training session:", err));
  }, [phase, userId, gameName, diff, round, targetRounds, targetMin, targetMax, saveTraining]);

  // 2. Shield the Game component from UI state changes (Timer/HR)
  const renderedGame = React.useMemo(() => {
    switch (gameName) {
      case "Block Jump Game":
      case "Squat Surfer": return <SquatSurferTraining onGameOver={handleGameOver} />;
      case "Muay Thai Game":
      case "Muay Thai Arena": return <MuayThaiArenaTraining onGameOver={handleGameOver} />;
      case "Squat Game":
      case "Rich Or Mess": return <RichOrMessTraining onGameOver={handleGameOver} />;
      case "FitQuest": return <FitQuestTraining onGameOver={handleGameOver} />;
      case "Walking Game":
      case "RPG Fit Quest": return <RPGFitQuestTraining onGameOver={handleGameOver} />;
      default: return null;
    }
  }, [gameName, handleGameOver]);

  // 3. Shield the Engine component from UI state changes
  const renderedEngine = React.useMemo(() => {
    switch (gameName) {
      case "Block Jump Game":
      case "Squat Surfer": return <SquatSurferPoseEngine videoRef={bgVideoRef} canvasRef={poseCanvasRef} onReady={handleEngineReady} />;
      case "Muay Thai Game":
      case "Muay Thai Arena": return <MuayThaiPoseEngine videoRef={bgVideoRef} canvasRef={poseCanvasRef} onReady={handleEngineReady} />;
      case "Squat Game":
      case "Rich Or Mess": return <RichOrMessPoseEngine videoRef={bgVideoRef} canvasRef={poseCanvasRef} onReady={handleEngineReady} />;
      case "FitQuest": return <FitQuestPoseEngine videoRef={bgVideoRef} canvasRef={poseCanvasRef} onReady={handleEngineReady} />;
      case "Walking Game":
      case "RPG Fit Quest": return <RPGFitQuestPoseEngine videoRef={bgVideoRef} canvasRef={poseCanvasRef} onReady={handleEngineReady} />;
      default: return null;
    }
  }, [gameName, handleEngineReady]);

  const handlePhysicalConnect = async () => {
    setConnectionError(null);
    try {
      const success = await hrStore.connectPolar();
      if (success) {
        setPhase("CALIBRATING"); // Transition to calibration first
      } else {
        setConnectionError("Failed to connect. Ensure device is ON.");
      }
    } catch (err: any) {
      setConnectionError("Connection cancelled or failed.");
    }
  };

  // Test mode bypass (No physical hardware needed)
  const skipConnection = () => {
    hrStore.currentHR = 75; // Mock data for testing
    setPhase("CALIBRATING"); // Go through calibration to test the UI flow
  };

  function calculateTHRZone(age: number, rhr: number, profile: "General" | "Patient", difficulty: string) {
    const hrMax = 208 - (0.7 * age);
    let targetMin = 0;
    let targetMax = 0;

    if (profile === "General") {
      if (difficulty.includes("Easy")) {
        targetMin = 0.57 * hrMax;
        targetMax = 0.63 * hrMax;
      } else if (difficulty.includes("Medium")) {
        targetMin = 0.64 * hrMax;
        targetMax = 0.76 * hrMax;
      } else { // Hard (Vigorous)
        targetMin = 0.77 * hrMax;
        targetMax = 0.95 * hrMax;
      }
    } else {
      const hrr = hrMax - rhr;
      if (difficulty.includes("Easy")) {
        targetMin = (0.30 * hrr) + rhr;
        targetMax = (0.39 * hrr) + rhr;
      } else if (difficulty.includes("Medium")) {
        targetMin = (0.40 * hrr) + rhr;
        targetMax = (0.59 * hrr) + rhr;
      } else { // Hard (Vigorous)
        targetMin = (0.60 * hrr) + rhr;
        targetMax = (0.89 * hrr) + rhr;
      }
    }

    return { targetMin, targetMax };
  }

  function getHRZoneStyle(hr: number, min: number, max: number) {
    if (hr === 0) {
      return { color: "text-slate-500", bg: "bg-slate-800/50", border: "border-slate-700", label: "--" };
    }

    const dangerHigh = max * DANGER_RATIO; // ~15% over target = danger territory

    if (hr < min * 0.85) {
      // Well below target — too easy, needs to push harder
      return { color: "text-blue-400", bg: "bg-blue-950/40", border: "border-blue-500", label: "LOW" };
    }
    if (hr < min) {
      return { color: "text-cyan-400", bg: "bg-cyan-950/40", border: "border-cyan-500", label: "WARMING UP" };
    }
    if (hr <= max) {
      return { color: "text-emerald-400", bg: "bg-emerald-950/40", border: "border-emerald-500", label: "IN ZONE" };
    }
    if (hr <= dangerHigh) {
      return { color: "text-amber-400", bg: "bg-amber-950/40", border: "border-amber-500", label: "HIGH" };
    }
    return { color: "text-red-500", bg: "bg-red-950/50", border: "border-red-600", label: "DANGER" };
  }

  // DYNAMIC HR OPTIMIZATION ENGINE (the only place that changes the intensity)
  const profile = activeUser?.user?.profile;
  useEffect(() => {
    if (phase !== "PLAYING" || targetMin === 0 || !profile) return;

    const optimizeInterval = setInterval(() => {
      const hr = hrStore.currentHR;

      // Save to our local timeline array (1 data point every 5 seconds)
      hrTimelineRef.current.push(hr);

      // The player can't be working yet while the camera is still loading
      if (!isEngineReady) return;
      const next = nextIntensity(
        { multiplier: hrStore.intensityMultiplier, belowZoneTicks: hrStore.belowZoneTicks },
        hr, { min: targetMin, max: targetMax }, profile, performanceStore.takeSuccessRate(),
      );
      hrStore.intensityMultiplier = next.multiplier;
      hrStore.belowZoneTicks = next.belowZoneTicks;
    }, ADAPT_INTERVAL_MS);

    return () => clearInterval(optimizeInterval);
  }, [phase, targetMin, targetMax, profile, isEngineReady]);


  // -------------------------------------------------------------
  // 3. ตัวนับเวลาถอยหลัง (ให้เหลือแค่อันนี้อันเดียวที่ลดเวลา)
  // -------------------------------------------------------------
  useEffect(() => {
    if (phase !== "PLAYING" && phase !== "REST") return;

    const timerId = setInterval(() => {
      setTimeLeft(prev => prev - 1);
    }, 1000);

    return () => clearInterval(timerId);
  }, [phase]);

  // -------------------------------------------------------------
  // 4. ตัวจัดการเปลี่ยน Phase และเซฟข้อมูล (เมื่อเวลา timeLeft เป็น 0)
  // -------------------------------------------------------------
  useEffect(() => {
    if (phase !== "PLAYING" && phase !== "REST") return;
    if (timeLeft > 0) return; // ถ้าเวลายังไม่หมด ไม่ต้องทำอะไร

    if (phase === "PLAYING") {
      if (round >= targetRounds) {
        setPhase("RESULTS");
      } else {
        setPhase("REST");
        setTimeLeft(5);
      }
    } else if (phase === "REST") {
      setPhase("PLAYING");
      setRound(r => r + 1);
      setTimeLeft(roundDuration);
    }
  }, [timeLeft, phase, round, targetRounds, roundDuration]);

  const zone = getHRZoneStyle(displayHR, targetMin, targetMax);
  const clock = `${String(Math.floor(timeLeft / 60)).padStart(2, "0")}:${String(timeLeft % 60).padStart(2, "0")}`;

  if (!activeUser?.user) return <div className="min-h-screen bg-slate-950 flex items-center justify-center text-white">Loading...</div>;

  return (
    <div className="arena relative w-full h-dvh bg-slate-950 overflow-hidden font-sans select-none text-white compact:[--hud-top:3.75rem]">

      {/* Global Touchless Cursor - Active on all screens */}
      {(phase === "AWAITING_CONNECTION" || phase === "RESULTS") && (
        <>

          <MediaPipeEngine />
          <TouchlessCursor />
        </>
      )}

      {/* PHASE 1: HARDWARE CONNECTION */}
      {phase === "AWAITING_CONNECTION" && (
        <div className="absolute inset-0 flex p-4 overflow-y-auto z-0">
          <div className="m-auto w-full max-w-xl text-center bg-slate-900 border-2 border-cyan-500 rounded-2xl p-10 compact:p-5 shadow-[0_0_40px_rgba(34,211,238,0.3)]">
            <h1 className="text-4xl compact:text-2xl font-extrabold text-cyan-400 mb-6 compact:mb-3 uppercase">Pro Training Mode</h1>
            <p className="text-slate-300 text-lg compact:text-sm mb-8 compact:mb-4">
              Browser security requires a physical hardware click to authorize Bluetooth devices.
              Please click the button below with your mouse or trackpad.
            </p>

            <button
              onClick={handlePhysicalConnect}
              className="px-10 py-5 compact:px-6 compact:py-3 compact:text-lg bg-cyan-600 hover:bg-cyan-500 active:scale-95 transition-all rounded-xl font-black text-2xl tracking-widest shadow-lg text-white mb-6 compact:mb-3"
            >
              CONNECT POLAR SENSE
            </button>

            {connectionError && (
              <p className="text-red-400 mb-6 font-bold">{connectionError}</p>
            )}

            <div className="flex gap-4 justify-center mt-8 compact:mt-3">
              <DwellButton
                onClick={skipConnection}
                className="w-48 h-16 compact:h-12 compact:text-sm bg-slate-800 border border-slate-600 text-slate-300 font-bold hover:border-yellow-500"
                activeColor="bg-yellow-500"
              >
                SKIP (TEST MODE)
              </DwellButton>
              <DwellButton
                onClick={() => router.push("/")}
                className="w-48 h-16 compact:h-12 compact:text-sm bg-slate-800 border border-slate-600 text-slate-300 font-bold hover:border-red-500"
                activeColor="bg-red-500"
              >
                CANCEL & RETURN
              </DwellButton>
            </div>
          </div>
        </div>
      )}

      {/* PHASE 1.5: CALIBRATION */}
      {phase === "CALIBRATING" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950 z-50">
          <div className="text-6xl compact:text-4xl mb-4 compact:mb-1 animate-bounce">⏱️</div>
          <h2 className="text-4xl compact:text-2xl text-center font-black text-cyan-400 uppercase tracking-widest mb-6 compact:mb-2">Calibrating RHR</h2>
          <p className="text-slate-300 text-lg compact:text-sm mb-8 compact:mb-2 px-4 text-center max-w-md">
            Please stand still and relax while we measure your baseline heart rate.
          </p>

          <div className="flex items-center gap-4 text-rose-500 mt-4 text-6xl compact:text-4xl bg-rose-950/20 px-10 py-6 compact:py-3 rounded-3xl border border-rose-900/50">
            <span className="animate-pulse">♥</span>
            <span className="font-mono font-black">{displayHR || "--"}</span>
          </div>

          <div className="mt-8 compact:mt-4 flex gap-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className={`w-12 h-4 rounded-full transition-all duration-300 ${i < rhrSamples.length ? "bg-cyan-500 shadow-[0_0_10px_rgba(34,211,238,0.8)]" : "bg-slate-800"}`}
              />
            ))}
          </div>
          <p className="text-slate-500 font-bold mt-4 tracking-widest text-sm uppercase">Collecting Samples</p>
        </div>
      )}

      {/* PHASE 2: GAMEPLAY */}
      {phase === "PLAYING" && (
        <>

          {/* 2. แสดง Loading Screen จนกว่า Camera/MediaPipe จะพร้อม */}
          {!isEngineReady && (
            <div className="absolute inset-0 z-50 bg-slate-950/90 backdrop-blur-md flex flex-col items-center justify-center text-white">
              <div className="w-12 h-12 border-4 border-cyan-400 border-t-transparent rounded-full animate-spin mb-4" />
              <h3 className="text-xl font-bold text-cyan-400">Initializing Camera & Pose Detection...</h3>
              <p className="text-sm text-slate-400 mt-2">Please stand in front of the camera</p>
            </div>
          )}

          {isFullScreenCamera && (
            <>
              <video ref={bgVideoRef} className="absolute inset-0 w-full h-full object-cover scale-x-[-1] opacity-30 z-0" autoPlay playsInline muted />
              <canvas ref={poseCanvasRef} className="absolute inset-0 w-full h-full object-cover scale-x-[-1] z-10 pointer-events-none" />
            </>
          )}

          {/* Render Memoized Game Here */}
          {/* GAME COMPONENTS (ส่ง isEngineReady หรือแสดงเฉพาะตอนที่ ready ก็ได้ค่ะ) */}
          {isEngineReady && (
            <div className="absolute inset-0 z-20 pointer-events-none">
              {renderedGame}
            </div>
          )}

          {/* Phones: everything on one slim bar */}
          <div data-hud="bar" className={`hidden compact:flex absolute top-2 inset-x-2 z-40 h-11 items-center justify-between gap-3 rounded-xl border bg-slate-900/90 px-3 backdrop-blur-md pointer-events-none whitespace-nowrap ${zone.border}`}>
            <div className={`flex items-baseline gap-1.5 font-mono ${zone.color}`}>
              <span>♥</span>
              <span className="text-2xl font-black">{displayHR || "--"}</span>
              <span className="text-xs text-slate-400">/ {Math.round(targetMin)}–{Math.round(targetMax)}</span>
            </div>
            <div className="text-xl font-mono font-black">{clock}</div>
            <div className="text-right text-[11px] font-bold leading-tight">
              <div className="text-cyan-400">{round}/{targetRounds}</div>
              <div className="text-slate-300">{isChallenge(hrStore.intensityMultiplier) && "🔥"}{hrStore.intensityMultiplier.toFixed(2)}x</div>
            </div>
          </div>

          <div className="absolute top-4 right-4 compact:top-(--hud-top) compact:right-2 z-40 flex flex-col items-end gap-4 pointer-events-none">
            {!isFullScreenCamera && (
              <div data-hud="camera" className="relative w-64 compact:w-28 aspect-video bg-slate-900 border-2 border-purple-500 rounded-2xl overflow-hidden shadow-[0_0_15px_rgba(139,92,246,0.6)]">
                <video ref={bgVideoRef} className="absolute inset-0 w-full h-full object-cover scale-x-[-1]" autoPlay playsInline muted />
                <canvas ref={poseCanvasRef} className="absolute inset-0 w-full h-full object-cover scale-x-[-1] z-10" />
              </div>
            )}

            <div data-hud="status" className="compact:hidden bg-slate-900/90 border border-cyan-500/50 rounded-xl p-4 w-64 shadow-2xl backdrop-blur-md">
              <div className="flex justify-between items-center mb-2">
                <span className="text-xs text-slate-400 font-bold uppercase tracking-widest">Training</span>
                <span className="text-cyan-400 font-bold">Round {round}/{targetRounds}</span>
              </div>

              <div className="text-4xl font-mono font-black text-white mb-4 text-right">
                {clock}
              </div>

              {/* HEART RATE - big, color-coded */}
                  <div className={`border-2 ${zone.border} ${zone.bg} rounded-xl p-3 mb-3 transition-colors duration-500`}>
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Heart Rate</span>
                      <span className={`text-[10px] font-black uppercase tracking-wider ${zone.color}`}>{zone.label}</span>
                    </div>
                    <div className={`flex items-center gap-2 ${zone.color} transition-colors duration-500`}>
                      <span className="animate-pulse text-2xl">♥</span>
                      <span className="text-4xl font-black font-mono">{displayHR || "--"}</span>
                      <span className="text-xs text-slate-400 font-bold mb-1">BPM</span>
                    </div>
                  </div>

              {/* TARGET ZONE */}
              <div className="border border-slate-700 bg-slate-800/50 rounded-lg p-2 mb-3 flex justify-between items-center">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Target Zone</span>
                <span className="text-sm font-mono font-bold text-emerald-400">
                  {Math.round(targetMin)}–{Math.round(targetMax)}
                </span>
              </div>

              {/* RHR + AI MULTIPLIER */}
              <div className="flex justify-between gap-2">
                <div className="flex-1 border border-slate-700 bg-slate-800/50 rounded-lg p-2 text-center">
                  <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Resting HR</p>
                  <p className="text-lg font-mono font-black text-slate-200">{rhr}</p>
                </div>
                <div className={`flex-1 border rounded-lg p-2 text-center ${hrStore.intensityMultiplier > 1.5
                  ? "border-red-600 bg-red-950/40"
                  : hrStore.intensityMultiplier > 1.0
                    ? "border-amber-500 bg-amber-950/40"
                    : "border-cyan-500 bg-cyan-950/40"
                  }`}>
                  <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">
                    {isChallenge(hrStore.intensityMultiplier) ? "🔥 Challenge" : "AI Multiplier"}
                  </p>
                  <p className={`text-lg font-mono font-black ${hrStore.intensityMultiplier > 1.5
                    ? "text-red-400"
                    : hrStore.intensityMultiplier > 1.0
                      ? "text-amber-400"
                      : "text-cyan-400"
                    }`}>
                    {hrStore.intensityMultiplier.toFixed(2)}x
                  </p>
                </div>
              </div>
            </div>

            {/* In this column on tablets, bottom-left on desktops, hidden on phones */}
            <RealtimeHRGraph data={hrTimelineLive} targetMin={targetMin} targetMax={targetMax} />
          </div>

          {/* Render Memoized Engine Here */}
          {renderedEngine}

          {/* Universal Peace Sign Give Up System */}
          <GiveUpManager
            videoRef={bgVideoRef}
            onGiveUp={handleGiveUp}
          />

          <HeartRateWarning targetMax={targetMax} />
        </>
      )}

      {/* PHASE 3: REST PHASE OVERLAY */}
      {phase === "REST" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950 z-50">
          <div className="text-6xl compact:text-4xl mb-4 compact:mb-1">😮‍💨</div>
          <h2 className="text-4xl compact:text-2xl font-black text-cyan-400 uppercase tracking-widest mb-6 compact:mb-2">Recover</h2>
          <div className="text-[150px] compact:text-[100px] font-mono font-black text-white leading-none">{timeLeft}</div>
          <div className="flex items-center gap-3 text-rose-500 mt-8 compact:mt-3 text-2xl compact:text-lg border border-rose-900 bg-rose-950/30 px-6 py-3 rounded-full">
            <span className="animate-pulse">♥</span>
            <span className="font-mono font-bold">HR: {displayHR} BPM</span>
          </div>
        </div>
      )}

      {/* PHASE 4: RESULTS PHASE */}
      {phase === "RESULTS" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950 z-0 text-white">
          <h2 className="text-5xl compact:text-3xl text-center font-black text-emerald-400 uppercase mb-4">Training Complete</h2>
          <p className="text-slate-400 mb-8 compact:mb-4">{targetRounds} Rounds Completed Successfully</p>

          <DwellButton
            onClick={() => {
              hrStore.disconnect(); // 👈 สั่งตัดการเชื่อมต่อและเคลียร์ Event Listener ตรงนี้ค่ะ
              router.push("/");
            }}
            className="w-80 h-24 compact:w-64 compact:h-16 bg-slate-800 border-2 border-emerald-500 text-2xl compact:text-lg font-bold tracking-widest text-white hover:border-emerald-400"
            activeColor="bg-emerald-500"
          >
            RETURN TO MENU
          </DwellButton>
        </div>
      )}

    </div>
  );
}

// Ensure your hrStore export remains here at the bottom of the file exactly as you had it.