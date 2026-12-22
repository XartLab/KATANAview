// SPDX-License-Identifier: AGPL-3.0-only
// 窗口的记录与恢复（多窗口第 1 步，决策记录 0028）：主进程记下开着的每个窗口（它看的工作区、位置、大小、所在屏幕），
// 重开应用时按记录恢复；记录里的屏幕不在了就落到主屏、大小限制在主屏的工作区范围内。
// 这个文件不碰 Electron：记录的格式与校验、「给定记录与现在的屏幕列表 → 窗口放哪」都是纯函数，单测直接测；
// 读屏幕（screen）、读写文件、开窗口在 main.ts。
//
// 先查了 Electron 自带的窗口状态持久化（windowStatePersistence，44.5.1 的类型声明里有，标「实验性」，2026-10-20 读
// node_modules/electron/electron.d.ts 与 electronjs.org/docs/latest/tutorial/window-state-persistence）：它按窗口的 name 存取位置、大小、
// 显示模式，文档只说「自动适配多屏与屏幕变化」，没写屏幕不在时落哪、大小怎么限制；它也不知道该开几个窗口、每个窗口看哪个工作区，
// 这两样仍得自己记。所以窗口的集合、位置与屏幕兜底一起自己写：一份记录、行为写在单测里，不跟 Electron 的那一套并存。
// 位置参照屏幕的工作区（扣掉任务栏、菜单栏）按「相对所在屏幕的偏移」放，屏幕排列变了、换成主屏都照这一条走。

export type Rect = { x: number; y: number; width: number; height: number }
/** 一块屏幕，字段取自 Electron 的 Display（id、bounds、workArea）。 */
export type DisplayInfo = { id: number; bounds: Rect; workArea: Rect }

export type SavedWindow = {
  /** 窗口看的工作区（从网址的哈希取）；没有（还在 / 路径上）是 null。 */
  workspaceId: string | null
  /** 窗口在正常状态下的位置与大小（最大化时也是最大化之前的）。 */
  bounds: Rect
  /** 保存时窗口所在的屏幕。 */
  display: DisplayInfo | null
  maximized: boolean
}
export type WindowStateFile = { version: 1; windows: SavedWindow[] }

export const MAX_SAVED_WINDOWS = 16
const MAX_SIZE = 20_000
const MAX_COORDINATE = 1_000_000
const VALID_WORKSPACE_ID = /^[a-zA-Z0-9_-]{1,64}$/

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function decodeRect(value: unknown): Rect | null {
  if (!isObject(value)) return null
  const { x, y, width, height } = value
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height)) return null
  if (width < 1 || height < 1 || width > MAX_SIZE || height > MAX_SIZE) return null
  if (Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE) return null
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }
}

function decodeDisplay(value: unknown): DisplayInfo | null {
  if (!isObject(value) || !finite(value.id)) return null
  const bounds = decodeRect(value.bounds)
  const workArea = decodeRect(value.workArea)
  return bounds && workArea ? { id: value.id, bounds, workArea } : null
}

/** 读出来的一律校验：认不出的窗口记录丢掉，整份读不出来是 null（当没有记录，开一个默认窗口）。 */
export function decodeWindowState(raw: string): WindowStateFile | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isObject(value) || value.version !== 1 || !Array.isArray(value.windows)) return null
  const windows: SavedWindow[] = []
  for (const entry of value.windows) {
    if (windows.length >= MAX_SAVED_WINDOWS) break
    if (!isObject(entry)) continue
    const bounds = decodeRect(entry.bounds)
    if (!bounds) continue
    const id = entry.workspaceId
    windows.push({
      workspaceId: typeof id === 'string' && VALID_WORKSPACE_ID.test(id) ? id : null,
      bounds,
      display: decodeDisplay(entry.display),
      maximized: entry.maximized === true,
    })
  }
  return { version: 1, windows }
}

export const serializeWindowState = (state: WindowStateFile): string => JSON.stringify(state)

/** 从页面网址的哈希取工作区 id（#/w/<id>）；不是这个形状是 null。 */
export function workspaceIdFromUrl(url: string): string | null {
  let hash: string
  try {
    hash = new URL(url).hash
  } catch {
    return null
  }
  const match = /^#\/w\/([^/?#]+)/.exec(hash)
  const id = match?.[1]
  return id !== undefined && VALID_WORKSPACE_ID.test(id) ? id : null
}

/** 恢复时窗口载入的网址：界面的起始网址加上工作区的哈希；没记工作区就是起始网址本身（界面自己选一个没被占着的）。 */
export function windowUrl(startUrl: string, workspaceId: string | null): string {
  if (workspaceId === null) return startUrl
  const url = new URL(startUrl)
  url.hash = `/w/${workspaceId}`
  return url.href
}

const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high))

function intersectionArea(a: Rect, b: Rect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}

/** 把窗口放进一块屏幕的工作区：大小不超过工作区，位置整个落在工作区里。 */
function fitInto(rect: Rect, area: Rect): Rect {
  const width = Math.min(rect.width, area.width)
  const height = Math.min(rect.height, area.height)
  return {
    x: clamp(rect.x, area.x, area.x + area.width - width),
    y: clamp(rect.y, area.y, area.y + area.height - height),
    width,
    height,
  }
}

export type Restored = {
  bounds: Rect
  /** 记录里的屏幕不在了，落到了主屏。 */
  movedToPrimary: boolean
}

/**
 * 给定一条窗口记录、现在的屏幕列表和主屏，算窗口该放哪。
 * - 记录里的屏幕还在（按 id 认；id 变了就按同样的屏幕边界认）：位置按「相对那块屏幕工作区的偏移」放回去，整个落进它现在的工作区
 *   （分辨率、任务栏、屏幕排列变了都跟着变）；
 * - 屏幕不在了：落到主屏，偏移照旧（相对原来那块屏的工作区），大小限制在主屏工作区范围内，位置整个落进主屏；
 * - 记录里没有屏幕信息（旧记录、读不到）：按窗口位置与现有屏幕重叠最多的那块，一块都不重叠就落到主屏。
 * 只用工作区（扣掉任务栏、菜单栏），不用整块屏。
 */
export function restoreBounds(saved: SavedWindow, displays: readonly DisplayInfo[], primary: DisplayInfo): Restored {
  const origin = saved.display
  const original = origin
    ? (displays.find((display) => display.id === origin.id) ??
      displays.find((display) => sameRect(display.bounds, origin.bounds)))
    : undefined
  if (origin) {
    const target = original ?? primary
    const offset = { x: saved.bounds.x - origin.workArea.x, y: saved.bounds.y - origin.workArea.y }
    const placed = { ...saved.bounds, x: target.workArea.x + offset.x, y: target.workArea.y + offset.y }
    return { bounds: fitInto(placed, target.workArea), movedToPrimary: original === undefined }
  }
  const overlapped = displays
    .map((display) => ({ display, area: intersectionArea(saved.bounds, display.workArea) }))
    .filter((entry) => entry.area > 0)
    .sort((a, b) => b.area - a.area)[0]?.display
  const target = overlapped ?? primary
  return { bounds: fitInto(saved.bounds, target.workArea), movedToPrimary: overlapped === undefined }
}
