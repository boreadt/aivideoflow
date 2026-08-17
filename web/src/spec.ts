/**
 * 节点插件元数据（由后端 GET /api/nodes 提供）。
 * 前端所有节点渲染/节点库/端口校验均由此驱动 —— 后端加新插件无需改前端。
 */

export interface ParamSpec {
  handle: string;
  field: string;
  label: string;
  widget: "textarea" | "input" | "select" | "chips" | "none";
  kind: "text" | "video" | "image";
  required: boolean;
  default: string;
  options?: string[];
  /** 选项 → 说明映射：悬停下拉选项时显示提示 */
  option_hints?: Record<string, string>;
  /** 参数分组名（前端折叠展示；空 = 不分组） */
  group?: string;
  rows?: number;
  placeholder?: string;
}

export interface OutputSpec {
  handle: string;
  kind: string;
  label: string;
}

export interface NodeSpec {
  id: string;
  name: string;
  color: string;
  group: string;
  desc: string;
  params: ParamSpec[];
  outputs: OutputSpec[];
  output_kind:
    | "text"
    | "video"
    | "image"
    | "json"
    | "string"
    | "number"
    | "binary"
    | "array"
    | "file"; // file 为旧历史记录兼容
  features: Partial<Record<"stream_text" | "result_box" | "save_list" | "chat_history" | "local_import" | "import_list", boolean>>;
}

/** 镜头参数（与后端 prompt/firstframe 插件保持一致，含逐项说明） */
const CAMERA_PARAMS_PROMPT: ParamSpec[] = [
  { handle: "in_scene", field: "in_scene", label: "景别", widget: "select", kind: "text", required: false, default: "", group: "镜头参数",
    options: ["极远景", "远景", "中景", "中近景", "特写", "大特写"],
    option_hints: {
      "极远景": "人在画面中如蚂蚁般渺小，强调环境宏大与孤独感",
      "远景": "看清全身动作，适合舞蹈、奔跑等肢体展示",
      "中景": "膝盖以上构图，最接近日常对话距离，叙事感强",
      "中近景": "胸部以上，清晰呈现表情和上半身手部动作",
      "特写": "整张脸占满画面，强烈传递愤怒、悲伤等情绪",
      "大特写": "只聚焦眼睛或嘴唇，营造极度压迫或性感氛围",
    } },
  { handle: "in_focal", field: "in_focal", label: "焦距", widget: "select", kind: "text", required: false, default: "", group: "镜头参数",
    options: ["超广角(14-20mm)", "广角(24-35mm)", "标准(50mm)", "中长焦(85mm)", "长焦(135-200mm)"],
    option_hints: {
      "超广角(14-20mm)": "画面边缘明显拉伸畸变，空间纵深感极强，适合狭小空间或宏大建筑",
      "广角(24-35mm)": "容纳更多背景信息，轻微透视感，适合环境人像",
      "标准(50mm)": "最接近人眼真实透视，画面平淡自然无变形",
      "中长焦(85mm)": "轻微压缩背景，人物面部立体显瘦，背景虚化柔美",
      "长焦(135-200mm)": "背景被极度压缩如同贴在主体上，产生强烈压迫或偷拍感",
    } },
  { handle: "in_aperture", field: "in_aperture", label: "光圈/景深", widget: "select", kind: "text", required: false, default: "", group: "镜头参数",
    options: ["大光圈/浅景深(f/1.4)", "小光圈/深景深(f/8)"],
    option_hints: {
      "大光圈/浅景深(f/1.4)": "焦点前后极度模糊，背景化为梦幻光斑，主体如刀刻般突出，适合人像和商品特写",
      "小光圈/深景深(f/8)": "从近处到远处全部清晰锐利，适合风景、建筑、大合影等需要全面清晰的场景",
    } },
  { handle: "in_lens", field: "in_lens", label: "镜头种类", widget: "select", kind: "text", required: false, default: "", group: "镜头参数",
    options: ["变形宽银幕", "微距", "鱼眼"],
    option_hints: {
      "变形宽银幕": "产生椭圆形焦外光斑和水平拉丝炫光，呈现电影质感",
      "微距": "极近距离拍摄，可呈现昆虫绒毛、水珠纹理等肉眼难见的微观细节",
      "鱼眼": "画面呈圆形或严重桶形畸变，产生幽默搞笑或极限运动夸张效果",
    } },
  { handle: "in_angle", field: "in_angle", label: "机位角度", widget: "select", kind: "text", required: false, default: "", group: "镜头参数",
    options: ["平视", "俯拍", "仰拍", "过肩镜头", "荷兰角(歪斜)"],
    option_hints: {
      "平视": "与角色眼睛同高，传递中立、客观、不带情绪的旁观视角",
      "俯拍": "从上往下拍，使人物显得渺小、无助、被掌控",
      "仰拍": "从下往上拍，使人物显得高大、威严、具有压迫感",
      "过肩镜头": "越过前景人物肩膀拍摄对话，制造偷听般的真实临场感",
      "荷兰角(歪斜)": "画面水平线刻意倾斜，制造不安、疯狂、醉态或惊悚紧张氛围",
    } },
  { handle: "in_camera_move", field: "in_camera_move", label: "摄影机运动", widget: "select", kind: "text", required: false, default: "", group: "镜头参数",
    options: ["固定/三脚架", "手持摇晃", "稳定器跟拍", "推轨推移", "环绕旋转", "无人机航拍"],
    option_hints: {
      "固定/三脚架": "摄像机静止不动，营造安静、庄重、压抑的凝视感",
      "手持摇晃": "画面轻微自然晃动，增强纪实感、临场紧张感，战争片常用",
      "稳定器跟拍": "极度丝滑的跟拍，适合主角行走或追逐长镜头",
      "推轨推移": "镜头缓缓靠近或远离主体，带动观众情绪递进变化",
      "环绕旋转": "摄像机围绕主体360度旋转，全方位展示动感场景",
      "无人机航拍": "高空大范围移动，展现广阔地貌，营造史诗级视觉冲击",
    } },
  { handle: "in_motion_blur", field: "in_motion_blur", label: "动态模糊", widget: "select", kind: "text", required: false, default: "", group: "镜头参数",
    options: ["电影级拖影", "无拖影(定格)", "长曝光拖尾"],
    option_hints: {
      "电影级拖影": "符合人眼日常观察习惯，动作过渡顺滑流畅，适合打斗和奔跑",
      "无拖影(定格)": "每一帧极致清晰锐利，类似摆拍海报或子弹时间效果",
      "长曝光拖尾": "静止物体清晰，移动物体拉成光流线条，适合车水马龙、瀑布流水",
    } },
  { handle: "in_color_temp", field: "in_color_temp", label: "色温/色调", widget: "select", kind: "text", required: false, default: "", group: "镜头参数",
    options: ["暖色调(3200K)", "冷色调(5600K)", "橙青色调"],
    option_hints: {
      "暖色调(3200K)": "画面偏黄橙，传递温馨、怀旧、浪漫或沙漠燥热感",
      "冷色调(5600K)": "画面偏蓝青，传递阴冷、忧郁、科幻冰冷或绝望感",
      "橙青色调": "肤色偏橙黄、背景偏青蓝，色彩对比强烈，视觉冲击力极高",
    } },
  { handle: "in_filter", field: "in_filter", label: "滤镜效果", widget: "select", kind: "text", required: false, default: "", group: "镜头参数",
    options: ["黑柔滤镜", "偏振镜", "星光滤镜"],
    option_hints: {
      "黑柔滤镜": "高光边缘晕开柔和光晕，皮肤瑕疵被掩盖，自带朦胧仙气与复古胶片感",
      "偏振镜": "消除水面、玻璃等非金属表面的反光，使蓝天更饱和浓郁",
      "星光滤镜": "路灯、钻石等点光源发出十字或星形光芒，适合夜景和璀璨场景",
    } },
  { handle: "in_focus", field: "in_focus", label: "对焦方式", widget: "select", kind: "text", required: false, default: "", group: "镜头参数",
    options: ["固定焦点", "跟焦(焦点切换)"],
    option_hints: {
      "固定焦点": "整段镜头清晰范围保持不变，画面稳定如一",
      "跟焦(焦点切换)": "镜头焦点从前景物体平滑切换到后景主体，通过虚实转换引导观众视线",
    } },
];

/** 首帧节点：画幅比例已删，且不包含摄影机运动（prompt 节点保留） */
const CAMERA_PARAMS_FIRSTFRAME: ParamSpec[] =
  CAMERA_PARAMS_PROMPT.filter((p) => p.handle !== "in_camera_move");

/** 后端不可达时的内置兜底定义（与后端插件保持同步） */
export const FALLBACK_SPECS: NodeSpec[] = [
  {
    id: "sora2",
    name: "视频生成 · Sora2",
    color: "#06b6d4",
    group: "生成",
    desc: "提示词 → AI 视频",
    params: [
      { handle: "in_prompt", field: "prompt", label: "提示词", widget: "textarea", kind: "text", required: true, default: "", rows: 4, placeholder: "输入视频提示词，或从上游节点连线输入…" },
      { handle: "in_aspect", field: "aspectRatio", label: "画面比例", widget: "select", kind: "text", required: false, default: "9:16", options: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9", "9:21"] },
      { handle: "in_duration", field: "duration", label: "时长(秒)", widget: "select", kind: "text", required: false, default: "12", options: ["4", "8", "12"] },
      { handle: "in_size", field: "size", label: "画质", widget: "select", kind: "text", required: false, default: "large", options: ["large", "medium", "small"] },
    ],
    outputs: [
      { handle: "out_video", kind: "video", label: "视频" },
      { handle: "out_url", kind: "text", label: "URL" },
    ],
    output_kind: "video",
    features: {},
  },
  {
    id: "google_omni",
    name: "视频生成 · Google Omni",
    color: "#22c55e",
    group: "生成",
    desc: "提示词 → AI 视频",
    params: [
      { handle: "in_prompt", field: "prompt", label: "提示词", widget: "textarea", kind: "text", required: true, default: "", rows: 4, placeholder: "输入视频提示词，或从上游节点连线输入…" },
      { handle: "in_size", field: "size", label: "画质", widget: "select", kind: "text", required: false, default: "1280x720", options: ["1280x720", "720x1280", "1920x1080", "1080x1920"] },
      { handle: "in_duration", field: "duration", label: "时长(秒)", widget: "select", kind: "text", required: false, default: "10", options: ["4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15"] },
      { handle: "in_images", field: "images", label: "参考图", widget: "input", kind: "text", required: false, default: "", placeholder: "参考图 URL（最多 1 张）" },
      { handle: "in_video", field: "video", label: "参考视频", widget: "input", kind: "text", required: false, default: "", placeholder: "参考视频 URL（最多 1 个）" },
    ],
    outputs: [
      { handle: "out_video", kind: "video", label: "视频" },
      { handle: "out_url", kind: "text", label: "URL" },
    ],
    output_kind: "video",
    features: {},
  },
  {
    id: "gptimage",
    name: "图片生成 · GPTImage",
    color: "#8b5cf6",
    group: "生成",
    desc: "提示词 → AI 图片",
    params: [
      { handle: "in_prompt", field: "prompt", label: "提示词", widget: "textarea", kind: "text", required: true, default: "", rows: 4, placeholder: "输入图片提示词，或从上游节点连线输入…" },
      { handle: "in_size", field: "size", label: "输出尺寸", widget: "select", kind: "text", required: false, default: "auto", options: ["auto", "1:1", "3:2", "2:3", "16:9", "9:16", "4:3", "3:4", "21:9", "9:21"] },
    ],
    outputs: [
      { handle: "out_image", kind: "image", label: "图片" },
      { handle: "out_url", kind: "text", label: "URL" },
    ],
    output_kind: "image",
    features: {},
  },
  {
    id: "minimax",
    name: "视频生成 · MiniMax H3",
    color: "#f59e0b",
    group: "生成",
    desc: "提示词 → MiniMax 视频",
    params: [
      { handle: "in_prompt", field: "prompt", label: "提示词", widget: "textarea", kind: "text", required: true, default: "", rows: 3, placeholder: "输入视频提示词，或从上游节点连线输入…" },
      { handle: "in_ratio", field: "ratio", label: "比例", widget: "select", kind: "text", required: false, default: "adaptive", options: ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] },
      { handle: "in_duration", field: "duration", label: "时长(秒)", widget: "select", kind: "text", required: false, default: "5", options: ["4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15"] },
      { handle: "in_resolution", field: "resolution", label: "分辨率", widget: "select", kind: "text", required: false, default: "2K", options: ["2K", "768P"] },
      { handle: "in_first_frame", field: "first_frame", label: "首帧图", widget: "input", kind: "text", required: false, default: "", placeholder: "首帧图 URL（最多 1 张）" },
      { handle: "in_last_frame", field: "last_frame", label: "尾帧图", widget: "input", kind: "text", required: false, default: "", placeholder: "尾帧图 URL（最多 1 张）" },
      { handle: "in_images", field: "images", label: "参考图", widget: "input", kind: "text", required: false, default: "", placeholder: "参考图片 URL（最多 9 张，英文逗号分隔）" },
      { handle: "in_videos", field: "videos", label: "参考视频", widget: "input", kind: "text", required: false, default: "", placeholder: "参考视频 URL（最多 3 个，英文逗号分隔）" },
      { handle: "in_audios", field: "audios", label: "参考音频", widget: "input", kind: "text", required: false, default: "", placeholder: "参考音频 URL（最多 3 个，英文逗号分隔）" },
    ],
    outputs: [
      { handle: "out_video", kind: "video", label: "视频" },
      { handle: "out_url", kind: "text", label: "URL" },
    ],
    output_kind: "video",
    features: {},
  },
  {
    id: "wan",
    name: "视频生成 · Wan 3.0",
    color: "#a855f7",
    group: "生成",
    desc: "提示词 → Wan 3.0 视频",
    params: [
      { handle: "in_prompt", field: "prompt", label: "提示词", widget: "textarea", kind: "text", required: true, default: "", rows: 3, placeholder: "输入视频提示词，或从上游节点连线输入…" },
      { handle: "in_ratio", field: "ratio", label: "比例", widget: "select", kind: "text", required: false, default: "16:9", options: ["16:9", "9:16"] },
      { handle: "in_duration", field: "duration", label: "时长(秒)", widget: "select", kind: "text", required: false, default: "5", options: ["4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "25", "26", "27", "28", "29", "30"] },
      { handle: "in_generate_audio", field: "generate_audio", label: "生成音频", widget: "select", kind: "text", required: false, default: "true", options: ["true", "false"] },
      { handle: "in_first_frame", field: "first_frame", label: "首帧图", widget: "input", kind: "text", required: false, default: "", placeholder: "首帧图 URL（最多 1 张）" },
      { handle: "in_last_frame", field: "last_frame", label: "尾帧图", widget: "input", kind: "text", required: false, default: "", placeholder: "尾帧图 URL（最多 1 张）" },
      { handle: "in_images", field: "images", label: "参考图", widget: "input", kind: "text", required: false, default: "", placeholder: "参考图片 URL（最多 10 张，英文逗号分隔）" },
      { handle: "in_videos", field: "videos", label: "参考视频", widget: "input", kind: "text", required: false, default: "", placeholder: "参考视频 URL（最多 5 个，英文逗号分隔）" },
      { handle: "in_audios", field: "audios", label: "参考音频", widget: "input", kind: "text", required: false, default: "", placeholder: "参考音频 URL（最多 5 个，英文逗号分隔）" },
    ],
    outputs: [
      { handle: "out_video", kind: "video", label: "视频" },
      { handle: "out_url", kind: "text", label: "URL" },
    ],
    output_kind: "video",
    features: {},
  },
  {
    id: "prompt",
    name: "提示词优化 · DeepSeek",
    color: "#10b981",
    group: "优化",
    desc: "粗提示词 → 专业提示词",
    params: [
      { handle: "in_prompt", field: "prompt", label: "提示词", widget: "textarea", kind: "text", required: true, default: "", rows: 3, placeholder: "输入原始提示词，或从上游节点连线输入…" },
      { handle: "in_hint", field: "hint", label: "建议", widget: "input", kind: "text", required: false, default: "", placeholder: "可选：希望如何调整（如：更电影感）" },
      ...CAMERA_PARAMS_PROMPT,
    ],
    outputs: [{ handle: "out_text", kind: "text", label: "优化文本" }],
    output_kind: "text",
    features: { stream_text: true, result_box: true, chat_history: true },
  },
  {
    id: "firstframe",
    name: "首帧生成 · DeepSeek",
    color: "#38bdf8",
    group: "优化",
    desc: "视频描述 → 首帧图像提示词",
    params: [
      { handle: "in_prompt", field: "prompt", label: "提示词", widget: "textarea", kind: "text", required: true, default: "", rows: 3, placeholder: "输入视频场景描述，或从上游节点连线输入…" },
      { handle: "in_hint", field: "hint", label: "建议", widget: "input", kind: "text", required: false, default: "", placeholder: "可选：希望如何调整首帧（如：留出向右运动空间）" },
      ...CAMERA_PARAMS_FIRSTFRAME,
    ],
    outputs: [{ handle: "out_text", kind: "text", label: "首帧提示词" }],
    output_kind: "text",
    features: { stream_text: true, result_box: true, chat_history: true },
  },
  {
    id: "local_import",
    name: "本地导入 · 图片/视频",
    color: "#f472b6",
    group: "输入",
    desc: "从本地导入图片/视频作为节点输出",
    params: [],
    outputs: [
      { handle: "out_image", kind: "image", label: "图片" },
      { handle: "out_video", kind: "video", label: "视频" },
    ],
    output_kind: "array",
    features: { local_import: true, import_list: true },
  },
  {
    id: "save",
    name: "输出保存 · 本地",
    color: "#e879f9",
    group: "输出",
    desc: "下载生成的视频/图片并展示",
    params: [
      { handle: "in_video", field: "", label: "视频", widget: "none", kind: "video", required: false, default: "" },
      { handle: "in_image", field: "", label: "图片", widget: "none", kind: "image", required: false, default: "" },
    ],
    outputs: [],
    output_kind: "array",
    features: { save_list: true },
  },
];

/** 拉取后端节点元数据；失败时抛出（调用方回退 FALLBACK_SPECS） */
export async function fetchSpecs(): Promise<NodeSpec[]> {
  const res = await fetch("/api/nodes");
  if (!res.ok) throw new Error(`获取节点定义失败（HTTP ${res.status}）`);
  const data = (await res.json()) as { nodes?: NodeSpec[] };
  if (!Array.isArray(data.nodes) || data.nodes.length === 0) {
    throw new Error("节点定义为空");
  }
  return data.nodes;
}
