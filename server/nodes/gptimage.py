# -*- coding: utf-8 -*-
"""
==========================================================
GPTImage 图片生成节点插件 —— 完全自包含（黑盒）
==========================================================
只 import：标准库 + requests + nodes.base 固定接口。
本文件内含：接口地址、密钥读取、提交请求、结果查询轮询（自适应间隔）、
结果网址提取（data.result，字符串或数组）。不依赖任何其他项目模块。
==========================================================
"""

import os
import time

import requests

from nodes.base import DRY_IMAGE_URL, NodeError, NodePlugin, Param, Port, register

SUBMIT_URL = "https://api.wuyinkeji.com/api/async/image_gpt"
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


def _extract_image_url(detail: dict):
    data = detail.get("data") or {}
    for key in ("result", "image_url", "url", "imageUrl", "result_url", "file_url"):
        value = data.get(key)
        if isinstance(value, str) and value.startswith("http"):
            return value
    for key in ("result", "images"):
        value = data.get(key)
        if isinstance(value, (list, tuple)) and value:
            first = value[0]
            if isinstance(first, str) and first.startswith("http"):
                return first
    return None


@register
class GptImageNode(NodePlugin):
    id = "gptimage"
    name = "图片生成 · GPTImage"
    color = "#8b5cf6"
    group = "生成"
    desc = "提示词 → AI 图片"
    params = [
        Param("in_prompt", "prompt", "提示词", "textarea", required=True, rows=4,
              placeholder="输入图片提示词，或从上游节点连线输入…"),
        Param("in_size", "size", "输出尺寸", "select", default="auto",
              options=["auto", "1:1", "3:2", "2:3", "16:9", "9:16", "4:3", "3:4", "21:9", "9:21"]),
    ]
    outputs = [
        Port("out_image", "image", "图片"),
        Port("out_url", "text", "URL"),  # string 类网址输出，可接 MiniMax 首帧/尾帧等文本参数
    ]
    output_kind = "image"

    def run(self, ctx):
        prompt = ctx.param("in_prompt")
        if not prompt.strip():
            raise NodeError("提示词为空")

        if ctx.dry_run:
            ctx.progress("submit", "（DryRun）提交任务…")
            time.sleep(1.0)
            ctx.progress("poll", "（DryRun）生成中…")
            time.sleep(1.4)
            return {"out_image": DRY_IMAGE_URL, "out_url": DRY_IMAGE_URL}, {"dry_run": True, "image_url": DRY_IMAGE_URL}

        payload = {
            "prompt": prompt,
            "size": ctx.param("in_size"),
        }
        resp = _submit(payload)
        if resp.get("code") != 200:
            raise NodeError(f"提交失败：{resp.get("msg", "未知错误")}", resp)
        image_id = (resp.get("data") or {}).get("id")
        if not image_id:
            raise NodeError("提交成功但未返回图片 id", resp)
        ctx.progress("submit", f"已提交任务 {image_id}")

        # 自适应轮询：前 3 次 4s，之后 8s
        final = None
        last_detail = None
        for i in range(60):
            detail = _query(image_id)
            last_detail = detail
            status = (detail.get("data") or {}).get("status")
            ctx.progress("poll", f"任务状态：{STATUS_LABELS.get(status, f'未知({status})')}")
            if status in (2, 3):
                final = detail
                break
            time.sleep(4 if i < 3 else 8)
        if final is None:
            raise NodeError("轮询超时（约 8 分钟）", last_detail)
        status = (final.get("data") or {}).get("status")
        if status != 2:
            raise NodeError(f"生成失败（{STATUS_LABELS.get(status, status)}）：{str(final.get("msg", ""))[:120]}", final)
        url = _extract_image_url(final)
        if not url:
            raise NodeError("生成完成但无法提取图片地址", final)
        return {"out_image": url, "out_url": url}, final