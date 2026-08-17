# -*- coding: utf-8 -*-
"""
==========================================================
MiniMax H3 视频生成节点插件 —— 完全自包含（黑盒）
==========================================================
只 import：标准库 + requests + nodes.base 固定接口。
本文件内含：接口地址、密钥读取、提交请求（首尾帧/参考图/视频/音频等全部参数）、
结果查询轮询（自适应间隔）、结果网址提取（data.result）。不依赖任何其他项目模块。
==========================================================
"""

import os
import time

import requests

from nodes.base import DRY_VIDEO_URL, NodeError, NodePlugin, Param, Port, register

SUBMIT_URL = "https://api.wuyinkeji.com/api/async/video_minimax_h3"
DETAIL_URL = "https://api.wuyinkeji.com/api/async/detail"
DEFAULT_API_KEY = "HkXFx3Ud7fwklq0swsbueLiP2g"
TIMEOUT = 30
STATUS_LABELS = {0: "排队中", 1: "生成中", 2: "成功", 3: "失败"}


def _api_key() -> str:
    return os.getenv("WUYINKEJI_API_KEY", DEFAULT_API_KEY)


def _headers() -> dict:
    return {"Authorization": _api_key(), "Content-Type": "application/json"}


def _as_json(resp) -> dict:
    try:
        return resp.json()
    except ValueError:
        raise NodeError(f"响应不是有效 JSON：{resp.text[:200]}")


def _submit(payload: dict) -> dict:
    resp = requests.post(
        SUBMIT_URL, params={"key": _api_key()}, headers=_headers(),
        json=payload, timeout=TIMEOUT,
    )
    resp.raise_for_status()
    return _as_json(resp)


def _query(task_id: str) -> dict:
    resp = requests.get(
        DETAIL_URL, params={"key": _api_key(), "id": task_id},
        headers=_headers(), timeout=TIMEOUT,
    )
    resp.raise_for_status()
    return _as_json(resp)


def _extract_video_url(detail: dict):
    """从结果查询响应提取视频网址。data.result 可能是字符串或字符串数组（取第一个 http 项）。"""
    data = detail.get("data") or {}
    for key in ("result", "video_url", "url", "videoUrl", "result_url", "file_url"):
        value = data.get(key)
        if isinstance(value, str) and value.startswith("http"):
            return value
        if isinstance(value, (list, tuple)) and value:
            first = value[0]
            if isinstance(first, str) and first.startswith("http"):
                return first
    return None


@register
class MiniMaxNode(NodePlugin):
    id = "minimax"
    name = "视频生成 · MiniMax H3"
    color = "#f59e0b"
    group = "生成"
    desc = "提示词 → MiniMax 视频"
    params = [
        Param("in_prompt", "prompt", "提示词", "textarea", required=True, rows=3,
              placeholder="输入视频提示词，或从上游节点连线输入…"),
        Param("in_ratio", "ratio", "比例", "select", default="adaptive",
              options=["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]),
        Param("in_duration", "duration", "时长(秒)", "select", default="5",
              options=[str(i) for i in range(4, 16)]),
        Param("in_resolution", "resolution", "分辨率", "select", default="2K",
              options=["2K", "768P"]),
        Param("in_first_frame", "first_frame", "首帧图", "input",
              placeholder="首帧图 URL（最多 1 张）"),
        Param("in_last_frame", "last_frame", "尾帧图", "input",
              placeholder="尾帧图 URL（最多 1 张）"),
        Param("in_images", "images", "参考图", "input",
              placeholder="参考图片 URL（最多 9 张，英文逗号分隔）"),
        Param("in_videos", "videos", "参考视频", "input",
              placeholder="参考视频 URL（最多 3 个，英文逗号分隔）"),
        Param("in_audios", "audios", "参考音频", "input",
              placeholder="参考音频 URL（最多 3 个，英文逗号分隔）"),
    ]
    outputs = [
        Port("out_video", "video", "视频"),
        Port("out_url", "text", "URL"),  # string 类网址输出，可接 MiniMax 首帧/尾帧等文本参数
    ]
    output_kind = "video"

    def run(self, ctx):
        prompt = ctx.param("in_prompt")
        if not prompt.strip():
            raise NodeError("提示词为空")

        if ctx.dry_run:
            ctx.progress("submit", "（DryRun）提交 MiniMax 任务…")
            time.sleep(1.2)
            ctx.progress("poll", "（DryRun）生成中…")
            time.sleep(1.8)
            return {"out_video": DRY_VIDEO_URL, "out_url": DRY_VIDEO_URL}, {"dry_run": True, "video_url": DRY_VIDEO_URL}

        payload = {
            "prompt": prompt,
            "ratio": ctx.param("in_ratio"),
            "duration": ctx.param("in_duration"),
            "resolution": ctx.param("in_resolution"),
        }
        if ctx.param("in_first_frame"):
            payload["first_frame"] = ctx.param("in_first_frame")
        if ctx.param("in_last_frame"):
            payload["last_frame"] = ctx.param("in_last_frame")
        if ctx.param("in_images"):
            payload["images"] = ctx.param("in_images")
        if ctx.param("in_videos"):
            payload["videos"] = ctx.param("in_videos")
        if ctx.param("in_audios"):
            payload["audios"] = ctx.param("in_audios")

        resp = _submit(payload)
        if resp.get("code") != 200:
            raise NodeError(f"提交失败：{resp.get("msg", "未知错误")}", resp)
        task_id = (resp.get("data") or {}).get("id")
        if not task_id:
            raise NodeError("提交成功但未返回任务 id", resp)
        ctx.progress("submit", f"已提交 MiniMax 任务 {task_id}")

        # 自适应轮询：前 3 次 5s，之后 10s
        final = None
        last_detail = None
        for i in range(60):
            detail = _query(task_id)
            last_detail = detail
            status = (detail.get("data") or {}).get("status")
            ctx.progress("poll", f"任务状态：{STATUS_LABELS.get(status, f'未知({status})')}")
            if status in (2, 3):
                final = detail
                break
            time.sleep(5 if i < 3 else 10)
        if final is None:
            raise NodeError("轮询超时（约 10 分钟）", last_detail)
        status = (final.get("data") or {}).get("status")
        if status != 2:
            raise NodeError(f"生成失败（{STATUS_LABELS.get(status, status)}）：{str(final.get("msg", ""))[:120]}", final)
        url = _extract_video_url(final)
        if not url:
            raise NodeError("生成完成但无法提取视频地址", final)
        return {"out_video": url, "out_url": url}, final