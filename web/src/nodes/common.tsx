import { Handle, Position, useReactFlow } from "@xyflow/react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { NodeOutput, ProgressInfo, RunStatus } from "../types";

/** 端口类型颜色（text 浅蓝 / video 青 / image 紫） */
export const PORT_COLORS: Record<string, string> = {
  text: "#7dd3fc",
  video: "#22d3ee",
  image: "#c084fc",
};

export const STATUS_META: Record<RunStatus, { label: string; color: string }> = {
  idle: { label: "就绪", color: "#71717a" },
  queued: { label: "排队中", color: "#f59e0b" },
  running: { label: "运行中", color: "#38bdf8" },
  success: { label: "完成", color: "#22c55e" },
  error: { label: "失败", color: "#ef4444" },
};

export function StatusDot({ status }: { status: RunStatus }) {
  const meta = STATUS_META[status] ?? STATUS_META.idle;
  return (
    <span
      className={`status-dot${status === "running" ? " pulse" : ""}`}
      style={{ background: meta.color, boxShadow: `0 0 6px ${meta.color}` }}
      title={meta.label}
    />
  );
}

/** 全屏预览条目 */
export interface ZoomItem {
  kind: "video" | "image";
  src: string;
}

/**
 * 全屏预览灯箱。
 * 关键点：用 Portal 渲染到 document.body —— 节点容器上有 CSS transform，
 * 直接渲染在节点内会把 fixed 定位变成相对节点的定位（全屏被框在节点里）。
 * 交互：图片 → 点击任意处恢复原状；视频 → 点遮罩 / ✕ / Esc 关闭（保留控制条点击）。
 */
export function Lightbox({
  item,
  onClose,
}: {
  item: ZoomItem | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [item, onClose]);

  if (!item) return null;
  return createPortal(
    <div className="lightbox" onClick={onClose}>
      <div
        className="lightbox-inner"
        onClick={item.kind === "video" ? (e) => e.stopPropagation() : undefined}
      >
        {item.kind === "video" ? (
          <video className="lightbox-media" src={item.src} controls autoPlay />
        ) : (
          <img className="lightbox-media lightbox-img" src={item.src} alt="预览" />
        )}
      </div>
      <span className="lightbox-close">✕ 关闭（Esc）</span>
    </div>,
    document.body,
  );
}

/** 节点最小/最大尺寸（右下角拖拽缩放的边界） */
const MIN_W = 200;
const MAX_W = 640;
const MIN_H = 120;
const MAX_H = 960;

/** 逐组件累加节点内容的最小高度：端口行/固定控件按实际高度，
 *  可伸缩字段按「标签+端口行+一行文本框(34px)」计 —— 保证端口圆点永不隐藏、组件不重叠 */
function calcMinHeight(shell: HTMLElement | null): number {
  const headerH =
    (shell?.querySelector(".node-header") as HTMLElement | null)?.offsetHeight ?? 34;
  const resultH =
    (shell?.querySelector(".node-result") as HTMLElement | null)?.offsetHeight ?? 28;
  let bodyMin = 0;
  const body = shell?.querySelector(".node-body");
  if (body) {
    const GAP = 7;
    for (const child of Array.from(body.children) as HTMLElement[]) {
      if (child.classList.contains("field") && child.classList.contains("field-grow")) {
        const labelH =
          (child.querySelector(".field-label") as HTMLElement | null)?.offsetHeight ?? 0;
        const rowH =
          (child.querySelector(".port-row") as HTMLElement | null)?.offsetHeight ?? 0;
        const ta = child.querySelector("textarea");
        bodyMin += (labelH ? labelH + 3 : 0) + rowH + (ta ? 34 : 60) + GAP;
      } else {
        bodyMin += (child.offsetHeight || 0) + GAP;
      }
    }
  }
  return Math.max(MIN_H, Math.min(MAX_H, headerH + bodyMin + resultH + 4));
}

/** ComfyUI 风格节点外壳：标题栏 + 主体 + result 折叠区 + 右下角缩放手柄 */
export function NodeShell({
  id,
  title,
  color,
  status,
  width,
  height,
  raw,
  canRun = true,
  children,
}: {
  id: string;
  title: string;
  color: string;
  status: RunStatus;
  width?: number;
  height?: number;
  /** 接口返回的原始 JSON，底部 result 折叠区展示 */
  raw?: Record<string, unknown>;
  /** 必填参数是否已填写（决定右上角 ▶ 按钮可用态） */
  canRun?: boolean;
  children?: ReactNode;
}) {
  const { updateNodeData } = useReactFlow();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  } | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const busy = status === "running" || status === "queued";

  // 挂载时自愈：旧数据/旧工作流保存的过小高度直接抬到内容最小高度
  useLayoutEffect(() => {
    if (height != null) {
      const minH = calcMinHeight(shellRef.current);
      if (height < minH) updateNodeData(id, { height: minH });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onResizeDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation(); // 阻止 React Flow 把本次按下当成节点拖动
    const shell = shellRef.current;
    if (!shell) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startW: shell.offsetWidth,
      startH: shell.offsetHeight,
    };
  };

  const onResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    e.preventDefault();
    const w = Math.min(MAX_W, Math.max(MIN_W, Math.round(d.startW + (e.clientX - d.startX))));
    // 动态缩小下限：保证能缩小到极限、组件不重叠、端口圆点始终可见
    const minH = calcMinHeight(shellRef.current);
    const h = Math.min(MAX_H, Math.max(minH, Math.round(d.startH + (e.clientY - d.startY))));
    updateNodeData(id, { width: w, height: h });
  };

  const onResizeUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const meta = STATUS_META[status] ?? STATUS_META.idle;
  const active = status !== "idle";

  return (
    <div
      className="node-shell"
      ref={shellRef}
      data-fixed-h={height != null ? "true" : undefined}
      style={{
        ...(active ? { borderColor: meta.color } : undefined),
        width: width ?? 248,
        ...(height ? { height } : {}),
      }}
    >
      <div
        className="node-header"
        style={{
          background: `linear-gradient(90deg, ${color}26, transparent)`,
          borderLeftColor: color,
        }}
      >
        <span className="node-title">{title}</span>
        <div className="node-header-right">
          <button
            type="button"
            className={`node-run-btn nodrag${busy ? " busy" : ""}${canRun ? "" : " dim"}`}
            title={
              busy
                ? "运行中…"
                : canRun
                  ? "单独运行此节点（含上游依赖）"
                  : "填写必填参数后可单独运行"
            }
            disabled={busy}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              window.dispatchEvent(
                new CustomEvent("comfyflow:run-node", { detail: { nodeId: id } }),
              );
            }}
          >
            ▶
          </button>
          <StatusDot status={status} />
        </div>
      </div>
      <div className="node-body nowheel">{children}</div>
      <div className="node-result">
        <button
          type="button"
          className="result-toggle nodrag"
          onClick={() => setShowRaw((v) => !v)}
        >
          <span className={`result-arrow${showRaw ? " open" : ""}`}>▸</span>
          result
        </button>
        {showRaw && (
          <pre className="result-raw nowheel nodrag nopan">
            {raw != null
              ? JSON.stringify(raw, null, 2)
              : "暂无数据（运行后显示接口返回的原始 JSON）"}
          </pre>
        )}
      </div>
      <div
        className="node-resize"
        title="按住左键拖动调整节点大小"
        onPointerDown={onResizeDown}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeUp}
      />
    </div>
  );
}

/** 一行端口：in 在左侧，out 在右侧，带类型颜色圆点 */
export function Row({
  side,
  label,
  handleId,
  portType,
  color,
}: {
  side: "in" | "out";
  label: string;
  handleId: string;
  portType: string;
  color: string;
}) {
  return (
    <div className={`port-row ${side}`}>
      {side === "in" && (
        <Handle
          id={handleId}
          type="target"
          position={Position.Left}
          className={`cf-handle cf-port-${portType} nodrag`}
          style={{ background: color, border: "2px solid #18181b" }}
        />
      )}
      <span className="port-label">{label}</span>
      {side === "out" && (
        <Handle
          id={handleId}
          type="source"
          position={Position.Right}
          className={`cf-handle cf-port-${portType} nodrag`}
          style={{ background: color, border: "2px solid #18181b" }}
        />
      )}
    </div>
  );
}

export function Field({
  label,
  className,
  children,
}: {
  label?: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={`field${className ? " " + className : ""}`}>
      {label && <span className="field-label">{label}</span>}
      {children}
    </div>
  );
}

/** 状态行：排队/运行中（带转圈）/完成/失败 */
export function ProgressLine({
  status,
  progress,
  error,
}: {
  status: RunStatus;
  progress?: ProgressInfo;
  error?: string;
}) {
  if (status === "error") {
    return <div className="status-line error">{error || "执行失败"}</div>;
  }
  if (status === "running") {
    return (
      <div className="status-line running">
        <span className="spinner" />
        {progress?.text || "运行中…"}
      </div>
    );
  }
  if (status === "queued") {
    return <div className="status-line">排队中…</div>;
  }
  const meta = STATUS_META[status] ?? STATUS_META.idle;
  return (
    <div className="status-line" style={{ color: meta.color }}>
      {meta.label}
    </div>
  );
}

/** 输出预览：视频播放器 / 图片 / 文本（视频带全屏按钮，图片点击全屏） */
export function OutputPreview({ output }: { output?: NodeOutput }) {
  const [zoom, setZoom] = useState<ZoomItem | null>(null);
  if (!output) return null;
  if (output.kind === "video") {
    return (
      <div className="preview nodrag">
        <video src={output.value} controls />
        <button
          type="button"
          className="preview-zoom"
          onClick={() => setZoom({ kind: "video", src: output.value })}
        >
          ⛶ 全屏
        </button>
        <Lightbox item={zoom} onClose={() => setZoom(null)} />
      </div>
    );
  }
  if (output.kind === "image") {
    return (
      <div className="preview nodrag">
        <img
          src={output.value}
          alt="生成图片"
          onClick={() => setZoom({ kind: "image", src: output.value })}
        />
        <Lightbox item={zoom} onClose={() => setZoom(null)} />
      </div>
    );
  }
  return <div className="text-output nowheel nodrag nopan">{output.value}</div>;
}
