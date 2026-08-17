# -*- coding: utf-8 -*-
"""
==========================================================
提示词优化节点插件 —— 完全自包含（黑盒）
==========================================================
只 import：标准库 + requests + nodes.base 固定接口。
本文件内含：DeepSeek 接口地址、密钥读取、流式请求与 SSE 解析、
系统提示词（含教程文件加载）。不依赖任何其他项目模块。
==========================================================
"""

import json
import os
import time
from pathlib import Path

import requests

from nodes.base import NodeError, NodePlugin, Param, PluginContext, Port, register

BASE_URL = "https://api.deepseek.com/chat/completions"
MODEL = "deepseek-v4-pro"
DEFAULT_API_KEY = "sk-bc862aba978a423283e537b597eecc51"

# 教程文件与 server/ 同层（server/nodes/../video_prompt_tutorial.txt）
TUTORIAL_PATH = Path(__file__).resolve().parent.parent / "video_prompt_tutorial.txt"

FALLBACK_SYSTEM_PROMPT = (
    "你是一名专业的AI视频编辑导演。请把用户输入的提示词优化为专业、具体、"
    "可拍摄的视频生成提示词。只输出优化后的纯提示词文本，不要任何解释、"
    "前言或后缀。输出使用中文。"
)


# ---- 镜头参数（选项与逐项说明，来自「镜头参数」规范） ----
CAMERA_PARAMS = [
    ("in_scene", "景别", ["极远景", "远景", "中景", "中近景", "特写", "大特写"], {
        "极远景": "人在画面中如蚂蚁般渺小，强调环境宏大与孤独感",
        "远景": "看清全身动作，适合舞蹈、奔跑等肢体展示",
        "中景": "膝盖以上构图，最接近日常对话距离，叙事感强",
        "中近景": "胸部以上，清晰呈现表情和上半身手部动作",
        "特写": "整张脸占满画面，强烈传递愤怒、悲伤等情绪",
        "大特写": "只聚焦眼睛或嘴唇，营造极度压迫或性感氛围",
    }),
    ("in_focal", "焦距", ["超广角(14-20mm)", "广角(24-35mm)", "标准(50mm)", "中长焦(85mm)", "长焦(135-200mm)"], {
        "超广角(14-20mm)": "画面边缘明显拉伸畸变，空间纵深感极强，适合狭小空间或宏大建筑",
        "广角(24-35mm)": "容纳更多背景信息，轻微透视感，适合环境人像",
        "标准(50mm)": "最接近人眼真实透视，画面平淡自然无变形",
        "中长焦(85mm)": "轻微压缩背景，人物面部立体显瘦，背景虚化柔美",
        "长焦(135-200mm)": "背景被极度压缩如同贴在主体上，产生强烈压迫或偷拍感",
    }),
    ("in_aperture", "光圈/景深", ["大光圈/浅景深(f/1.4)", "小光圈/深景深(f/8)"], {
        "大光圈/浅景深(f/1.4)": "焦点前后极度模糊，背景化为梦幻光斑，主体如刀刻般突出，适合人像和商品特写",
        "小光圈/深景深(f/8)": "从近处到远处全部清晰锐利，适合风景、建筑、大合影等需要全面清晰的场景",
    }),
    ("in_lens", "镜头种类", ["变形宽银幕", "微距", "鱼眼"], {
        "变形宽银幕": "产生椭圆形焦外光斑和水平拉丝炫光，呈现电影质感",
        "微距": "极近距离拍摄，可呈现昆虫绒毛、水珠纹理等肉眼难见的微观细节",
        "鱼眼": "画面呈圆形或严重桶形畸变，产生幽默搞笑或极限运动夸张效果",
    }),
    ("in_angle", "机位角度", ["平视", "俯拍", "仰拍", "过肩镜头", "荷兰角(歪斜)"], {
        "平视": "与角色眼睛同高，传递中立、客观、不带情绪的旁观视角",
        "俯拍": "从上往下拍，使人物显得渺小、无助、被掌控",
        "仰拍": "从下往上拍，使人物显得高大、威严、具有压迫感",
        "过肩镜头": "越过前景人物肩膀拍摄对话，制造偷听般的真实临场感",
        "荷兰角(歪斜)": "画面水平线刻意倾斜，制造不安、疯狂、醉态或惊悚紧张氛围",
    }),
    ("in_camera_move", "摄影机运动", ["固定/三脚架", "手持摇晃", "稳定器跟拍", "推轨推移", "环绕旋转", "无人机航拍"], {
        "固定/三脚架": "摄像机静止不动，营造安静、庄重、压抑的凝视感",
        "手持摇晃": "画面轻微自然晃动，增强纪实感、临场紧张感，战争片常用",
        "稳定器跟拍": "极度丝滑的跟拍，适合主角行走或追逐长镜头",
        "推轨推移": "镜头缓缓靠近或远离主体，带动观众情绪递进变化",
        "环绕旋转": "摄像机围绕主体360度旋转，全方位展示动感场景",
        "无人机航拍": "高空大范围移动，展现广阔地貌，营造史诗级视觉冲击",
    }),
    ("in_motion_blur", "动态模糊", ["电影级拖影", "无拖影(定格)", "长曝光拖尾"], {
        "电影级拖影": "符合人眼日常观察习惯，动作过渡顺滑流畅，适合打斗和奔跑",
        "无拖影(定格)": "每一帧极致清晰锐利，类似摆拍海报或子弹时间效果",
        "长曝光拖尾": "静止物体清晰，移动物体拉成光流线条，适合车水马龙、瀑布流水",
    }),
    ("in_color_temp", "色温/色调", ["暖色调(3200K)", "冷色调(5600K)", "橙青色调"], {
        "暖色调(3200K)": "画面偏黄橙，传递温馨、怀旧、浪漫或沙漠燥热感",
        "冷色调(5600K)": "画面偏蓝青，传递阴冷、忧郁、科幻冰冷或绝望感",
        "橙青色调": "肤色偏橙黄、背景偏青蓝，色彩对比强烈，视觉冲击力极高",
    }),
    ("in_filter", "滤镜效果", ["黑柔滤镜", "偏振镜", "星光滤镜"], {
        "黑柔滤镜": "高光边缘晕开柔和光晕，皮肤瑕疵被掩盖，自带朦胧仙气与复古胶片感",
        "偏振镜": "消除水面、玻璃等非金属表面的反光，使蓝天更饱和浓郁",
        "星光滤镜": "路灯、钻石等点光源发出十字或星形光芒，适合夜景和璀璨场景",
    }),
    ("in_focus", "对焦方式", ["固定焦点", "跟焦(焦点切换)"], {
        "固定焦点": "整段镜头清晰范围保持不变，画面稳定如一",
        "跟焦(焦点切换)": "镜头焦点从前景物体平滑切换到后景主体，通过虚实转换引导观众视线",
    }),
]


def _camera_params() -> list:
    return [Param(handle, handle, label, "select", default="", options=opts,
                  option_hints=hints, group="镜头参数")
            for (handle, label, opts, hints) in CAMERA_PARAMS]


def _api_key() -> str:
    return os.getenv("DEEPSEEK_API_KEY", DEFAULT_API_KEY)


def _build_system_prompt() -> str:
    try:
        tutorial = TUTORIAL_PATH.read_text(encoding="utf-8")
    except Exception:
        tutorial = ""
    if not tutorial.strip():
        return FALLBACK_SYSTEM_PROMPT
    return "你是一名专业的AI视频编辑导演。\n\n" \
        "你必须严格按照以下教程来优化用户输入的视频生成提示词：\n\n" \
        f"{tutorial}\n\n" \
        "严格要求：\n" \
        "1. 你是导演，不是解说员 — 只输出优化后的提示词文本，不要任何解释、前言、后缀\n" \
        "2. 严格按教程中的最佳实践编写，使用影视专业术语\n" \
        "3. 如果用户提供优化建议，严格按建议调整\n" \
        "4. 直接输出纯提示词文本，没有任何多余内容\n" \
        "5. 输出使用中文\n" \
        "6. 用户提示词或优化建议中如有与后边附加的『镜头参数要求』相冲突的表述，" \
        "一律以用户提示词和优化建议为准，镜头参数要求仅作辅助参考"


def _clean_history(history) -> list:
    """过滤对话历史：只保留 user/assistant 且 content 为字符串的条目，截断最近 20 条。"""
    if not isinstance(history, list):
        return []
    cleaned = []
    for m in history:
        if not isinstance(m, dict):
            continue
        role = m.get("role")
        content = m.get("content")
        if role in ("user", "assistant") and isinstance(content, str) and content.strip():
            cleaned.append({"role": role, "content": content})
    return cleaned[-20:]


def _build_user_msg(prompt: str, hint: str, camera_specs: list) -> str:
    """构造发给模型的用户消息：提示词 +（可选）优化建议，末尾追加镜头参数要求。
    首次与多轮对话每一轮的用户 message 都会携带当前选中的镜头参数。"""
    if hint.strip():
        user_msg = "输入提示词:\n" + prompt + "\n\n优化建议: " + hint
    else:
        user_msg = prompt
    if camera_specs:
        user_msg = user_msg + "\n\n镜头参数要求: " + "；".join(camera_specs)
    return user_msg


def _stream_chunks(prompt: str, hint: str, history: list, camera_specs: list):
    """流式请求（带对话历史，类 DeepSeek 网页端多轮对话），逐块产出文本。"""
    key = _api_key()
    user_msg = _build_user_msg(prompt, hint, camera_specs)
    messages = [
        {"role": "system", "content": _build_system_prompt()},
    ] + history + [
        {"role": "user", "content": user_msg},
    ]
    payload = {
        "model": MODEL,
        "messages": messages,
        "stream": True,
        "thinking": {"type": "enabled"},
        "reasoning_effort": "high",
    }
    resp = requests.post(
        BASE_URL,
        headers={
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
        },
        json=payload,
        timeout=(30, 300),
        stream=True,
    )
    resp.raise_for_status()
    try:
        for line in resp.iter_lines(decode_unicode=True):
            if not line or not line.startswith("data: "):
                continue
            data_str = line[6:]
            if data_str.strip() == "[DONE]":
                break
            try:
                obj = json.loads(data_str)
            except json.JSONDecodeError:
                continue
            choices = obj.get("choices") or []
            if not choices:
                continue
            delta = choices[0].get("delta") or {}
            content = delta.get("content", "")
            if content:
                yield content
    finally:
        resp.close()


@register
class PromptNode(NodePlugin):
    id = "prompt"
    name = "提示词优化 · DeepSeek"
    color = "#10b981"
    group = "优化"
    desc = "粗提示词 → 专业提示词"
    params = [
        Param("in_prompt", "prompt", "提示词", "textarea", required=True, rows=3,
              placeholder="输入原始提示词，或从上游节点连线输入…"),
        Param("in_hint", "hint", "建议", "input",
              placeholder="可选：希望如何调整（如：更电影感）"),
    ] + _camera_params()
    outputs = [Port("out_text", "text", "优化文本")]
    output_kind = "text"
    features = {"stream_text": True, "result_box": True, "chat_history": True}
    # 含对话历史，每次结果都依赖上下文，不能走结果缓存
    cacheable = False

    def run(self, ctx: PluginContext):
        prompt = ctx.param("in_prompt")
        hint = ctx.param("in_hint")
        if not prompt.strip():
            raise NodeError("提示词为空")

        # 对话历史：节点 data.history（user/assistant 交替），带上前几轮上下文
        history = _clean_history(ctx.data.get("history"))
        # 已选择的镜头参数：首次与多轮优化建议的每一轮末尾都要附上（并发给模型）
        camera_specs = []
        for (handle, label, _opts, _hints) in CAMERA_PARAMS:
            v = ctx.param(handle)
            if v and v.strip():
                camera_specs.append(f"{label}={v}")
        user_msg = _build_user_msg(prompt, hint, camera_specs)
        new_history = history + [{"role": "user", "content": user_msg}]

        if ctx.dry_run:
            parts = ["（DryRun 演示）已优化提示词：", prompt.strip()[:80]]
            for c in parts:
                ctx.progress("stream", c)
                time.sleep(0.6)
            text = "".join(parts)
            new_history = new_history + [{"role": "assistant", "content": text}]
            return {"out_text": text}, {
                "model": MODEL, "dry_run": True, "text": text,
                "history": new_history,
            }

        full = ""
        chunks = 0
        for chunk in _stream_chunks(prompt, hint, history, camera_specs):
            full += chunk
            chunks += 1
            ctx.progress("stream", chunk)
        if not full.strip():
            raise NodeError("DeepSeek 返回为空", {"model": MODEL, "chunks": chunks, "text": ""})
        new_history = new_history + [{"role": "assistant", "content": full}]
        return {"out_text": full}, {
            "model": MODEL,
            "chunks": chunks,
            "output_length": len(full),
            "text": full,
            "history": new_history,
        }