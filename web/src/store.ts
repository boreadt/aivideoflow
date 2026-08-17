import { create } from "zustand";
import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type EdgeChange,
  type NodeChange,
} from "@xyflow/react";
import * as api from "./api";
import { openRunSocket } from "./ws";
import { FALLBACK_SPECS, fetchSpecs as fetchSpecsApi, type NodeSpec } from "./spec";
import { createNode, uid } from "./nodes/nodeTypes";
import type { AppEdge, AppNode, RunEvent } from "./types";

export interface CtxMenuState {
  kind: "node" | "edge" | "pane";
  id?: string;
  x: number;
  y: number;
}

export interface Snapshot {
  nodes: AppNode[];
  edges: AppEdge[];
}

const MAX_UNDO = 30;            // 撤销步数上限
const PUSH_DEBOUNCE_MS = 400;   // 连续变化（拖动/输入）防抖合并

// 模块级可变引用（非 UI 状态）
let wsClose: (() => void) | null = null;
let clipboard: Snapshot | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

// 比较快照时忽略的运行期/选中态字段（这些变化不产生撤销点）
const RUNTIME_KEYS = ["status", "progress", "output", "error", "raw", "selected", "dragging", "zIndex", "measured"];

function stripRuntime(nodes: AppNode[]): AppNode[] {
  return nodes.map((n) => {
    const data: Record<string, unknown> = { ...n.data } as Record<string, unknown>;
    for (const k of RUNTIME_KEYS) delete data[k];
    return { ...n, data: data as AppNode["data"] };
  });
}

function stripEdges(edges: AppEdge[]): AppEdge[] {
  return edges.map((e) => ({ ...e, selected: false }));
}

function sameAsLast(past: Snapshot[], snap: Snapshot): boolean {
  if (past.length === 0) return false;
  const last = past[past.length - 1];
  return (
    JSON.stringify(stripRuntime(last.nodes)) === JSON.stringify(stripRuntime(snap.nodes)) &&
    JSON.stringify(stripEdges(last.edges)) === JSON.stringify(stripEdges(snap.edges))
  );
}

/** 新增连线后是否会形成环 */
function wouldCycle(conn: Connection, edges: AppEdge[]): boolean {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const arr = adj.get(e.source) ?? [];
    arr.push(e.target);
    adj.set(e.source, arr);
  }
  const arr = adj.get(conn.source!) ?? [];
  arr.push(conn.target!);
  adj.set(conn.source!, arr);

  const stack = [conn.target!];
  const seen = new Set<string>();
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === conn.source) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const nx of adj.get(cur) ?? []) stack.push(nx);
  }
  return false;
}

/** 端口 → 数据类型（连线兼容性校验） */
function handleKindsOf(specs: NodeSpec[]): Record<string, string> {
  const m: Record<string, string> = {};
  for (const s of specs) {
    for (const p of s.params) m[p.handle] = p.kind;
    for (const o of s.outputs) m[o.handle] = o.kind;
  }
  return m;
}

function resetDataForRun(data: Record<string, unknown>): Record<string, unknown> {
  return {
    ...data,
    status: "queued",
    progress: undefined,
    output: undefined,
    error: undefined,
    raw: undefined,
    result: "",
    saved: [],
  };
}

interface WorkflowStore {
  nodes: AppNode[];
  edges: AppEdge[];
  specs: NodeSpec[];
  running: boolean;
  dryRun: boolean;
  useCache: boolean;
  message: string;
  dialog: "save" | "load" | "history" | null;
  menu: CtxMenuState | null;
  zoom: number;
  past: Snapshot[];
  future: Snapshot[];

  fetchSpecs: () => Promise<void>;
  setDialog: (d: WorkflowStore["dialog"]) => void;
  setMenu: (m: CtxMenuState | null) => void;
  setZoom: (z: number) => void;
  setDryRun: (v: boolean) => void;
  setUseCache: (v: boolean) => void;
  setMessage: (m: string) => void;
  onNodesChange: (changes: NodeChange<AppNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<AppEdge>[]) => void;
  connectEdges: (conn: Connection) => void;
  deleteNode: (id: string) => void;
  deleteEdge: (id: string) => void;
  duplicateNode: (id: string) => void;
  addNodeAt: (type: string, position: { x: number; y: number }) => void;
  loadDemo: () => void;
  clearAll: () => void;
  loadWorkflowGraph: (nodes: AppNode[], edges: AppEdge[]) => void;
  copySelection: () => void;
  paste: () => void;
  handleEvent: (evt: RunEvent) => void;
  applyRunEvents: (events: RunEvent[]) => void;
  startRun: () => Promise<void>;
  startSingleRun: (nodeId: string) => Promise<void>;
  startResumeRun: () => Promise<void>;
  pushHistory: (immediate?: boolean) => void;
  undo: () => void;
  redo: () => void;
}

export const useWorkflowStore = create<WorkflowStore>((set, get) => ({
  nodes: [],
  edges: [],
  specs: FALLBACK_SPECS,
  running: false,
  dryRun: false,
  useCache: true,
  message: "",
  dialog: null,
  menu: null,
  zoom: 1,
  past: [],
  future: [],

  // ------------------------------------------------------------ 基础

  fetchSpecs: async () => {
    try {
      set({ specs: await fetchSpecsApi() });
    } catch {
      set({ specs: FALLBACK_SPECS });
    }
  },
  setDialog: (dialog) => set({ dialog }),
  setMenu: (menu) => set({ menu }),
  setZoom: (zoom) => set({ zoom }),
  setDryRun: (dryRun) => set({ dryRun }),
  setUseCache: (useCache) => set({ useCache }),
  setMessage: (message) => set({ message }),

  // ------------------------------------------------------------ 画布变更

  onNodesChange: (changes) => {
    set((s) => ({ nodes: applyNodeChanges(changes, s.nodes) }));
    get().pushHistory(false);
  },
  onEdgesChange: (changes) => {
    set((s) => ({ edges: applyEdgeChanges(changes, s.edges) }));
    get().pushHistory(false);
  },

  connectEdges: (conn) => {
    const { edges, specs } = get();
    if (!conn.source || !conn.target) return;
    const kinds = handleKindsOf(specs);
    const kindS = kinds[conn.sourceHandle ?? ""];
    const kindT = kinds[conn.targetHandle ?? ""];
    if (!kindS || !kindT) return;
    if (kindS !== kindT) {
      set({ message: "端口类型不匹配，无法连接" });
      return;
    }
    const dup = edges.some(
      (e) =>
        e.source === conn.source &&
        e.target === conn.target &&
        e.sourceHandle === conn.sourceHandle &&
        e.targetHandle === conn.targetHandle,
    );
    if (dup) return;
    if (wouldCycle(conn, edges)) {
      set({ message: "连线会造成循环依赖" });
      return;
    }
    get().pushHistory(true);
    set({ edges: addEdge({ ...conn, type: "default" }, edges) });
  },

  deleteNode: (id) => {
    get().pushHistory(true);
    set((s) => ({
      nodes: s.nodes.filter((n) => n.id !== id),
      edges: s.edges.filter((e) => e.source !== id && e.target !== id),
    }));
  },

  deleteEdge: (id) => {
    get().pushHistory(true);
    set((s) => ({ edges: s.edges.filter((e) => e.id !== id) }));
  },

  duplicateNode: (id) => {
    const { nodes } = get();
    const src = nodes.find((n) => n.id === id);
    if (!src) return;
    get().pushHistory(true);
    const nid = uid();
    set((s) => ({
      nodes: [
        ...s.nodes,
        {
          ...src,
          id: nid,
          selected: false,
          position: { x: src.position.x + 40, y: src.position.y + 40 },
          data: {
            ...src.data,
            status: "idle",
            progress: undefined,
            output: undefined,
            error: undefined,
            raw: undefined,
            history: [],
          } as AppNode["data"],
        },
      ],
    }));
  },

  addNodeAt: (type, position) => {
    const { specs } = get();
    get().pushHistory(true);
    set((s) => ({ nodes: [...s.nodes, createNode(type, position, specs)] }));
  },

  loadDemo: () => {
    const { specs } = get();
    get().pushHistory(true);
    const p = createNode("prompt", { x: 60, y: 260 }, specs);
    const s = createNode("sora2", { x: 500, y: 60 }, specs);
    const g = createNode("gptimage", { x: 500, y: 380 }, specs);
    const o = createNode("save", { x: 940, y: 220 }, specs);
    (p.data as Record<string, unknown>).prompt = "一只橘猫在夕阳下的海边奔跑，电影感，慢镜头";
    set({
      nodes: [p, s, g, o],
      edges: [
        { id: uid("e"), source: p.id, target: s.id, sourceHandle: "out_text", targetHandle: "in_prompt" },
        { id: uid("e"), source: p.id, target: g.id, sourceHandle: "out_text", targetHandle: "in_prompt" },
        { id: uid("e"), source: s.id, target: o.id, sourceHandle: "out_video", targetHandle: "in_video" },
        { id: uid("e"), source: g.id, target: o.id, sourceHandle: "out_image", targetHandle: "in_image" },
      ],
      message: "已载入示例：提示词优化 → 视频 + 图片 → 输出保存到本地",
    });
  },

  clearAll: () => {
    get().pushHistory(true);
    if (wsClose) {
      wsClose();
      wsClose = null;
    }
    set({ nodes: [], edges: [], message: "" });
  },

  loadWorkflowGraph: (nodes, edges) => {
    get().pushHistory(true);
    set({ nodes, edges });
  },

  // ------------------------------------------------------------ 复制粘贴

  copySelection: () => {
    const { nodes, edges } = get();
    const sel = nodes.filter((n) => n.selected);
    if (sel.length === 0) return;
    const selIds = new Set(sel.map((n) => n.id));
    clipboard = {
      nodes: sel.map((n) => ({ ...n, selected: false, position: { ...n.position } })),
      edges: edges
        .filter((e) => selIds.has(e.source) && selIds.has(e.target))
        .map((e) => ({ ...e, selected: false })),
    };
  },

  paste: () => {
    if (!clipboard) return;
    const clip = clipboard;
    get().pushHistory(true);
    const idMap = new Map<string, string>();
    const newNodes: AppNode[] = clip.nodes.map((n) => {
      const nid = uid();
      idMap.set(n.id, nid);
      return {
        ...n,
        id: nid,
        selected: true,
        dragHandle: ".node-shell",
        position: { x: n.position.x + 40, y: n.position.y + 40 },
        data: {
          ...n.data,
          status: "idle",
          progress: undefined,
          output: undefined,
          error: undefined,
          raw: undefined,
          history: [],
        } as AppNode["data"],
      };
    });
    const newEdges: AppEdge[] = clip.edges.map((e) => ({
      ...e,
      id: uid("e"),
      source: idMap.get(e.source) ?? e.source,
      target: idMap.get(e.target) ?? e.target,
      selected: false,
    }));
    set((s) => ({
      nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), ...newNodes],
      edges: [...s.edges, ...newEdges],
    }));
  },

  // ------------------------------------------------------------ 运行事件

  handleEvent: (evt) => {
    if (evt.type === "node_status" && evt.node_id) {
      set((s) => ({
        nodes: s.nodes.map((n) => {
          if (n.id !== evt.node_id) return n;
          const data: Record<string, unknown> = { ...n.data } as Record<string, unknown>;
          if (evt.status) data.status = evt.status;
          if (evt.progress !== undefined) data.progress = evt.progress;
          if (evt.status === "running" && evt.progress?.phase === "stream") {
            data.result = ((data.result as string | undefined) ?? "") + evt.progress.text;
          }
          if (evt.output !== undefined) data.output = evt.output;
          if (evt.error !== undefined) data.error = evt.error;
          if (evt.output?.kind === "text") data.result = evt.output.value;
          if (evt.output?.files) data.saved = evt.output.files;
          if (evt.raw !== undefined) data.raw = evt.raw;
          const hist = evt.raw?.history;
          if (Array.isArray(hist)) data.history = hist;
          return { ...n, data: data as AppNode["data"] };
        }),
      }));
    } else if (evt.type === "run_end") {
      set({
        running: false,
        message: evt.status === "success" ? "运行完成" : `运行出错：${evt.error ?? "未知错误"}`,
      });
    }
  },

  applyRunEvents: (events) => {
    set((s) => ({
      nodes: s.nodes.map((n) => {
        const nodeEvts = events.filter(
          (e) => e.type === "node_status" && e.node_id === n.id,
        );
        if (nodeEvts.length === 0) return n;
        const lastSuccess = [...nodeEvts].reverse().find((e) => e.status === "success");
        const lastError = [...nodeEvts].reverse().find((e) => e.status === "error");
        const data: Record<string, unknown> = { ...n.data } as Record<string, unknown>;
        if (lastSuccess) {
          data.status = "success";
          if (lastSuccess.output !== undefined) data.output = lastSuccess.output;
          if (lastSuccess.raw !== undefined) data.raw = lastSuccess.raw;
          if (lastSuccess.output?.kind === "text") data.result = lastSuccess.output.value;
          if (lastSuccess.output?.files) data.saved = lastSuccess.output.files;
        } else if (lastError) {
          data.status = "error";
          data.error = lastError.error;
          if (lastError.raw !== undefined) data.raw = lastError.raw;
        }
        return { ...n, data: data as AppNode["data"] };
      }),
      message: "已把历史运行结果回填到画布同名节点",
    }));
  },

  // ------------------------------------------------------------ 运行编排

  startRun: async () => {
    const { running, nodes, edges, dryRun, useCache } = get();
    if (running) return;
    if (nodes.length === 0) {
      set({ message: "画布为空：请先从左侧节点库添加节点" });
      return;
    }
    set({
      running: true,
      message: dryRun ? "演示模式运行中（不调用真实 API）…" : "运行中…",
      nodes: nodes.map((n) => ({
        ...n,
        data: resetDataForRun({ ...n.data } as Record<string, unknown>) as AppNode["data"],
      })),
    });
    try {
      const runId = await api.runWorkflow(nodes, edges, dryRun, undefined, useCache);
      if (wsClose) wsClose();
      wsClose = openRunSocket(runId, (evt) => get().handleEvent(evt));
    } catch (e) {
      set({ running: false, message: `运行失败：${(e as Error).message}` });
    }
  },

  startResumeRun: async () => {
    // 续跑：从终点节点从后向前扫描，冻结最近的有结果节点，只运行其下游
    const { running, nodes, edges, dryRun, useCache } = get();
    if (running) return;
    if (nodes.length === 0) {
      set({ message: "画布为空：请先从左侧节点库添加节点" });
      return;
    }

    const hasOut = new Set(edges.map((e) => e.source));
    const terminals = nodes.filter((n) => !hasOut.has(n.id)).map((n) => n.id);

    const frozen: Record<string, { output: Record<string, unknown>; raw: unknown }> = {};
    const runIds = new Set<string>();
    const visited = new Set<string>();

    const queue = [...terminals];
    while (queue.length) {
      const cur = queue.shift()!;
      if (visited.has(cur)) continue;
      visited.add(cur);
      const node = nodes.find((n) => n.id === cur);
      if (!node) continue;
      const d = node.data as Record<string, unknown>;
      const out = d.output as { kind?: string; value?: string; files?: unknown[] } | undefined;
      const resultText = typeof d.result === "string" && (d.result as string).trim()
        ? (d.result as string)
        : undefined;
      const hasResult =
        (out?.kind === "array" && !!out.files?.length) || !!out?.value || !!resultText;

      if (hasResult) {
        // 冻结：不再运行，也不追溯其上游
        if (out && out.kind === "array") {
          frozen[cur] = {
            output: { kind: "array", value: out.value ?? "", files: out.files ?? [] },
            raw: d.raw ?? null,
          };
        } else if (out?.value) {
          frozen[cur] = {
            output: { kind: out.kind ?? "text", value: out.value },
            raw: d.raw ?? null,
          };
        } else {
          frozen[cur] = {
            output: { kind: "text", value: resultText ?? "" },
            raw: d.raw ?? null,
          };
        }
        continue;
      }

      runIds.add(cur);
      for (const e of edges) {
        if (e.target === cur) queue.push(e.source);
      }
    }

    if (runIds.size === 0) {
      set({ message: "所有节点均已有结果，无需运行" });
      return;
    }

    const included = new Set([...Object.keys(frozen), ...runIds]);
    const subNodes = nodes.filter((n) => included.has(n.id));
    const subEdges = edges.filter(
      (e) => included.has(e.source) && included.has(e.target),
    );

    set({
      running: true,
      message: `续跑：复用 ${Object.keys(frozen).length} 个已有结果，运行其余 ${runIds.size} 个节点…`,
      nodes: nodes.map((n) =>
        included.has(n.id)
          ? {
              ...n,
              data: resetDataForRun({ ...n.data } as Record<string, unknown>) as AppNode["data"],
            }
          : n,
      ),
    });
    try {
      const runId = await api.runWorkflow(subNodes, subEdges, dryRun, undefined, useCache, frozen);
      if (wsClose) wsClose();
      wsClose = openRunSocket(runId, (evt) => get().handleEvent(evt));
    } catch (e) {
      set({ running: false, message: `运行失败：${(e as Error).message}` });
    }
  },

  startSingleRun: async (nodeId) => {
    const { running, nodes, edges, specs, dryRun, useCache } = get();
    if (running) return;
    let target = nodes.find((n) => n.id === nodeId);
    if (!target) return;
    const targetType = target.type;
    const spec = specs.find((s) => s.id === targetType);
    const td = target.data as Record<string, unknown>;
    const requiredParams = spec?.params.filter((p) => p.required) ?? [];

    // 迭代循环：对话类节点已有优化结果且用户填了建议时，
    // 先把当前优化结果放入提示词框，新一轮结果再输出到结果框
    if (spec?.features.chat_history) {
      const hint = String(td.hint ?? "").trim();
      const result = String(td.result ?? "").trim();
      if (hint && result) {
        const newData = { ...target.data, prompt: result } as AppNode["data"];
        target = { ...target, data: newData };
        set((s) => ({
          nodes: s.nodes.map((n) =>
            n.id === nodeId ? { ...n, data: { ...n.data, prompt: result } as AppNode["data"] } : n,
          ),
        }));
      }
    }

    const seeds: Record<string, string> = {};
    for (const ed of edges) {
      if (ed.target !== nodeId) continue;
      const handle = ed.targetHandle ?? "";
      const src = nodes.find((n) => n.id === ed.source);
      const sd = src?.data;
      if (!sd || sd.status !== "success") continue;
      const val =
        sd.output?.value ??
        (typeof sd.result === "string" && sd.result ? sd.result : undefined);
      if (val == null || String(val).trim() === "") continue;
      const param = spec?.params.find((p) => p.handle === handle);
      const localVal = param?.field ? td[param.field] : undefined;
      if (localVal != null && String(localVal).trim() !== "") continue;
      seeds[handle] = String(val);
    }

    const fail = (msg: string) => {
      set((s) => ({
        nodes: s.nodes.map((n) =>
          n.id === nodeId
            ? { ...n, data: { ...n.data, status: "error", error: msg } as AppNode["data"] }
            : n,
        ),
        message: `单独运行失败：${msg}`,
      }));
    };

    if (spec?.features.save_list) {
      if (Object.keys(seeds).length === 0) {
        fail("输出节点没有可用的上游结果，请先运行上游生成节点");
        return;
      }
    } else if (requiredParams.length > 0) {
      const missing = requiredParams.filter(
        (p) => String(td[p.field] ?? "").trim() === "" && !seeds[p.handle],
      );
      if (missing.length > 0) {
        fail(`前方节点或用户没有输入必填参数（${missing.map((p) => p.label).join("、")}）`);
        return;
      }
    }

    set((s) => ({
      running: true,
      message: "正在单独运行节点…",
      nodes: s.nodes.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              data: resetDataForRun({ ...n.data } as Record<string, unknown>) as AppNode["data"],
            }
          : n,
      ),
    }));
    try {
      const runId = await api.runWorkflow([target], [], dryRun, seeds, useCache);
      if (wsClose) wsClose();
      wsClose = openRunSocket(runId, (evt) => get().handleEvent(evt));
    } catch (e) {
      set({ running: false, message: `运行失败：${(e as Error).message}` });
    }
  },

  // ------------------------------------------------------------ 撤销 / 重做

  pushHistory: (immediate = false) => {
    const { nodes, edges, past } = get();
    const snap: Snapshot = structuredClone({ nodes, edges });
    if (sameAsLast(past, snap)) return;
    if (immediate) {
      set({ past: [...past, snap].slice(-MAX_UNDO), future: [] });
      return;
    }
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const { nodes, edges, past } = get();
      const s2: Snapshot = structuredClone({ nodes, edges });
      if (sameAsLast(past, s2)) return;
      set({ past: [...past, s2].slice(-MAX_UNDO), future: [] });
    }, PUSH_DEBOUNCE_MS);
  },

  undo: () => {
    const { past, future, nodes, edges } = get();
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    const cur: Snapshot = structuredClone({ nodes, edges });
    set({
      nodes: structuredClone(prev.nodes),
      edges: structuredClone(prev.edges),
      past: past.slice(0, -1),
      future: [cur, ...future].slice(0, MAX_UNDO),
    });
  },

  redo: () => {
    const { past, future, nodes, edges } = get();
    if (future.length === 0) return;
    const next = future[0];
    const cur: Snapshot = structuredClone({ nodes, edges });
    set({
      nodes: structuredClone(next.nodes),
      edges: structuredClone(next.edges),
      past: [...past, cur].slice(-MAX_UNDO),
      future: future.slice(1),
    });
  },
}));

/** 卸载清理（App unmount 时调用） */
export function closeRunSocket() {
  if (wsClose) {
    wsClose();
    wsClose = null;
  }
}
