import React, { useRef, useState } from "react";
import { ThemeEngineId } from "../types";

interface SeekBarProps {
  positionSec: number;
  durationSec: number;
  themeEngine: ThemeEngineId;
  onSeek: (sec: number) => void;
}

export function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}

export const SeekBar: React.FC<SeekBarProps> = ({ positionSec, durationSec, themeEngine, onSeek }) => {
  const barRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [dragFrac, setDragFrac] = useState(0);

  const safeDur = Math.max(durationSec, 1);
  const frac = dragging ? dragFrac : Math.min(1, Math.max(0, positionSec / safeDur));
  const shownSec = dragging ? dragFrac * safeDur : positionSec;

  const calcFrac = (clientX: number) => {
    const rect = barRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const f = calcFrac(e.clientX);
    setDragging(true);
    setDragFrac(f);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging) return;
    setDragFrac(calcFrac(e.clientX));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!dragging) return;
    const f = calcFrac(e.clientX);
    setDragging(false);
    onSeek(f * safeDur);
  };

  const isPro = themeEngine === "pro_monitor";
  const isCinema = themeEngine === "cinema_showcase";
  const isAmoled = themeEngine === "pure_amoled";

  return (
    <div style={{ width: "100%" }}>
      <div
        ref={barRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        style={{
          position: "relative",
          height: 26,
          display: "flex",
          alignItems: "center",
          cursor: "pointer"
        }}
      >
        {isPro ? (
          <div style={{ width: "100%", height: 14, position: "relative", display: "flex", alignItems: "center" }}>
            <div
              style={{
                position: "absolute",
                inset: 0,
                backgroundImage: "repeating-linear-gradient(90deg, rgba(255,255,255,0.28) 0px, rgba(255,255,255,0.28) 1px, transparent 1px, transparent 16px)",
                opacity: 0.75
              }}
            />
            <div style={{ width: "100%", height: 3, background: "rgba(255,255,255,0.18)" }}>
              <div style={{ width: `${frac * 100}%`, height: "100%", background: "var(--accent)" }} />
            </div>
            <div
              style={{
                position: "absolute",
                left: `calc(${frac * 100}% - 2px)`,
                width: 4,
                height: 16,
                background: "#fff"
              }}
            />
          </div>
        ) : (
          <div
            style={{
              width: "100%",
              height: isCinema ? (dragging ? 6 : 3.5) : isAmoled ? 2.5 : dragging ? 8 : 5,
              borderRadius: isAmoled ? 0 : 99,
              background: "rgba(255,255,255,0.20)",
              position: "relative",
              transition: "height 0.12s ease"
            }}
          >
            <div
              style={{
                width: `${frac * 100}%`,
                height: "100%",
                borderRadius: isAmoled ? 0 : 99,
                background: isCinema || isAmoled
                  ? "var(--accent)"
                  : "linear-gradient(90deg, var(--accent), #ffffff)"
              }}
            />
            <div
              style={{
                position: "absolute",
                top: "50%",
                left: `${frac * 100}%`,
                transform: "translate(-50%, -50%)",
                width: isAmoled ? 10 : dragging ? 15 : 12,
                height: isAmoled ? 10 : dragging ? 15 : 12,
                borderRadius: isAmoled ? 1 : "50%",
                background: isCinema ? "var(--accent)" : "#ffffff",
                boxShadow: isAmoled ? "none" : "0 0 10px rgba(0,0,0,0.55)"
              }}
            />
          </div>
        )}
      </div>
      <div
        className={isPro ? "mono" : ""}
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 11.5,
          color: "rgba(255,255,255,0.82)",
          marginTop: 2
        }}
      >
        <span style={{ color: dragging ? "var(--accent)" : "#fff", fontWeight: 600 }}>{formatSec(shownSec)}</span>
        <span>{formatSec(durationSec)}</span>
      </div>
    </div>
  );
};