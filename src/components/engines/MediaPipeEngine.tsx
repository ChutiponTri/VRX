"use client";

import React, { useEffect, useRef, useState } from "react";
import { HandLandmarker, FilesetResolver, DrawingUtils } from "@mediapipe/tasks-vision";
import { cursorState } from "../cursorStore";

const CONNECTOR_STYLE = { color: "#00FF00", lineWidth: 3 };
const LANDMARK_STYLE = { color: "#FF0000", lineWidth: 2 };

export default function MediaPipeEngine() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isLoaded, setIsLoaded] = useState(false);

  // --- Draggable Panel State ---
  // Fallback position is y:120 (safely below the back button)
  const [position, setPosition] = useState({ x: 20, y: 120 }); 
  const [isDragging, setIsDragging] = useState(false);
  const dragOffset = useRef({ x: 0, y: 0 });

  // Move camera to Top-Right corner dynamically on client load
  useEffect(() => {
    if (typeof window !== "undefined") {
      // 240px (panel width) + 40px (padding) = 280px from the right edge
      setPosition({ x: window.innerWidth - 265, y: 112 });
    }
  }, []);

  useEffect(() => {
    let handLandmarker: HandLandmarker;
    let stream: MediaStream | undefined;
    let disposed = false;
    let animationFrameId: number;
    let drawingUtils: DrawingUtils | null = null; 

    const initializeMediaPipe = async () => {
      const vision = await FilesetResolver.forVisionTasks(
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/wasm"
      );
      
      handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`,
          delegate: "GPU",
        },
        runningMode: "VIDEO",
        numHands: 1,
      });
      if (disposed) {
        handLandmarker.close();
        return;
      }

      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ 
            video: { width: 640, height: 480, facingMode: "user" } 
          });
          if (disposed) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            videoRef.current.onloadeddata = () => {
              setIsLoaded(true);
              predictWebcam();
            };
          }
        } catch (err) {
          console.error("Webcam error:", err);
        }
      }
    };

    const predictWebcam = () => {
      if (disposed) return;
      if (!videoRef.current || !canvasRef.current || !handLandmarker) return;

      if (canvasRef.current.width !== videoRef.current.videoWidth) {
        canvasRef.current.width = videoRef.current.videoWidth;
        canvasRef.current.height = videoRef.current.videoHeight;
        
        const ctx = canvasRef.current.getContext("2d");
        if (ctx) drawingUtils = new DrawingUtils(ctx);
      }
      
      const startTimeMs = performance.now();
      const results = handLandmarker.detectForVideo(videoRef.current, startTimeMs);
      const canvasCtx = canvasRef.current.getContext("2d");

      if (canvasCtx && drawingUtils) {
        canvasCtx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);

        if (results.landmarks && results.landmarks.length > 0) {
          const lm = results.landmarks[0];
          drawingUtils.drawConnectors(lm, HandLandmarker.HAND_CONNECTIONS, CONNECTOR_STYLE);
          drawingUtils.drawLandmarks(lm, LANDMARK_STYLE);

          const wrist = lm[0];
          const thumbTip = lm[4];
          const indexFinger = lm[8];
          const middleMcp = lm[9];

          cursorState.x = (1 - indexFinger.x) * window.innerWidth;
          cursorState.y = indexFinger.y * window.innerHeight;
          cursorState.isActive = true;

          // Scale-invariant Pinch Detection (Thumb tip + Index finger tip)
          const pinchDist = Math.hypot(thumbTip.x - indexFinger.x, thumbTip.y - indexFinger.y);
          const handScale = Math.hypot(middleMcp.x - wrist.x, middleMcp.y - wrist.y);
          const pinchRatio = handScale > 0.001 ? pinchDist / handScale : 1.0;

          // Hysteresis: enter pinch at < 0.32, exit pinch at > 0.45
          const PINCH_ENTER = 0.32;
          const PINCH_EXIT = 0.45;
          if (cursorState.isPinching) {
            cursorState.isPinching = pinchRatio < PINCH_EXIT;
          } else {
            cursorState.isPinching = pinchRatio < PINCH_ENTER;
          }

          if (cursorState.isPinching) {
            canvasCtx.beginPath();
            canvasCtx.arc(thumbTip.x * canvasRef.current.width, thumbTip.y * canvasRef.current.height, 8, 0, 2 * Math.PI);
            canvasCtx.fillStyle = "#10b981";
            canvasCtx.fill();
          }
        } else {
          cursorState.isPinching = false;
        }
      }

      animationFrameId = requestAnimationFrame(predictWebcam);
    };

    initializeMediaPipe();

    return () => {
      disposed = true;
      cancelAnimationFrame(animationFrameId);
      if (handLandmarker) handLandmarker.close();
      // Not via videoRef: React has already cleared it when this runs on unmount
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // --- Drag & Drop Handlers ---
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setIsDragging(true);
    dragOffset.current = {
      x: e.clientX - position.x,
      y: e.clientY - position.y
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    let newX = e.clientX - dragOffset.current.x;
    let newY = e.clientY - dragOffset.current.y;

    const panelWidth = 240; 
    const panelHeight = 160;
    newX = Math.max(0, Math.min(newX, window.innerWidth - panelWidth));
    newY = Math.max(0, Math.min(newY, window.innerHeight - panelHeight));

    setPosition({ x: newX, y: newY });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    setIsDragging(false);
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  return (
    <>
      {!isLoaded && (
        <div className="fixed top-4 right-4 bg-slate-800 text-cyan-400 px-4 py-2 rounded-lg border border-cyan-400/50 z-50 animate-pulse">
          Initializing Camera & AI...
        </div>
      )}

      <div
        className="fixed z-40 flex flex-col bg-slate-900 border-2 border-slate-700 rounded-xl overflow-hidden shadow-2xl transition-shadow"
        style={{ 
          transform: `translate(${position.x}px, ${position.y}px)`,
          width: '240px',
          boxShadow: isDragging ? '0 0 20px rgba(34,211,238,0.4)' : '0 10px 15px -3px rgba(0,0,0,0.5)',
          touchAction: 'none' 
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div className="w-full bg-slate-800 h-6 flex items-center justify-center cursor-move">
          <div className="w-8 h-1 bg-slate-600 rounded-full" />
        </div>
        
        <div className="relative w-full aspect-video bg-black">
          <video 
            ref={videoRef} 
            className="absolute inset-0 w-full h-full object-cover scale-x-[-1]" 
            autoPlay 
            playsInline 
            muted 
          />
          <canvas
            ref={canvasRef}
            className="absolute inset-0 w-full h-full object-cover scale-x-[-1] pointer-events-none"
          />
        </div>
      </div>
    </>
  );
}