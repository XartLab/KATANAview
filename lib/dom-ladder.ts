// DOM Ladder 交互状态机的纯函数集合（issue #12）——抽成独立文件是因为这几块逻辑本身值得
// 单元测试锁定行为（尤其是 2.5s 自清空窗口的精确时间边界），不依赖 React/DOM，方便用假时钟测试。
// 颜色铁律：本文件不产生任何颜色值——大单/失衡高亮只输出布尔判定，具体上色由消费方按
// --term-up/--term-down 决定。
//
// 对齐 docs/ux/atas-capture/dom-ladder.md：
//   - B 节 buyCurrentTrades/sellCurrentSales：2.5 秒自清空窗口（文档明确数字）。
//   - 验收标准 8：t=0 产生数据，t=2400ms 仍存在，t=2600ms 已清空。

/** Buy/Sell Current Trades 列的自清空窗口——ATAS 官方文档明确的 2.5 秒数字，非推断值 */
export const CURRENT_TRADES_STALE_WINDOW_MS = 2500

/**
 * 大单挂单量高亮阈值：DOM 场景没有独立的"大单挂单量"token，复用
 * INTERACTION_TOKENS.visibility.largeTradeMinNotional（语义相近——都是"超过此手数即视为需要
 * 视觉强调的大单"，只是 tape/footprint 场景描述的是"成交"，DOM 场景描述的是"挂单量"）。
 * 调用方传入该 token 值，这里只负责判定逻辑，不重复定义数字，避免两处阈值将来各自漂移。
 */
export function isLargeOrder(size: number, thresholdNotional: number): boolean {
  return size >= thresholdNotional
}

export type CurrentTradeEntry = {
  price: number
  qty: number
  side: 'buy' | 'sell'
  /** 该笔成交发生时的时间戳（ms，来自 kd-feed fixtureNow() 或宿主注入的时钟），非组件挂载时间 */
  atMs: number
}

/**
 * Buy Current Trades / Sell Current Sales 列的自清空过滤：只保留 (nowMs - atMs) < windowMs 的条目。
 * 边界严格小于（不含等于）——验收标准 8 要求 t=2500ms 的例外分支：若 bid 在窗口内未恢复，
 * 文档原话是"除非在 2.5 秒内 bid 未恢复"，v1 简化为纯时间窗口（不接真实 bid 恢复判定，
 * fixture 场景没有可靠的"bid 恢复"信号），故等于窗口边界视为已过期，与其余按 < 判定的调用点一致。
 */
export function filterFreshTrades(
  entries: CurrentTradeEntry[],
  nowMs: number,
  windowMs: number = CURRENT_TRADES_STALE_WINDOW_MS,
): CurrentTradeEntry[] {
  return entries.filter((e) => nowMs - e.atMs < windowMs)
}

/**
 * 居中计算：给定阶梯容器与目标行（mid price 所在行）的 DOMRect，返回需要滚动的增量（px），
 * 使目标行的垂直中心与容器可视区垂直中心对齐。纯几何计算，不触碰 scrollTop 本身——
 * 调用方（组件）负责把返回值加到当前 scrollTop 上。
 */
export function centerScrollDelta(
  container: { top: number; height: number },
  targetRow: { top: number; height: number },
): number {
  const containerCenter = container.top + container.height / 2
  const rowCenter = targetRow.top + targetRow.height / 2
  return rowCenter - containerCenter
}

/**
 * 验收标准 5 的偏差判定：给定阶梯容器 rect 与目标行 rect，返回两者中心的像素偏差绝对值。
 * 供组件在居中动画结束后自检（≤ 8px 视为通过），也供单元测试直接验证几何公式本身。
 */
export function centerDeviationPx(
  container: { top: number; height: number },
  targetRow: { top: number; height: number },
): number {
  return Math.abs(centerScrollDelta(container, targetRow))
}

/** DOM Trader 四态 mode——同一份 fixture 数据的视觉皮肤切换，不改变底层数据源 */
export type DomTraderMode = 'liquidityMap' | 'orderflowEclipses' | 'orderflowBlocks' | 'onlyDom'

export const DOM_TRADER_MODES: { id: DomTraderMode; label: string }[] = [
  { id: 'onlyDom', label: 'Only DOM' },
  { id: 'liquidityMap', label: 'Liquidity map' },
  { id: 'orderflowEclipses', label: 'Orderflow (eclipses)' },
  { id: 'orderflowBlocks', label: 'Orderflow (blocks)' },
]

/** PNL 显示三态——DOM Trader trading.pnlDisplay 参数（v1 三态循环切换用） */
export type PnlDisplayMode = 'ticks' | 'cash' | 'percent'

export function nextPnlDisplayMode(mode: PnlDisplayMode): PnlDisplayMode {
  const order: PnlDisplayMode[] = ['ticks', 'cash', 'percent']
  return order[(order.indexOf(mode) + 1) % order.length]
}

/**
 * 断连判定：距离上一次收到 kd-feed 帧超过 thresholdMs 视为 disconnected。
 * v1 简化实现——kd-feed 本身没有产出 'DISCONNECTED' quality（见 lib/kd-feed.ts FeedQuality 联合类型，
 * 该文件本任务只读消费不允许改），断连信号完全在面板本地按"帧到达间隔"推断，不依赖后端语义。
 */
export function isFeedDisconnected(lastFrameAtMs: number | null, nowMs: number, thresholdMs: number): boolean {
  if (lastFrameAtMs === null) return false
  return nowMs - lastFrameAtMs > thresholdMs
}

/* ---------- localStorage 持久化（列显隐/顺序 + 按价位备注） ----------
 * 验收标准 9：列拖拽重排后刷新页面，顺序从 localStorage 恢复。用最小 Storage 接口（而非直接
 * 依赖 window.localStorage）方便单元测试注入内存 mock，无需 jsdom。 */

export type MinimalStorage = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const DOM_COLUMNS_STORAGE_KEY = 'katanaview.dom.columns.v1'
export const DOM_NOTES_STORAGE_KEY_PREFIX = 'katanaview.dom.notes.v1'

/** 读取并 JSON 解析持久化的列配置；缺失/损坏一律返回 null，调用方回落到 defaultDomColumnConfig() */
export function loadPersistedJson<T>(storage: MinimalStorage, key: string): T | null {
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

/** 写入持久化配置；storage 写入异常（如隐私模式配额）静默忽略，不影响面板运行 */
export function savePersistedJson<T>(storage: MinimalStorage, key: string, value: T): void {
  try {
    storage.setItem(key, JSON.stringify(value))
  } catch {
    // 忽略：localStorage 配额/隐私模式限制不应导致面板崩溃，持久化是增强而非必需能力
  }
}

/** 按价位备注的 localStorage key：同一 symbol 下所有价位共用一份 map（price -> note 文本） */
export function domNotesStorageKey(symbol: string): string {
  return `${DOM_NOTES_STORAGE_KEY_PREFIX}:${symbol}`
}
