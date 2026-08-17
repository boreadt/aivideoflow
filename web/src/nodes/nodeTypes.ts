import type { AppNode } from "../types";
import type { NodeSpec } from "../spec";

export function uid(prefix = "n"): string {
  return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** 按插件规格创建节点（默认值取自 spec，新增插件自动生效） */
export function createNode(
  type: string,
  position: { x: number; y: number },
  specs: NodeSpec[],
): AppNode {
  const spec = specs.find((s) => s.id === type);
  const data: Record<string, unknown> = { status: "idle" };
  if (spec) {
    for (const p of spec.params) {
      if (p.field) data[p.field] = p.default ?? "";
    }
    if (spec.features.stream_text) data.result = "";
    if (spec.features.chat_history) data.history = [];
    if (spec.features.save_list) data.saved = [];
  }
  return {
    id: uid(),
    type,
    position,
    // 只允许按住标题栏（node-header）拖动节点，节点体内可自由选中/复制文本
    dragHandle: ".node-shell",
    data: data as AppNode["data"],
  };
}
