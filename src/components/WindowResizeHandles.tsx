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

  const startResize = (direction: ResizeDir) => (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    invoke("win_start_resize", { direction }).catch(() => {});
  };

  const base: React.CSSProperties = {
    position: "fixed",
    zIndex: 9999,
    userSelect: "none",
    WebkitUserSelect: "none"
  };

  return (
    <>
      {/* 4 canh */}
      <div style={{ ...base, top: 0, left: 10, right: 120, height: 5, cursor: "n-resize" }} onMouseDown={startResize("n")} />
      <div style={{ ...base, bottom: 0, left: 10, right: 10, height: 6, cursor: "s-resize" }} onMouseDown={startResize("s")} />
      <div style={{ ...base, top: 10, bottom: 10, left: 0, width: 6, cursor: "w-resize" }} onMouseDown={startResize("w")} />
      <div style={{ ...base, top: 42, bottom: 10, right: 0, width: 5, cursor: "e-resize" }} onMouseDown={startResize("e")} />
      {/* 4 goc */}
      <div style={{ ...base, top: 0, left: 0, width: 10, height: 10, cursor: "nw-resize" }} onMouseDown={startResize("nw")} />
      <div style={{ ...base, bottom: 0, left: 0, width: 12, height: 12, cursor: "sw-resize" }} onMouseDown={startResize("sw")} />
      <div style={{ ...base, bottom: 0, right: 0, width: 12, height: 12, cursor: "se-resize" }} onMouseDown={startResize("se")} />
    </>
  );
};