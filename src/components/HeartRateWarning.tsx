"use client";

import React, { useEffect, useState } from "react";
import { hrStore } from "./hrStore";
import { DANGER_RATIO } from "@/lib/intensity";

type Level = "slow" | "rest" | null;

// Seconds above the zone before warning, so that one odd reading shows nothing
const SLOW_AFTER = 8;
const REST_AFTER = 3;

const STYLES = {
  slow: {
    box: "border-amber-400/70 bg-amber-950/90 text-amber-300",
    icon: "🐢", title: "ช้าลงหน่อย", text: "หัวใจเต้นสูงกว่าเป้าหมาย",
  },
  rest: {
    box: "border-red-500 bg-red-950/90 text-red-200",
    icon: "✋", title: "พักก่อน", text: "หัวใจเต้นเร็วเกินไป หยุดพักและหายใจลึก ๆ",
  },
};

/** Large notice while the heart rate stays above the target zone. Its position is in globals.css. */
export default function HeartRateWarning({ targetMax }: { targetMax: number }) {
  const [level, setLevel] = useState<Level>(null);

  useEffect(() => {
    if (targetMax <= 0) return;
    let above = 0;
    let danger = 0;
    const id = setInterval(() => {
      const hr = hrStore.currentHR;
      above = hr > targetMax ? above + 1 : 0;
      danger = hr > targetMax * DANGER_RATIO ? danger + 1 : 0;
      setLevel(danger >= REST_AFTER ? "rest" : above >= SLOW_AFTER ? "slow" : null);
    }, 1000);
    return () => clearInterval(id);
  }, [targetMax]);

  if (!level) return null;
  const style = STYLES[level];

  return (
    <div className="hr-warning pointer-events-none">
      {level === "rest" && (
        <div className="fixed inset-0 z-30 shadow-[inset_0_0_70px_rgba(239,68,68,0.55)] motion-safe:animate-pulse" />
      )}
      <div
        role="alert"
        data-hud="warning"
        className={`hr-warning-box z-40 flex items-center gap-4 compact:gap-3 rounded-2xl border-2 px-6 py-4 compact:px-4 compact:py-2.5 shadow-2xl backdrop-blur-md ${style.box}`}
      >
        <span className="text-5xl compact:text-3xl leading-none">{style.icon}</span>
        <div>
          <p className="text-4xl compact:text-2xl font-black leading-tight whitespace-nowrap">{style.title}</p>
          <p className="text-base compact:text-xs text-white/80">{style.text}</p>
        </div>
      </div>
    </div>
  );
}
