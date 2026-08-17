import type { AppEdge, AppNode, GraphPayload, RunEvent } from "./types";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let detail = "";
    try {
      const body = await res.json();
      detail = body?.detail || "";
    } catch {
      /* ignore */
    }
    throw new Error(detail || `请求失败（HTTP ${res.status}）`);
  }
  return (await res.json()) as T;
}

export interface WorkflowMeta {
  name: string;
  saved_at: string;
  nodes: number;
  edges: number;
}

/** 提交工作流执行，返回 run_id（状态经 WebSocket 订阅）。
 *  inputs 为单节点运行时的种子输入：{端口名: 值}，取上游节点此前运行的结果。
 *  useCache 结果缓存：同参数重复运行直接复用上次结果（默认开）。 */
export async function runWorkflow(
  nodes: AppNode[],
  edges: AppEdge[],
  dryRun = false,
  inputs?: Record<string, string>,
  useCache = true,
  frozen?: Record<string, { output: Record<string, unknown>; raw: unknown }>,
): Promise<string> {
  const payload = {
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.type,
      data: n.data,
      position: n.position,
    })),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? null,
      targetHandle: e.targetHandle ?? null,
    })),
    dry_run: dryRun,
    inputs: inputs ?? {},
    use_cache: useCache,
    frozen: frozen ?? {},
  };
  const data = await request<{ run_id: string }>("/api/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return data.run_id;
}

export async function saveWorkflow(
  name: string,
  graph: GraphPayload,
  overwrite = false,
): Promise<void> {
  await request("/api/workflow/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, graph, overwrite }),
  });
}

export async function listWorkflows(): Promise<{ workflows: WorkflowMeta[] }> {
  return request("/api/workflow/list");
}

export async function loadWorkflow(name: string): Promise<GraphPayload> {
  const data = await request<{ graph: GraphPayload }>(
    `/api/workflow/${encodeURIComponent(name)}`,
  );
  return data.graph;
}

export async function deleteWorkflow(name: string): Promise<void> {
  await request(`/api/workflow/${encodeURIComponent(name)}`, {
    method: "DELETE",
  });
}

// ---------------- 运行历史 ----------------

export interface RunMeta {
  run_id: string;
  created: string;
  finished: string;
  status: string;
  dry_run: boolean;
  node_count: number;
  error?: string | null;
}

export async function listRuns(): Promise<{ runs: RunMeta[] }> {
  return request("/api/runs");
}

export async function getRun(runId: string): Promise<{ run: RunMeta; events: RunEvent[] }> {
  return request(`/api/runs/${encodeURIComponent(runId)}`);
}

export async function deleteRun(runId: string): Promise<void> {
  await request(`/api/runs/${encodeURIComponent(runId)}`, { method: "DELETE" });
}
