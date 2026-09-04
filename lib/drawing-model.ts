// Phase 4.1 绘图工具 —— 纯数据模型（clean-room，宿主无关）。
//
// 本模块是「绘图」的唯一数据真源，供两个渲染器消费：
//   - @katana/ofc 订单流图（Canvas2D，见 packages/ofc/src/drawings.ts）
//   - price-chart 的 lightweight-charts ISeriesPrimitive（见 lib/drawings-primitive.ts）
//
// 关键决策：锚点一律用**归一化的 `time`+`price` 坐标**（与 K 线/足迹 bar 同量纲：
// time = UTC 秒，price = 原始价格）。两个渲染器各自把 time/price 映射到自己的像素空间，
// 模型层不做任何像素换算——因此 JSON round-trip 是可验证的确定性，而像素只是渲染细节。
//
// 本模块纯数据：无 React、无 Canvas、无颜色。所有确定性逻辑配 vitest 单测。

export const DRAWINGS_SCHEMA_VERSION = 1

export type DrawingType = 'marker' | 'trendline' | 'horizontal' | 'executionArrow'

/** 单个锚点：time = UTC 秒（与 Candle.time / FootprintBar.time 同量纲），price = 原始价格。 */
export type DrawingAnchor = {
  time: number
  price: number
}

export type Drawing = {
  /** 稳定唯一 id（宿主生成，导入导出时透传）。 */
  id: string
  type: DrawingType
  /** trendline 恰为 2 个锚点（起点/终点）；marker/horizontal/executionArrow 恰为 1 个锚点。 */
  anchors: DrawingAnchor[]
  /** 可选标注文案（marker / executionArrow 渲染在标记旁）。 */
  label?: string
  /** 创建时间（UTC 秒），导入导出时透传。 */
  createdAt: number
}

/** JSON 文件外层包装：schemaVersion 保证跨版本可探测拒绝。 */
export type DrawingsFile = {
  schemaVersion: number
  drawings: Drawing[]
}

const DRAWING_TYPES: readonly DrawingType[] = ['marker', 'trendline', 'horizontal', 'executionArrow']

/** 各类型期望的锚点数量：trendline=2，其余=1。 */
const ANCHOR_COUNT: Record<DrawingType, number> = {
  marker: 1,
  trendline: 2,
  horizontal: 1,
  executionArrow: 1,
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function isValidAnchor(v: unknown): v is DrawingAnchor {
  if (!isPlainObject(v)) return false
  return isFiniteNumber(v.time) && v.time >= 0 && isFiniteNumber(v.price) && v.price > 0
}

/** 校验单个 Drawing：结构 + 类型集合 + 锚点数量/坐标合法性。 */
export function validateDrawing(v: unknown): v is Drawing {
  if (!isPlainObject(v)) return false
  if (typeof v.id !== 'string' || v.id.length === 0) return false
  if (typeof v.type !== 'string' || !DRAWING_TYPES.includes(v.type as DrawingType)) return false
  const type = v.type as DrawingType
  if (!Array.isArray(v.anchors)) return false
  if (v.anchors.length !== ANCHOR_COUNT[type]) return false
  if (!v.anchors.every(isValidAnchor)) return false
  if (v.label !== undefined && typeof v.label !== 'string') return false
  if (!isFiniteNumber(v.createdAt)) return false
  return true
}

/** 校验一组 Drawing。 */
export function validateDrawings(v: unknown): v is Drawing[] {
  return Array.isArray(v) && v.every(validateDrawing)
}

/** 生成稳定唯一 id：优先 crypto.randomUUID，兜底随机串（Node 测试环境亦可用）。 */
export function newDrawingId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } }
  if (typeof g.crypto?.randomUUID === 'function') return g.crypto.randomUUID()
  return `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}

/**
 * 便捷构造：为宿主组件放置锚点时创建 Drawing。
 * @param type 工具类型
 * @param anchors 锚点（trendline 传 2 个，其余传 1 个）；坐标必须是真实数据映射而来（证据链：不凭空捏造）
 * @param label 可选标注
 * @param id 可选显式 id（测试/回放用），缺省自动生成
 */
export function createDrawing(type: DrawingType, anchors: DrawingAnchor[], label?: string, id?: string): Drawing {
  const expected = ANCHOR_COUNT[type]
  if (anchors.length !== expected) {
    throw new Error(`createDrawing: ${type} 需要 ${expected} 个锚点，实际 ${anchors.length}`)
  }
  for (const a of anchors) {
    if (!isValidAnchor(a)) {
      // isValidAnchor 是类型守卫，而 a 已声明为 DrawingAnchor——守卫的 false 分支会把 a 收窄成
      // never（TS 的别名条件收窄连 `const ok = isValidAnchor(a)` 也会追踪）。运行时这里却可能
      // 拿到坏数据，所以 cast 回 DrawingAnchor 只为拼错误消息，不代表值合法。
      const bad = a as DrawingAnchor
      throw new Error(`createDrawing: 锚点非法 time=${bad.time} price=${bad.price}`)
    }
  }
  return {
    id: id ?? newDrawingId(),
    type,
    anchors: anchors.map((a) => ({ time: a.time, price: a.price })),
    label,
    createdAt: Date.now() / 1000,
  }
}

/** 序列化为一串带 schemaVersion 的 JSON（写入 localStorage / 导出文件的统一形态）。 */
export function serializeDrawings(drawings: readonly Drawing[]): string {
  if (!validateDrawings(drawings)) {
    throw new Error('serializeDrawings: 数据不合法，拒绝序列化')
  }
  const file: DrawingsFile = { schemaVersion: DRAWINGS_SCHEMA_VERSION, drawings: drawings as Drawing[] }
  return JSON.stringify(file)
}

/**
 * 解析 + 校验：非法 JSON / schema 版本不匹配 / 结构不合法都会抛错（调用方捕获后按空处理）。
 * 版本策略：当前版本严格相等才接受——未来的格式升级必须显式迁移，不允许静默读错位数据。
 */
export function parseDrawings(json: string): Drawing[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new Error('parseDrawings: 非法 JSON')
  }
  if (!isPlainObject(parsed)) {
    throw new Error('parseDrawings: 非法载荷')
  }
  if (!('drawings' in parsed)) {
    throw new Error('parseDrawings: 缺少 drawings 字段')
  }
  if (parsed.schemaVersion !== DRAWINGS_SCHEMA_VERSION) {
    throw new Error(
      `parseDrawings: 不支持的 schema 版本 ${JSON.stringify(parsed.schemaVersion)}（期望 ${DRAWINGS_SCHEMA_VERSION}）`,
    )
  }
  const drawings = parsed.drawings
  if (!validateDrawings(drawings)) {
    throw new Error('parseDrawings: drawings 结构不合法')
  }
  return drawings as Drawing[]
}

/** 读取持久化配置：从 PanelInstance.config 或 localStorage 读到的字符串，非法时静默回落空数组。 */
export function readDrawingsFromString(raw: unknown): Drawing[] {
  if (typeof raw !== 'string' || raw.length === 0) return []
  try {
    return parseDrawings(raw)
  } catch {
    return []
  }
}
