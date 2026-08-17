import type { Edge, Node } from "@xyflow/react";

/** 节点运行状态 */
export type RunStatus = "idle" | "queued" | "running" | "success" | "error";

/** 输出数据类型（8 类输出规范，与后端 nodes/base.py OUTPUT_KINDS 一致） */
export type NodeKind =
  | "text"
  | "video"
  | "image"
  | "json"
  | "string"
  | "number"
  | "binary"
  | "array"
  | "file"; // file 为旧历史记录兼容

/** 输出节点保存到本地的文件信息 */
export interface SavedFile {
  kind: "video" | "image";
  name: string;
  /** 前端可访问的地址（/downloads/xxx） */
  url: string;
  /** 本地磁盘绝对路径 */
  path: string;
  size: number;
}

/** 本地导入节点上传到服务器的文件信息 */
export interface ImportedItem {
  kind: "video" | "image";
  name: string;
  /** 前端可访问地址（/uploads/xxx） */
  url: string;
  size: number;
}

export interface NodeOutput {
  kind: NodeKind;
  value: string;
  /** 输出节点的已保存文件列表 */
  files?: SavedFile[];
}

export interface ProgressInfo {
  phase: string;
  text: string;
}

/** 对话历史条目（提示词优化节点的多轮迭代上下文） */
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export type BaseNodeData = {
  status: RunStatus;
  progress?: ProgressInfo;
  output?: NodeOutput;
  error?: string;
  /** 接口返回的原始 JSON（result 折叠区展示） */
  raw?: Record<string, unknown>;
  /** 节点窗口尺寸（右下角拖拽缩放后写入） */
  width?: number;
  height?: number;
};

/** 节点类型 id 由后端插件注册表决定（开放字符串，便于插件扩展） */
export type AppNodeType = string;

/** 节点数据：基础字段 + 插件参数字段（field 名即键）+ 特化字段 */
export type AppNodeData = BaseNodeData & {
  /** 提示词优化节点流式文本 */
  result?: string;
  /** 输出保存节点已保存文件列表 */
  saved?: SavedFile[];
  /** 提示词优化节点对话历史（多轮迭代上下文，类 DeepSeek 网页端） */
  history?: ChatMessage[];
  [key: string]: unknown;
};

export type AppNode = Node<AppNodeData>;
export type AppEdge = Edge;

export interface GraphPayload {
  nodes: AppNode[];
  edges: AppEdge[];
}

/** WebSocket 运行状态事件 */
export interface RunEvent {
  type: "run_start" | "run_end" | "node_status" | "error";
  node_id?: string;
  status?: RunStatus;
  progress?: ProgressInfo;
  output?: NodeOutput;
  raw?: Record<string, unknown>;
  error?: string;
  run_id?: string;
}
