"use client";

import React, { useEffect, useRef } from "react";
import { PoseLandmarker, FilesetResolver, DrawingUtils } from "@mediapipe/tasks-vision";
import { poseState } from "../poseStore";

interface EngineProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  onReady?: () => void;
}

export default function MuayThaiPoseEngine({ videoRef, canvasRef, onReady }: EngineProps) {
  const hasTriggeredReady = useRef(false);

  useEffect(() => {
    let poseLandmarker: PoseLandmarker;
    let stream: MediaStream | undefined;
    let disposed = false;
    let rafId: number;
    let drawingUtils: DrawingUtils | null = null;

    const setupAI = async () => {
      const vision = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/wasm");
      poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`,
          delegate: "GPU",
        },
        runningMode: "VIDEO",
        numPoses: 1,
      });
      if (disposed) {
        poseLandmarker.close();
        return;
      }

      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: "user" } });
        if (disposed) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.onloadeddata = () => processWebcam();
        }
      }
    };

    const processWebcam = () => {
      if (disposed) return;
      if (!videoRef.current || !canvasRef.current || !poseLandmarker) return;
      if (videoRef.current.readyState < 2 || videoRef.current.videoWidth === 0) {
        rafId = requestAnimationFrame(processWebcam);
        return;
      }

      if (canvasRef.current.width !== videoRef.current.videoWidth) {
        canvasRef.current.width = videoRef.current.videoWidth;
        canvasRef.current.height = videoRef.current.videoHeight;
        drawingUtils = new DrawingUtils(canvasRef.current.getContext("2d")!);
      }

      const results = poseLandmarker.detectForVideo(videoRef.current, performance.now());
      const ctx = canvasRef.current.getContext("2d");

      if (!hasTriggeredReady.current && onReady) {
        hasTriggeredReady.current = true;
        onReady();
      }

      if (ctx && drawingUtils) {
        ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);

        if (results.landmarks && results.landmarks.length > 0) {
          const lm = results.landmarks[0];
          
          // Draw faint skeleton for feedback
          drawingUtils.drawConnectors(lm, PoseLandmarker.POSE_CONNECTIONS, { color: "rgba(0, 255, 0, 0.3)", lineWidth: 2 });

          const w = window.innerWidth;
          const h = window.innerHeight;

          // Extract all 8 striking limbs (Punches, Elbows, Knees, Kicks)
          poseState.leftWrist = { x: (1 - lm[15].x) * w, y: lm[15].y * h };
          poseState.rightWrist = { x: (1 - lm[16].x) * w, y: lm[16].y * h };
          
          // Added Elbow Tracking (Index 13 & 14) for 20-point Elbow Strikes
          (poseState as any).leftElbow = { x: (1 - lm[13].x) * w, y: lm[13].y * h };
          (poseState as any).rightElbow = { x: (1 - lm[14].x) * w, y: lm[14].y * h };

          poseState.leftKnee = { x: (1 - lm[25].x) * w, y: lm[25].y * h };
          poseState.rightKnee = { x: (1 - lm[26].x) * w, y: lm[26].y * h };
          poseState.leftAnkle = { x: (1 - lm[27].x) * w, y: lm[27].y * h };
          poseState.rightAnkle = { x: (1 - lm[28].x) * w, y: lm[28].y * h };

          poseState.isActive = true;
        }
      }
      rafId = requestAnimationFrame(processWebcam);
    };

    setupAI();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      if (poseLandmarker) poseLandmarker.close();
      // Not via videoRef: React has already cleared it when this runs on unmount
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [canvasRef, videoRef, onReady]);

  return null;
}