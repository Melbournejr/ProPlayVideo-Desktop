import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Film, Folder } from "lucide-react";

let cachedProxyPort = 0;
let portFetchPromise: Promise<number> | null = null;
const failedThumbKeys = new Set<string>();

export function clearThumbFailureCache() {
  failedThumbKeys.clear();
}

async function resolveProxyPort(): Promise<number> {
  if (cachedProxyPort > 0) return cachedProxyPort;
  if (!portFetchPromise) {
    portFetchPromise = (async () => {
      for (let i = 0; i < 20; i++) {
        try {
          const p = await invoke<number>("cloud_get_proxy_port");
          if (p > 0) {
            cachedProxyPort = p;
            return p;
          }
        } catch {
          // ignore
        }
        await new Promise((r) => window.setTimeout(r, 75));
      }
      portFetchPromise = null;
      return 0;
    })();
  }
  return portFetchPromise;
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
  const [port, setPort] = useState<number>(cachedProxyPort);
  const [shouldLoad, setShouldLoad] = useState<boolean>(false);
  const [failed, setFailed] = useState<boolean>(() => failedThumbKeys.has(cacheKey));

  useEffect(() => {
    setFailed(failedThumbKeys.has(cacheKey));
  }, [cacheKey]);

  useEffect(() => {
    if (port > 0) return;
    let alive = true;
    resolveProxyPort().then((p) => {
      if (alive && p > 0) setPort(p);
    });
    return () => {
      alive = false;
    };
  }, [port]);

  useEffect(() => {
    if (!path || failed) return;
    const el = containerRef.current;
    if (!el) return;
    let timer: number | null = null;

    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((e) => e.isIntersecting);
        if (visible) {
          if (timer) window.clearTimeout(timer);
          timer = window.setTimeout(() => {
            setShouldLoad(true);
            obs.disconnect();
          }, 35);
        } else if (timer) {
          window.clearTimeout(timer);
          timer = null;
        }
      },
      { rootMargin: "140px" }
    );
    obs.observe(el);
    return () => {
      if (timer) window.clearTimeout(timer);
      obs.disconnect();
    };
  }, [path, failed]);

  const imgSrc =
    shouldLoad && !failed && port > 0 && path
      ? `http://127.0.0.1:${port}/thumb?path=${encodeURIComponent(path)}&m=${modifiedMs}`
      : null;

  return (
    <div ref={containerRef} className={`thumb-box ${className}`} style={style}>
      {imgSrc ? (
        <img
          src={imgSrc}
          alt=""
          className="thumb-img"
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => {
            failedThumbKeys.add(cacheKey);
            setFailed(true);
          }}
        />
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