import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Film, Folder } from "lucide-react";

const thumbCache = new Map<string, string | null>();
const pendingQueue: Array<() => void> = [];
let activeCount = 0;
const MAX_CONCURRENT = 4;

function enqueueThumbTask(task: () => Promise<void>) {
  const run = () => {
    activeCount++;
    task().finally(() => {
      activeCount--;
      const next = pendingQueue.shift();
      if (next) next();
    });
  };
  if (activeCount < MAX_CONCURRENT) run();
  else pendingQueue.push(run);
}

interface VideoThumbProps {
  path: string;
  modifiedMs: number;
  kind?: "video" | "folder";
  badgeText?: string;
  progressPercent?: number;
  style?: React.CSSProperties;
  className?: string;
}

export const VideoThumb: React.FC<VideoThumbProps> = ({
  path,
  modifiedMs,
  kind = "video",
  badgeText,
  progressPercent = 0,
  style,
  className = ""
}) => {
  const cacheKey = `${path}::${modifiedMs}`;
  const containerRef = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(() => (thumbCache.has(cacheKey) ? thumbCache.get(cacheKey)! : null));
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (thumbCache.has(cacheKey)) {
      setSrc(thumbCache.get(cacheKey)!);
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: "180px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [cacheKey]);

  useEffect(() => {
    if (!visible || !path || thumbCache.has(cacheKey)) return;
    let cancelled = false;
    enqueueThumbTask(async () => {
      if (cancelled || thumbCache.has(cacheKey)) return;
      try {
        const dataUrl = await invoke<string | null>("get_video_thumbnail", { path, modifiedMs });
        thumbCache.set(cacheKey, dataUrl ?? null);
        if (!cancelled) setSrc(dataUrl ?? null);
      } catch {
        thumbCache.set(cacheKey, null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [visible, path, modifiedMs, cacheKey]);

  return (
    <div ref={containerRef} className={`thumb-box ${className}`} style={style}>
      {src ? (
        <img src={src} alt="" className="thumb-img" loading="lazy" draggable={false} />
      ) : (
        <div className="thumb-fallback">
          {kind === "folder" ? <Folder size={26} color="var(--accent)" /> : <Film size={24} color="var(--accent)" />}
        </div>
      )}

      {badgeText && <span className="thumb-badge">{badgeText}</span>}

      {progressPercent > 0 && (
        <div className="thumb-progress-track">
          <div className="thumb-progress-fill" style={{ width: `${Math.min(100, Math.max(3, progressPercent))}%` }} />
        </div>
      )}
    </div>
  );
};