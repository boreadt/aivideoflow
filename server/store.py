# -*- coding: utf-8 -*-
"""
==========================================================
store.py — 工作流 JSON 文件存取（comfyflow/workflows/*.json）
==========================================================
"""

import json
import re
import time
from pathlib import Path
from typing import Any, Dict, List

WORKFLOWS_DIR = Path(__file__).resolve().parent.parent / "workflows"


def _ensure_dir() -> None:
    WORKFLOWS_DIR.mkdir(parents=True, exist_ok=True)


def _safe_name(name: str) -> str:
    name = re.sub(r'[\\/:*?"<>|\s]+', "_", str(name).strip())
    name = name.strip("._")
    return name or "workflow"


def _path(name: str) -> Path:
    return WORKFLOWS_DIR / f"{_safe_name(name)}.json"


def save(name: str, graph: Dict[str, Any], overwrite: bool = False) -> Dict[str, Any]:
    """保存工作流。已存在且不允许覆盖时抛 FileExistsError。"""
    _ensure_dir()
    p = _path(name)
    if p.exists() and not overwrite:
        raise FileExistsError(f"工作流 '{name}' 已存在")
    doc = {
        "name": name,
        "saved_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "graph": graph,
    }
    p.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"name": name, "file": p.name}


def list_workflows() -> List[Dict[str, Any]]:
    """返回按修改时间倒序的工作流摘要列表。"""
    _ensure_dir()
    out: List[Dict[str, Any]] = []
    for p in WORKFLOWS_DIR.glob("*.json"):
        try:
            doc = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        graph = doc.get("graph") or {}
        out.append({
            "name": doc.get("name") or p.stem,
            "saved_at": doc.get("saved_at", ""),
            "modified": p.stat().st_mtime,
            "nodes": len(graph.get("nodes") or []),
            "edges": len(graph.get("edges") or []),
        })
    out.sort(key=lambda x: -(x.get("modified") or 0))
    return out


def load(name: str) -> Dict[str, Any]:
    """读取工作流图。不存在时抛 FileNotFoundError。"""
    p = _path(name)
    if not p.exists():
        raise FileNotFoundError(f"工作流 '{name}' 不存在")
    doc = json.loads(p.read_text(encoding="utf-8"))
    return doc.get("graph") or {"nodes": [], "edges": []}


def delete(name: str) -> bool:
    p = _path(name)
    if not p.exists():
        return False
    p.unlink()
    return True
