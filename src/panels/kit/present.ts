// SPDX-License-Identifier: AGPL-3.0-only

// 呈现（#2404）：对话里的产出（白板、分析卡片）在需要时打开给人看。纯类型与纯函数，布局与存取在 workspace/presentation.ts。
// 做法照金融终端而不是代码编辑器（用户 2026-11-27 定，issue #2404「参照改为彭博终端与 ATAS」；以下凭公开资料，细节待核对，读取日期 2026-11-27）：
// - 彭博终端：面板里的功能被新功能替换，每个面板有自己的前进 / 后退历史（Back）；Launchpad 的组件可以锁定、不被替换。
//   对应：呈现区格子里新的呈现替换当前呈现，格子带后退 / 前进；「钉住」就是锁定，钉住的面板不再被呈现替换。
// - ATAS：图表与工具窗口可以拆成独立浮窗，工作区保存窗口位置。对应：没有呈现区时开浮窗，位置与大小存个人偏好。

/** 能呈现的东西。doc、chart 还没实装（present 回「未实装」）。 */
export type Presentation =
  | { kind: 'whiteboard'; boardId: string }
  /**
   * definition 是分析定义的 JSON 文本（同分析面板设置里的 definition）。
   * agent：这份定义是哪个 Agent（授权键）交来的，有就给呈现出来的面板打上「Agent · 未核对」（#712）；人点对话里的卡片打开的不带。
   */
  | { kind: 'analysis'; definition: string; agent?: string }

export const sameShown = (a: Presentation, b: Presentation): boolean =>
  a.kind === 'whiteboard'
    ? b.kind === 'whiteboard' && a.boardId === b.boardId
    : b.kind === 'analysis' && a.definition === b.definition

/**
 * 一个呈现位的后退 / 前进历史最多留几条：照一次研究会话里来回看的量取，没有实测依据，待定（#2002）。
 * 只在内存里（不存档），分析定义最长 64000 字，十条最多约 640 KB。
 */
export const MAX_TRAIL = 10

/** items[at] 是现在的呈现；pinned：现在的呈现已经被钉住（锁定），后退不是「把它再打开」而是「回到上一条」。 */
export type Trail = { items: readonly Presentation[]; at: number; pinned: boolean }
export const EMPTY_TRAIL: Trail = { items: [], at: -1, pinned: false }

/** 新的呈现：丢掉「前进」那一半，接在现在这条后面（跟现在一样的不重复记）。 */
export function pushTrail(trail: Trail, item: Presentation): Trail {
  const current = trail.items[trail.at]
  if (current && sameShown(current, item) && !trail.pinned) return trail
  const items = [...trail.items.slice(0, trail.at + 1), item].slice(-MAX_TRAIL)
  return { items, at: items.length - 1, pinned: false }
}

/**
 * 后退（-1）/ 前进（+1）：返回要显示的呈现与新的历史；走不动返回 null。
 * 呈现位上现在没有东西（被关了）而历史里的现在那条没钉住时，后退把它再打开：这就是「重新打开刚关掉的」。
 */
export function stepTrail(
  trail: Trail,
  direction: -1 | 1,
  slotOpen: boolean,
): { show: Presentation; trail: Trail } | null {
  if (direction === -1 && !slotOpen && !trail.pinned && trail.items[trail.at])
    return { show: trail.items[trail.at], trail }
  const at = trail.at + direction
  const show = trail.items[at]
  return show ? { show, trail: { ...trail, at, pinned: false } } : null
}

export const canStepBack = (trail: Trail, slotOpen: boolean): boolean => stepTrail(trail, -1, slotOpen) !== null
export const canStepForward = (trail: Trail, slotOpen: boolean): boolean => stepTrail(trail, 1, slotOpen) !== null

/** 浮窗的位置与大小（CSS 像素，左上角）。 */
export type FloatRect = { x: number; y: number; width: number; height: number }

/**
 * 浮窗默认大小 560 × 420：白板与分析卡片要能看清一张小图，又不盖掉半个工作台；4:3，在 1280 × 800 的屏上约占五分之一的面积。
 * 没有实测依据，待定（#2002）。最小 320 × 240（再小工具条放不下），最大 4000（多屏）。
 */
export const FLOAT_DEFAULT = { width: 560, height: 420 } as const
export const FLOAT_MIN = { width: 320, height: 240 } as const
const FLOAT_MAX = 4000

export function decodeFloatRect(value: unknown): FloatRect | null {
  if (!value || typeof value !== 'object') return null
  const { x, y, width, height } = value as Record<string, unknown>
  const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height)) return null
  if (Math.abs(x) > FLOAT_MAX || Math.abs(y) > FLOAT_MAX) return null
  if (width < FLOAT_MIN.width || width > FLOAT_MAX || height < FLOAT_MIN.height || height > FLOAT_MAX) return null
  return { x, y, width, height }
}

/** 呈现的记录（对话里「已打开」的小卡读它）：谁呈现的、对应哪段对话、什么时候。不存档。 */
export type PresentRecord = { what: Presentation; session?: string; at: string }
/** 记录最多留几条：只给对话里的小卡用，近几次够了；没有实测依据，待定（#2002）。 */
export const MAX_PRESENT_LOG = 20

/** 浮窗至少留这么多在屏幕里（拖出去以后还抓得回来）：头部一行的高度级别，取 48 CSS 像素；没有实测依据，待定（#2002）。 */
const FLOAT_KEEP = 48
/** 默认落在右下角，离边留这么多：给状态栏与滚动条让开，视觉取值。 */
const FLOAT_MARGIN = 24

type Viewport = { width: number; height: number }

/** 没拖过时的位置：右下角，大小取默认并不超过屏幕的 80%。 */
export function defaultFloat(viewport: Viewport): FloatRect {
  const width = Math.min(FLOAT_DEFAULT.width, Math.max(FLOAT_MIN.width, viewport.width * 0.8))
  const height = Math.min(FLOAT_DEFAULT.height, Math.max(FLOAT_MIN.height, viewport.height * 0.8))
  return {
    x: Math.max(0, viewport.width - width - FLOAT_MARGIN),
    y: Math.max(0, viewport.height - height - FLOAT_MARGIN * 2),
    width,
    height,
  }
}

/** 把浮窗夹回屏幕里：大小不小于最小值、不大于屏幕，左上角留 FLOAT_KEEP 在屏内（屏幕变小、换了显示器之后存的位置也找得回来）。 */
export function clampFloat(rect: FloatRect, viewport: Viewport): FloatRect {
  const width = Math.min(Math.max(rect.width, FLOAT_MIN.width), Math.max(FLOAT_MIN.width, viewport.width))
  const height = Math.min(Math.max(rect.height, FLOAT_MIN.height), Math.max(FLOAT_MIN.height, viewport.height))
  return {
    width,
    height,
    x: Math.min(Math.max(rect.x, FLOAT_KEEP - width), viewport.width - FLOAT_KEEP),
    y: Math.min(Math.max(rect.y, 0), viewport.height - FLOAT_KEEP),
  }
}
