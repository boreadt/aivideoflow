# -*- coding: utf-8 -*-
"""
==========================================================
executor.py — 通用工作流执行器
==========================================================
节点实现由 nodes/ 插件注册表提供（见 skills/node-plugin-spec/SKILL.md），
本执行器只负责图调度与上下文组装，不包含任何节点业务逻辑。

执行模型：
    1. 校验节点/连线，Kahn 拓扑排序（检测循环依赖）
    2. 按依赖层级推进，同一层级线程池并行执行
    3. 每个状态变化通过 emit(event) 事件流推给 WebSocket
    4. 节点失败后，其下游节点快速失败并给出原因

事件协议：
    {"type":"run_start"}
    {"type":"node_status","node_id","status":"queued|running|success|error",
     "progress":{"phase","text"}?, "output":{"kind","value","files"?}?,
     "raw":{...}?, "error"?}
    {"type":"run_end","status":"success|error","error"?}
    raw 为接口返回的原始 JSON（生成节点为结果查询接口的完整响应）。

参数解析规则（所有节点统一）：
    每个参数都有对应输入端口（in_*），取值优先级：
    上游连线输入 > 种子输入（单节点运行时上游此前的结果） > 节点内人工填写 > 参数默认值。
    必填性由插件 Param.required 声明（按 API 文档判断）。

dry_run=True 时插件应走模拟分支，不调用真实 API（演示/测试用）。
==========================================================
"""

import hashlib
import json
import os
import threading
from collections import deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any, Callable, Dict, List, Optional

from nodes import get_plugin
from nodes.base import NodeError, PluginContext
from runstore import cache_get, cache_put

# 同一层级并行执行的线程数上限（环境变量可调）
MAX_WORKERS = int(os.getenv("COMFYFLOW_MAX_WORKERS", "6") or "6")


class WorkflowRunner:
    """执行一个工作流，所有状态通过 emit 回调输出。"""

    def __init__(self, emit: Callable[[Dict[str, Any]], None]):
        self._emit = emit
        self._lock = threading.Lock()
        # 单节点运行时的种子输入：{端口名: 值}，来自上游节点此前运行的结果
        self._seeds: Dict[str, Any] = {}

    # ------------------------------------------------------------ 事件

    def _send(self, event: Dict[str, Any]) -> None:
        with self._lock:
            try:
                self._emit(event)
            except Exception:
                pass  # 事件通道异常不影响执行

    def _progress(self, node_id: str, phase: str, text: str) -> None:
        self._send({
            "type": "node_status",
            "node_id": node_id,
            "status": "running",
            "progress": {"phase": phase, "text": text},
        })

    def _send_frozen_success(self, node_id: str, payload: Dict[str, Any]) -> None:
        """冻结节点的成功事件：不执行，直接回传给定结果。"""
        output_evt = (payload or {}).get("output") or {}
        raw = (payload or {}).get("raw")
        evt: Dict[str, Any] = {
            "type": "node_status", "node_id": node_id,
            "status": "success", "output": output_evt,
        }
        if raw is not None:
            evt["raw"] = dict(raw, frozen=True)
        else:
            evt["raw"] = {"frozen": True}
        self._send(evt)

    # ------------------------------------------------------------ 入口

    def run(self, nodes: List[dict], edges: List[dict], dry_run: bool = False,
            seeds: Optional[Dict[str, Any]] = None,
            use_cache: bool = True,
            frozen: Optional[Dict[str, Any]] = None) -> tuple:
        """执行工作流，返回 (status, error)。

        frozen: {node_id: {"output": {...}, "raw": {...}}} —— 被冻结的节点
        不重新执行，直接用给定结果作为输出传给下游（如用户已满意的提示词优化结果）。
        """
        self._seeds = seeds or {}
        self._use_cache = use_cache and not dry_run
        self._frozen: Dict[str, Any] = frozen or {}
        status, error = "success", None
        try:
            self._execute(nodes, edges, dry_run)
        except Exception as e:
            status, error = "error", str(e)
        evt: Dict[str, Any] = {"type": "run_end", "status": status}
        if error:
            evt["error"] = error
        self._send(evt)
        return status, error

    # ------------------------------------------------------------ 图处理

    def _execute(self, nodes: List[dict], edges: List[dict], dry_run: bool) -> None:
        self._use_cache = getattr(self, "_use_cache", False)
        self._send({"type": "run_start"})

        # 节点索引
        node_map: Dict[str, dict] = {}
        for n in nodes:
            nid = str(n.get("id", "")).strip()
            ntype = str(n.get("type", "")).strip()
            if not nid or not ntype:
                raise ValueError("工作流包含非法节点（缺少 id 或 type）")
            if nid in node_map:
                raise ValueError(f"节点 id 重复：{nid}")
            node_map[nid] = n

        # 连线索引
        incoming: Dict[str, List[tuple]] = {nid: [] for nid in node_map}
        outgoing: Dict[str, List[tuple]] = {nid: [] for nid in node_map}
        for e in edges:
            src = str(e.get("source", ""))
            tgt = str(e.get("target", ""))
            if src not in node_map or tgt not in node_map:
                raise ValueError(f"连线引用了不存在的节点：{src} → {tgt}")
            sh = e.get("sourceHandle") or "out"
            th = e.get("targetHandle") or "in"
            incoming[tgt].append((src, sh, th))
            outgoing[src].append((tgt, sh, th))

        # Kahn 拓扑排序
        indeg = {nid: len(incoming[nid]) for nid in node_map}
        queue = deque(sorted(nid for nid in node_map if indeg[nid] == 0))
        order: List[str] = []
        while queue:
            nid = queue.popleft()
            order.append(nid)
            for (tgt, _, _) in outgoing[nid]:
                indeg[tgt] -= 1
                if indeg[tgt] == 0:
                    queue.append(tgt)
        if len(order) != len(node_map):
            stuck = [nid for nid in node_map if nid not in order]
            raise ValueError(f"工作流存在循环依赖，涉及节点：{', '.join(stuck)}")

        # 依赖层级（最长路径）
        level: Dict[str, int] = {nid: 0 for nid in node_map}
        for nid in order:
            for (tgt, _, _) in outgoing[nid]:
                level[tgt] = max(level[tgt], level[nid] + 1)
        by_level: Dict[int, List[str]] = {}
        for nid in node_map:
            by_level.setdefault(level[nid], []).append(nid)

        # 全部置为排队
        for nid in node_map:
            self._send({"type": "node_status", "node_id": nid, "status": "queued"})

        outputs: Dict[str, Dict[str, Any]] = {}
        outputs_lock = threading.Lock()

        # 冻结节点：预填输出（不执行，直接供下游消费）
        for nid, payload in self._frozen.items():
            if nid not in node_map:
                raise ValueError(f"冻结节点不存在：{nid}")
            plugin = get_plugin(node_map[nid].get("type", ""))
            output_evt = (payload or {}).get("output") or {}
            if output_evt.get("kind") == "array":
                outputs[nid] = {"out_items": output_evt.get("files") or output_evt.get("items") or []}
            elif plugin is not None and plugin.outputs:
                outputs[nid] = {plugin.outputs[0].handle: output_evt.get("value", "")}
            else:
                outputs[nid] = {}

        # 逐层执行，层内并行（冻结节点跳过执行，直接发成功事件）
        for lv in sorted(by_level):
            lv_ids = by_level[lv]
            for nid in lv_ids:
                if nid in self._frozen:
                    self._send_frozen_success(nid, self._frozen[nid])
            runnable = [nid for nid in lv_ids if nid not in self._frozen]
            if not runnable:
                continue
            if len(runnable) == 1:
                self._run_node(runnable[0], node_map[runnable[0]], incoming[runnable[0]],
                               outputs, outputs_lock, dry_run)
                continue
            with ThreadPoolExecutor(max_workers=min(MAX_WORKERS, len(runnable))) as pool:
                futures = {
                    pool.submit(self._run_node, nid, node_map[nid], incoming[nid],
                                outputs, outputs_lock, dry_run): nid
                    for nid in runnable
                }
                for fut in as_completed(futures):
                    try:
                        fut.result()
                    except Exception:
                        pass  # 节点错误已通过事件上报

    # ------------------------------------------------------------ 值解析

    def _resolve(self, node_id: str, handle: str, incoming: List[tuple],
                 outputs: Dict[str, Dict[str, Any]], outputs_lock: threading.Lock) -> Optional[Any]:
        """取指定输入端口的上游值；无连线时回落到种子输入（上游节点此前运行的结果）。"""
        for (src, sh, th) in incoming:
            if th == handle:
                with outputs_lock:
                    src_out = outputs.get(src) or {}
                if sh not in src_out:
                    raise NodeError(f"上游节点输出缺失（{handle}），上游可能执行失败")
                return src_out[sh]
        return self._seeds.get(handle)

    def _param(self, node_id: str, handle: str, data_key: str, data: dict,
               incoming: List[tuple], outputs: Dict[str, Dict[str, Any]],
               outputs_lock: threading.Lock, default: str = "") -> str:
        """参数取值：上游连线 > 种子 > 人工填写 > 默认值。"""
        v = self._resolve(node_id, handle, incoming, outputs, outputs_lock)
        if v is not None and str(v).strip():
            return str(v).strip()
        val = str(data.get(data_key) or "").strip()
        return val or default

    def _build_output(self, plugin, result: Dict[str, Any]) -> Dict[str, Any]:
        """按插件声明的 output_kind 组装标准化事件 output（8 类输出规范）。"""
        kind = plugin.output_kind
        if kind == "array":
            items = result.get("out_items") or result.get("out_file") or []
            output = {"kind": "array", "value": f"{len(items)} 项", "items": items}
            if items and all(isinstance(x, dict) and "url" in x for x in items):
                output["files"] = items
            return output
        handle = plugin.outputs[0].handle if plugin.outputs else ""
        value = result.get(handle, "")
        if kind == "json":
            return {"kind": "json", "value": ""}
        return {"kind": kind, "value": str(value)}

    # ------------------------------------------------------------ 节点执行

    def _run_node(self, node_id: str, node: dict, incoming: List[tuple],
                  outputs: Dict[str, Dict[str, Any]], outputs_lock: threading.Lock,
                  dry_run: bool) -> None:
        ntype = str(node.get("type", ""))
        data = node.get("data") or {}
        plugin_cls = get_plugin(ntype)

        try:
            if plugin_cls is None:
                raise NodeError(f"未知节点类型：{ntype}")
            plugin = plugin_cls()
            self._send({"type": "node_status", "node_id": node_id, "status": "running"})

            fields = {p.handle: p.field for p in plugin.params}
            defaults = {p.handle: p.default for p in plugin.params}

            def resolve(handle: str) -> Optional[Any]:
                return self._resolve(node_id, handle, incoming, outputs, outputs_lock)

            def param(handle: str, default: str = "") -> str:
                default = default or defaults.get(handle, "")
                field = fields.get(handle)
                if field:
                    return self._param(node_id, handle, field, data, incoming,
                                       outputs, outputs_lock, default)
                v = resolve(handle)
                if v is not None and str(v).strip():
                    return str(v).strip()
                return default

            ctx = PluginContext(
                dry_run=dry_run,
                resolve=resolve,
                param=param,
                progress=lambda phase, text: self._progress(node_id, phase, text),
                data=data,
            )

            # 结果缓存：dry_run、关闭缓存或插件声明不可缓存时跳过；命中则复用上次结果（省 API 费用）
            cache_key: Optional[str] = None
            if self._use_cache and getattr(plugin, "cacheable", True):
                eff = {p.handle: param(p.handle) for p in plugin.params}
                cache_key = hashlib.sha1(
                    json.dumps({"type": ntype, "params": eff},
                               ensure_ascii=False, sort_keys=True).encode("utf-8")
                ).hexdigest()
                cached = cache_get(ntype, cache_key)
                if cached is not None:
                    output_evt = cached.get("output") or {}
                    raw_c = cached.get("raw")
                    # 优先恢复完整输出字典（多端口节点如 out_video + out_url）
                    result = cached.get("result")
                    if result is None:
                        # 兼容旧缓存文件：按事件载荷重建
                        if output_evt.get("kind") == "array":
                            result = {"out_items": output_evt.get("files") or output_evt.get("items") or []}
                        elif plugin.outputs:
                            result = {plugin.outputs[0].handle: output_evt.get("value", "")}
                        else:
                            result = {}
                    with outputs_lock:
                        outputs[node_id] = result
                    evt_c: Dict[str, Any] = {
                        "type": "node_status", "node_id": node_id,
                        "status": "success", "output": output_evt,
                    }
                    evt_c["raw"] = dict(raw_c or {}, cached=True)
                    self._send(evt_c)
                    return

            result, raw = plugin.run(ctx)

            with outputs_lock:
                outputs[node_id] = result

            # 组装成功事件（8 类输出规范，由插件声明的 output_kind 决定）
            output = self._build_output(plugin, result)
            evt: Dict[str, Any] = {
                "type": "node_status", "node_id": node_id,
                "status": "success", "output": output,
            }
            if raw is not None:
                evt["raw"] = raw
            self._send(evt)

            # 写入结果缓存（保存完整输出字典，含 out_url 等多端口）
            if cache_key is not None:
                cache_put(ntype, cache_key, output, raw, result)
        except NodeError as e:
            evt_err: Dict[str, Any] = {
                "type": "node_status", "node_id": node_id,
                "status": "error", "error": str(e),
            }
            # 失败时也回传接口原始 JSON（如有），前端 result 折叠区可见
            if getattr(e, "raw", None) is not None:
                evt_err["raw"] = e.raw
            self._send(evt_err)
            raise
        except Exception as e:
            self._send({"type": "node_status", "node_id": node_id, "status": "error",
                        "error": f"{type(e).__name__}: {e}"})
            raise
