# -*- coding: utf-8 -*-
"""
==========================================================
main.py — ComfyFlow 后端：REST API + WebSocket 运行状态流
==========================================================
运行方式（在 comfyflow/server 目录下）：
    ..\\.venv\\Scripts\\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000

构建前端后（comfyflow/web/dist 存在），本服务同时托管前端页面。
运行历史持久化在 comfyflow/runs/（事件 JSONL + 索引 + 结果缓存）。
==========================================================
"""

import asyncio
import time
import queue
import sys
import threading
import uuid
from pathlib import Path
from typing import Dict, Optional

# 无论从哪个目录启动，都保证能找到本目录下的模块
sys.path.insert(0, str(Path(__file__).resolve().parent))

from fastapi import FastAPI, File, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import executor as ex
import runstore
import store
from nodes import all_specs

app = FastAPI(title="ComfyFlow API", version="0.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ================================================================
#  运行句柄注册表（内存）+ 运行历史（磁盘 runs/）
# ================================================================

class RunHandle:
    def __init__(self) -> None:
        self.q: "queue.Queue[dict]" = queue.Queue()
        self.arrived = threading.Event()  # 事件驱动唤醒 WS drain（零轮询）
        self.done = False
        self.store: Optional[runstore.RunStore] = None


RUNS: Dict[str, RunHandle] = {}


def _emit_maker(h: RunHandle):
    def emit(evt: dict) -> None:
        h.q.put(evt)
        h.arrived.set()
        if h.store is not None:
            try:
                h.store.append_event(evt)
            except Exception:
                pass  # 落盘失败不影响执行
    return emit


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "app": "comfyflow", "version": "0.2.0"}


@app.get("/api/nodes")
def node_specs() -> dict:
    """全部节点插件的元数据（前端据此零改动自动渲染）。"""
    return {"nodes": all_specs()}


class RunRequest(BaseModel):
    nodes: list
    edges: list
    dry_run: bool = False
    # 单节点运行时的种子输入：{端口名: 值}，来自上游节点此前运行的结果
    inputs: Optional[dict] = None
    # 结果缓存：同参数重复运行直接复用上次结果（默认开）
    use_cache: bool = True
    # 冻结节点：{node_id: {output, raw}} —— 不重新执行，直接复用给定结果传给下游
    frozen: Optional[dict] = None


@app.post("/api/run")
def run_workflow(req: RunRequest) -> dict:
    """接收工作流图，后台线程执行，返回 run_id 供 WebSocket 订阅。"""
    run_id = uuid.uuid4().hex[:12]
    h = RunHandle()
    h.store = runstore.RunStore(run_id, len(req.nodes), req.dry_run)
    RUNS[run_id] = h
    # 防止内存注册表无限增长：超过 64 个时清理最旧的一半（磁盘历史不受影响）
    if len(RUNS) > 64:
        for k in list(RUNS.keys())[:-32]:
            RUNS.pop(k, None)

    def work() -> None:
        runner = ex.WorkflowRunner(_emit_maker(h))
        try:
            status, error = runner.run(
                req.nodes, req.edges, req.dry_run, req.inputs, req.use_cache, req.frozen)
        except Exception as e:  # 兜底：执行器本身异常
            status, error = "error", str(e)
            h.q.put({"type": "run_end", "status": "error", "error": str(e)})
            h.arrived.set()
        finally:
            if h.store is not None:
                try:
                    h.store.finish(status, error)
                except Exception:
                    pass
            h.done = True
            h.arrived.set()

    t = threading.Thread(target=work, daemon=True)
    t.start()
    return {"run_id": run_id}


@app.websocket("/ws/run/{run_id}")
async def ws_run(ws: WebSocket, run_id: str) -> None:
    """订阅一次运行的状态事件流；运行已结束时支持磁盘历史重放。"""
    await ws.accept()
    h = RUNS.get(run_id)

    if h is None:
        # 历史重放：窗口重开/服务重启后仍能拿到完整事件流
        events = runstore.read_events(run_id)
        try:
            if not events:
                await ws.send_json({"type": "error", "error": f"未知 run_id：{run_id}"})
            else:
                for evt in events:
                    await ws.send_json(evt)
            await ws.close()
        except WebSocketDisconnect:
            pass  # 客户端重放中途断开：忽略
        except Exception:
            pass  # 重放通道异常不影响其他功能
        return

    try:
        while True:
            drained = False
            while True:
                try:
                    evt = h.q.get_nowait()
                except queue.Empty:
                    break
                drained = True
                await ws.send_json(evt)
            if h.done and not drained:
                break
            if not drained:
                # 事件驱动等待（线程 Event + 超时兜底），替代固定 150ms 轮询
                await asyncio.to_thread(h.arrived.wait, 5)
                h.arrived.clear()
    except WebSocketDisconnect:
        return  # 客户端断开：执行线程继续，事件仍落盘
    try:
        await ws.close()  # 运行结束：主动发送干净关闭帧
    except Exception:
        pass  # 连接已关闭时发送关闭帧会抛 WebSocketDisconnect，忽略即可


# ================================================================
#  运行历史
# ================================================================

@app.get("/api/runs")
def runs_list() -> dict:
    return {"runs": runstore.list_runs()}


@app.get("/api/runs/{run_id}")
def runs_detail(run_id: str) -> dict:
    meta = runstore.get_run(run_id)
    if meta is None:
        raise HTTPException(status_code=404, detail=f"运行记录 '{run_id}' 不存在")
    return {"run": meta, "events": runstore.read_events(run_id)}


@app.delete("/api/runs/{run_id}")
def runs_delete(run_id: str) -> dict:
    if not runstore.delete_run(run_id):
        raise HTTPException(status_code=404, detail=f"运行记录 '{run_id}' 不存在")
    return {"ok": True}


# ================================================================
#  工作流存取
# ================================================================

class SaveRequest(BaseModel):
    name: str
    graph: dict
    overwrite: bool = False


@app.post("/api/workflow/save")
def wf_save(req: SaveRequest) -> dict:
    try:
        return store.save(req.name, req.graph, req.overwrite)
    except FileExistsError as e:
        raise HTTPException(status_code=409, detail=str(e))


@app.get("/api/workflow/list")
def wf_list() -> dict:
    return {"workflows": store.list_workflows()}


@app.get("/api/workflow/{name}")
def wf_load(name: str) -> dict:
    try:
        return {"name": name, "graph": store.load(name)}
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail=f"工作流 '{name}' 不存在")


@app.delete("/api/workflow/{name}")
def wf_delete(name: str) -> dict:
    if not store.delete(name):
        raise HTTPException(status_code=404, detail=f"工作流 '{name}' 不存在")
    return {"ok": True}


# ================================================================
#  本地下载目录托管（输出节点保存的文件）
# ================================================================

DOWNLOADS_DIR = Path(__file__).resolve().parent.parent / "downloads"
DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/downloads", StaticFiles(directory=str(DOWNLOADS_DIR)), name="downloads")


# ================================================================
#  本地上传（本地导入节点把文件传到 uploads/ 目录）
# ================================================================

UPLOADS_DIR = Path(__file__).resolve().parent.parent / "uploads"
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads")


@app.post("/api/upload")
async def upload_file(file: UploadFile = File(...)) -> dict:
    """接收 multipart 上传的图片/视频，保存到 uploads/ 并返回可访问 URL。
    扩展名与内容类型识别 kind：image / video。"""
    ALLOWED_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".mp4", ".mov", ".webm", ".m4v"}
    ALLOWED_CT = ("image/", "video/")
    name = file.filename or "upload"
    ext = Path(name).suffix.lower()
    ct = (file.content_type or "").lower()
    if ext not in ALLOWED_EXT or not ct.startswith(ALLOWED_CT):
        raise HTTPException(status_code=400, detail=f"不支持的文件：{name}（{ct}）")
    kind = "video" if ct.startswith("video/") else "image"
    fname = f"{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}{ext}"
    dest = UPLOADS_DIR / fname
    size = 0
    try:
        with dest.open("wb") as f:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                f.write(chunk)
                size += len(chunk)
    finally:
        await file.close()
    return {
        "name": fname,
        "size": size,
        "kind": kind,
        "url": f"/uploads/{fname}",
    }


# ================================================================
#  静态托管（前端构建产物存在时）
# ================================================================

WEB_DIST = Path(__file__).resolve().parent.parent / "web" / "dist"
if WEB_DIST.exists():
    app.mount("/", StaticFiles(directory=str(WEB_DIST), html=True), name="web")
