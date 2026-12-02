import { WindowResizeHandles } from "./components/WindowResizeHandles";
import React from "react";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import "./styles/app.css";
import { App } from "./App";

interface ErrorBoundaryState {
  error: Error | null;
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            width: "100%",
            height: "100%",
            background: "#0B101B",
            color: "#F8FAFC",
            padding: 28,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: "center",
            gap: 14,
            borderRadius: 12,
            border: "1px solid rgba(255,255,255,0.16)"
          }}
        >
          <div style={{ fontSize: 18, fontWeight: 700, color: "#F87171" }}>
            {"L\u1ED7i kh\u1EDFi t\u1EA1o giao di\u1EC7n Video Player Pro"}
          </div>
          <pre
            style={{
              maxWidth: 680,
              overflow: "auto",
              background: "#111827",
              padding: 14,
              borderRadius: 10,
              fontSize: 12,
              color: "#E2E8F0"
            }}
          >
            {this.state.error.stack || this.state.error.message}
          </pre>
          <div style={{ display: "flex", gap: 10 }}>
            <button
              style={{ padding: "8px 16px", borderRadius: 99, border: "none", background: "#0EA5E9", color: "#fff", cursor: "pointer", fontWeight: 600 }}
              onClick={() => window.location.reload()}
            >
              {"T\u1EA3i l\u1EA1i"}
            </button>
            <button
              style={{ padding: "8px 16px", borderRadius: 99, border: "none", background: "#EF4444", color: "#fff", cursor: "pointer", fontWeight: 600 }}
              onClick={() => invoke("win_close").catch(() => window.close())}
            >
              {"\u0110\u00F3ng \u1EE9ng d\u1EE5ng"}
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <><App /><WindowResizeHandles /></>
    </ErrorBoundary>
  </React.StrictMode>
);