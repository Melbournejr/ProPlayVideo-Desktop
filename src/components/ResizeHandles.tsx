import React from "react";
import { invoke } from "@tauri-apps/api/core";

interface ResizeHandlesProps {
  disabled?: boolean;
}

const HANDLES: Array<{ dir: string; cls: string }> = [
  { dir: "n", cls: "rh-n" },
  { dir: "s", cls: "rh-s" },
  { dir: "e", cls: "rh-e" },
  { dir: "w", cls: "rh-w" },
  { dir: "nw", cls: "rh-nw" },
  { dir: "ne", cls: "rh-ne" },
  { dir: "sw", cls: "rh-sw" },
  { dir: "se", cls: "rh-se" }
];

export const ResizeHandles: React.FC<ResizeHandlesProps> = ({ disabled = false }) => {
  if (disabled) return null;
  return (
    <>
      {HANDLES.map(({ dir, cls }) => (
        <div
          key={dir}
          className={`resize-handle ${cls}`}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            invoke("win_start_resize", { direction: dir }).catch(() => {});
          }}
        />
      ))}
    </>
  );
};