# -*- coding: utf-8 -*-
"""
==========================================================
runstore.py — 运行历史与结果缓存持久化（comfyflow/runs/ 目录）
==========================================================
- 每次运行：runs/<run_id>.jsonl 追加式事件流 + index.json 摘要索引
  （窗口关闭/服务重启后仍可查看、重放、回填，防止付费生成结果丢失）
- 结果缓存：runs/cache/<type>_<sha1>.json 存 {output, raw}，
  同参数重复运行直接命中缓存，不再调用付费 API
==========================================================
"""

import json
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

RUNS_DIR = Path(__file__).resolve().parent.parent / "runs"
CACHE_DIR = RUNS_DIR / "cache"
INDEX_PATH = RUNS_DIR / "index.json"
MAX_INDEX = 200

_index_lock = threading.Lock()


def _ensure_dirs() -> None:
    RUNS_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)


def _read_index() -> Dict[str, dict]:
    _ensure_dirs()
    try:
        return json.loads(INDEX_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _write_index(idx: Dict[str, dict]) -> None:
    with _index_lock:
        _ensure_dirs()
        # 裁剪最旧记录，防止索引无限增长
        while len(idx) > MAX_INDEX:
            oldest = min(idx, key=lambda k: idx[k].get("created_ts", 0))
            idx.pop(oldest, None)
        INDEX_PATH.write_text(
            json.dumps(idx, ensure_ascii=False, indent=2), encoding="utf-8")


class RunStore:
    """一次运行的落盘句柄：事件 JSONL 追加 + 索引摘要。"""

    def __init__(self, run_id: str, node_count: int, dry_run: bool):
        _ensure_dirs()
        self.run_id = run_id
        self.path = RUNS_DIR / f"{run_id}.jsonl"
        self.lock = threading.Lock()
        self.created = time.strftime("%Y-%m-%d %H:%M:%S")
        self.created_ts = time.time()
        self.status = "running"
        self.dry_run = dry_run
        self.node_count = node_count
        self.error: Optional[str] = None
        self.finished = ""
        self._update_index()

    def append_event(self, evt: dict) -> None:
        with self.lock:
            with open(self.path, "a", encoding="utf-8") as f:
                f.write(json.dumps(evt, ensure_ascii=False) + "\n")

    def finish(self, status: str, error: Optional[str] = None) -> None:
        self.status = status
        self.error = error
        self.finished = time.strftime("%Y-%m-%d %H:%M:%S")
        self._update_index()

    def _update_index(self) -> None:
        idx = _read_index()
        idx[self.run_id] = {
            "run_id": self.run_id,
            "created": self.created,
            "created_ts": self.created_ts,
            "finished": self.finished,
            "status": self.status,
            "dry_run": self.dry_run,
            "node_count": self.node_count,
            "error": self.error,
        }
        _write_index(idx)


# ---------------------------------------------------------------- 历史读取

def read_events(run_id: str) -> List[dict]:
    _ensure_dirs()
    path = RUNS_DIR / f"{run_id}.jsonl"
    if not path.exists():
        return []
    events: List[dict] = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                events.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return events


def list_runs() -> List[dict]:
    items = list(_read_index().values())
    items.sort(key=lambda x: -(x.get("created_ts") or 0))
    return items


def get_run(run_id: str) -> Optional[dict]:
    return _read_index().get(run_id)


def delete_run(run_id: str) -> bool:
    _ensure_dirs()
    path = RUNS_DIR / f"{run_id}.jsonl"
    removed = False
    if path.exists():
        path.unlink()
        removed = True
    idx = _read_index()
    if run_id in idx:
        idx.pop(run_id, None)
        _write_index(idx)
        removed = True
    return removed


# ---------------------------------------------------------------- 结果缓存

def cache_get(node_type: str, key: str) -> Optional[dict]:
    _ensure_dirs()
    path = CACHE_DIR / f"{node_type}_{key}.json"
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def cache_put(node_type: str, key: str, output: dict, raw: Optional[dict],
              result: Optional[dict] = None) -> None:
    _ensure_dirs()
    path = CACHE_DIR / f"{node_type}_{key}.json"
    with _index_lock:
        path.write_text(
            json.dumps({"output": output, "raw": raw, "result": result},
                       ensure_ascii=False),
            encoding="utf-8",
        )
