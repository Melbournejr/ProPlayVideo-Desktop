import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type ResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const WindowResizeHandles: React.FC = () => {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    const syncMax = () => {
      invoke<boolean>("win_get_maximized_state")
        .then((v) => setIsMaximized(v))
        .catch(() => {});
    };
    syncMax();

    let unlisten: (() => void) | null = null;
    listen("main-window-resized", () => syncMax())
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    window.addEventListener("resize", syncMax);

    return () => {
      if (unlisten) unlisten();
      window.removeEventListener("resize", syncMax);
    };
  }, []);

  if (isMaximized) return null;

  const startResize = (direction: ResizeDir) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    invoke("win_start_resize", { direction }).catch(() => {});
  };

  const base: React.CSSProperties = {
    position: "fixed",
    zIndex: 9999,
    background: "transparent",
    pointerEvents: "auto",
    userSelect: "none",
    WebkitUserSelect: "none",
    touchAction: "none"
  };

  return (
    <>
      {/* 4 canh rong 10px (bo trong khu nut dong/phong to o goc tren phai) */}
      <div style={{ ...base, top: 0, left: 16, right: 124, height: 6, cursor: "n-resize" }} onPointerDown={startResize("n")} />
      <div style={{ ...base, bottom: 0, left: 16, right: 16, height: 10, cursor: "s-resize" }} onPointerDown={startResize("s")} />
      <div style={{ ...base, top: 16, bottom: 16, left: 0, width: 10, cursor: "w-resize" }} onPointerDown={startResize("w")} />
      <div style={{ ...base, top: 44, bottom: 16, right: 0, width: 10, cursor: "e-resize" }} onPointerDown={startResize("e")} />
      {/* 3 goc keo rong 18x18px */}
      <div style={{ ...base, top: 0, left: 0, width: 16, height: 16, cursor: "nw-resize" }} onPointerDown={startResize("nw")} />
      <div style={{ ...base, bottom: 0, left: 0, width: 18, height: 18, cursor: "sw-resize" }} onPointerDown={startResize("sw")} />
      <div style={{ ...base, bottom: 0, right: 0, width: 18, height: 18, cursor: "se-resize" }} onPointerDown={startResize("se")} />
    </>
  );
};