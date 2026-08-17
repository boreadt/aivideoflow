# -*- coding: utf-8 -*-
"""
==========================================================
输出保存节点插件 —— 完全自包含（黑盒）
==========================================================
只 import：标准库 + requests + nodes.base 固定接口。
本文件内含：媒体下载落盘、扩展名识别、本地地址回传。
把上游节点输出的 data.result 网址下载到 comfyflow/downloads/ 目录，
并通过框架挂载的 /downloads 路由回显给前端预览。不依赖任何其他项目模块。
==========================================================
"""

import os
import time
import uuid
from pathlib import Path
from urllib.parse import urlparse

import requests

from nodes.base import DOWNLOADS_URL_PREFIX, NodeError, NodePlugin, Param, register

# 下载目录：comfyflow/downloads/（与 main.py 的 /downloads 静态挂载对应）
DOWNLOADS_DIR = Path(__file__).resolve().parent.parent.parent / "downloads"

EXT_BY_KIND = {"video": ".mp4", "image": ".png"}
EXT_SET = {".mp4", ".mov", ".webm", ".m4v", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}
CT_MAP = {
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/webm": ".webm",
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/bmp": ".bmp",
}


def _guess_ext(url: str, content_type: str, kind: str) -> str:
    # 1) 优先 Content-Type
    ct = (content_type or "").split(";")[0].strip().lower()
    if ct in CT_MAP:
        return CT_MAP[ct]
    # 2) 其次 URL 路径后缀
    path = urlparse(url).path
    ext = os.path.splitext(path)[1].lower()
    if ext in EXT_SET:
        return ext
    # 3) 按类型兜底
    return EXT_BY_KIND.get(kind, ".bin")


def _download_file(url: str, kind: str, timeout=(30, 300)) -> dict:
    """下载远程媒体到本地，返回 {name,size,path,url}（url 为前端可访问的相对地址）。"""
    DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)
    resp = requests.get(url, stream=True, timeout=timeout)
    resp.raise_for_status()
    ext = _guess_ext(url, resp.headers.get("Content-Type", ""), kind)
    name = f"{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}{ext}"
    path = DOWNLOADS_DIR / name
    size = 0
    try:
        with open(path, "wb") as f:
            for chunk in resp.iter_content(chunk_size=64 * 1024):
                if chunk:
                    f.write(chunk)
                    size += len(chunk)
    finally:
        resp.close()
    return {
        "name": name,
        "size": size,
        "path": str(path),
        "url": f"{DOWNLOADS_URL_PREFIX}/{name}",
    }


@register
class SaveOutputNode(NodePlugin):
    id = "save"
    name = "输出保存 · 本地"
    color = "#e879f9"
    group = "输出"
    desc = "下载生成的视频/图片并展示"
    params = [
        Param("in_video", "", "视频", "none", kind="video"),
        Param("in_image", "", "图片", "none", kind="image"),
    ]
    outputs = []
    output_kind = "array"
    features = {"save_list": True}

    def run(self, ctx):
        items = []
        video_url = ctx.resolve("in_video")
        if video_url:
            items.append(("video", video_url))
        image_url = ctx.resolve("in_image")
        if image_url:
            items.append(("image", image_url))
        if not items:
            raise NodeError("输出节点未连接任何上游视频/图片结果")

        saved = []
        for kind, url in items:
            if ctx.dry_run:
                # 演示模式不实际下载，直接引用上游网址以便预览
                saved.append({
                    "kind": kind,
                    "name": "（DryRun）未实际保存",
                    "url": url,
                    "path": "",
                    "size": 0,
                })
                continue
            label = "视频" if kind == "video" else "图片"
            ctx.progress("download", f"下载{label}：{str(url)[:60]}…")
            try:
                info = _download_file(str(url), kind)
            except Exception as e:
                raise NodeError(f"下载{label}失败：{type(e).__name__}: {e}")
            saved.append({
                "kind": kind,
                "name": info["name"],
                "url": info["url"],
                "path": info["path"],
                "size": info["size"],
            })
            ctx.progress("download",
                         f"{label}已保存：{info["name"]}（{info["size"] / 1024:.1f} KB）")
        return {"out_items": saved}, {"files": saved}