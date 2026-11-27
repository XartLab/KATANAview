// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { BoardElement, Proposal } from '../kit/whiteboard-model'

// 白板场景的纯函数（不引 Excalidraw）：建议元素的「建议态」外观、id 改写、位置。
// 建议态：虚线、半透明、锁定（不能被选中拖动）、颜色换成中性灰（暗色下库把画布颜色反相，#6e6e6e 显示成浅灰），另加一行「建议 · 来源」的标签；正式元素不动。

/** 建议元素在画布里的 id 前缀：onChange 回来时靠它把建议元素和正式元素分开，建议不进存档的 elements。 */
export const SUGGESTION_PREFIX = 'suggest:'
export const isSuggestionId = (id: string) => id.startsWith(SUGGESTION_PREFIX)

// 建议态的线色：中性灰（暗色下库把画布颜色反相，#6e6e6e 显示成浅灰），不用橙色（橙色不上操作件与数据），也不跟正式元素常用的黑白撞。
const SUGGESTION_STROKE = '#6e6e6e'
const SUGGESTION_OPACITY = 50

type Rewriter = (id: string) => string

/** 把元素之间的引用（id、文字所属的形状、箭头两端、边上挂的文字）一起改写；改写函数对同一个 id 要给同一个结果。 */
export function remapIds(elements: readonly BoardElement[], rewrite: Rewriter): BoardElement[] {
  const bound = (value: unknown) =>
    value && typeof value === 'object' && typeof (value as { elementId?: unknown }).elementId === 'string'
      ? { ...(value as object), elementId: rewrite((value as { elementId: string }).elementId) }
      : value
  return elements.map((element) => {
    const next: BoardElement = { ...element, id: rewrite(element.id) }
    if (typeof element.containerId === 'string') next.containerId = rewrite(element.containerId)
    if (typeof element.frameId === 'string') next.frameId = rewrite(element.frameId)
    if (element.startBinding) next.startBinding = bound(element.startBinding)
    if (element.endBinding) next.endBinding = bound(element.endBinding)
    if (Array.isArray(element.boundElements))
      next.boundElements = element.boundElements.map((item: { id?: unknown }) =>
        typeof item?.id === 'string' ? { ...item, id: rewrite(item.id) } : item,
      )
    return next
  })
}

/** 画布当前看到的那一块：滚动偏移、缩放、画布像素宽高（Excalidraw 的 appState 里叫 scrollX、scrollY、zoom.value、width、height）。 */
export type Viewport = { scrollX: number; scrollY: number; zoom: number; width: number; height: number }

/**
 * 视口中心在场景里的坐标。Excalidraw 的换算是 场景 = 屏幕 / zoom - scroll（它自己的 viewportCoordsToSceneCoords，
 * 2026-11-25 读 excalidraw 源码 packages/common 的 viewportCoordsToSceneCoords），屏幕取画布的中点。
 */
export const viewportCenter = (view: Viewport) => ({
  x: view.width / 2 / view.zoom - view.scrollX,
  y: view.height / 2 / view.zoom - view.scrollY,
})

/** 品种便签的大小（场景单位）。 */
export const NOTE_SIZE = { width: 240, height: 90 }

/** 品种便签的元素骨架：中心落在 center（贴在视口中心，照 Excalidraw 粘贴放视口中心的做法）。 */
export const noteSkeleton = (text: string, center: { x: number; y: number }) => ({
  type: 'rectangle',
  x: center.x - NOTE_SIZE.width / 2,
  y: center.y - NOTE_SIZE.height / 2,
  width: NOTE_SIZE.width,
  height: NOTE_SIZE.height,
  label: { text },
})

/** 一组元素的外框；空组给 null。线、箭头的点是相对 x、y 的，外框取 x、y、宽、高，够用来摆位置。 */
export function bounds(elements: readonly BoardElement[]) {
  let box: { minX: number; minY: number; maxX: number; maxY: number } | null = null
  for (const element of elements) {
    const { x, y, width, height } = element as { x?: unknown; y?: unknown; width?: unknown; height?: unknown }
    if (typeof x !== 'number' || typeof y !== 'number') continue
    const w = typeof width === 'number' ? width : 0
    const h = typeof height === 'number' ? height : 0
    box = box
      ? {
          minX: Math.min(box.minX, x),
          minY: Math.min(box.minY, y),
          maxX: Math.max(box.maxX, x + w),
          maxY: Math.max(box.maxY, y + h),
        }
      : { minX: x, minY: y, maxX: x + w, maxY: y + h }
  }
  return box
}

export function translate(elements: readonly BoardElement[], dx: number, dy: number): BoardElement[] {
  return elements.map((element) =>
    typeof element.x === 'number' && typeof element.y === 'number'
      ? { ...element, x: element.x + dx, y: element.y + dy }
      : element,
  )
}

/** 把一条建议已转好的元素画成建议态，外加来源标签。 */
export function asSuggestion(
  proposal: Proposal,
  elements: readonly BoardElement[],
  /** 同一条建议的「建议删掉」标记：算标签位置时一起算（只有删除的建议没有别的元素）。 */
  marks: readonly BoardElement[] = [],
): BoardElement[] {
  const mapped = remapIds(elements, (id) => `${SUGGESTION_PREFIX}${proposal.id}:${id}`).map((element) => ({
    ...element,
    strokeStyle: 'dashed',
    strokeColor: SUGGESTION_STROKE,
    opacity: SUGGESTION_OPACITY,
    locked: true,
    roughness: 0,
    ...(element.type === 'text' ? { fontFamily: 2 } : { backgroundColor: 'transparent' }),
  }))
  const box = bounds([...mapped, ...marks])
  const label: BoardElement = {
    id: `${SUGGESTION_PREFIX}${proposal.id}:label`,
    type: 'text',
    x: box?.minX ?? 0,
    y: (box?.minY ?? 0) - 28,
    width: 240,
    height: 20,
    angle: 0,
    strokeColor: SUGGESTION_STROKE,
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: 1,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    boundElements: null,
    updated: 1,
    link: null,
    locked: true,
    text: `${t`建议`} · ${proposal.by}${proposal.title ? ` · ${proposal.title}` : ''}`,
    fontSize: 14,
    fontFamily: 2,
    textAlign: 'left',
    verticalAlign: 'top',
    containerId: null,
    originalText: '',
    autoResize: true,
    lineHeight: 1.25,
  }
  label.originalText = label.text as string
  return [...mapped, label]
}

/** 正式元素的版本签名：画布与存档互相同步时靠它判断「是不是同一份」，免得来回触发。 */
export const sceneKey = (elements: readonly BoardElement[]) =>
  elements
    .map((element) => `${element.id}:${JSON.stringify(element.version ?? null)}:${element.isDeleted === true}`)
    .join('|')

// 「建议删掉」的标记：在要删的正式元素外面框一圈红色虚线（锁定，不能选中）。线色取 token --signal-red（#ff5a5a，@katana-ui/tokens 的 tokens.css，2026-11-15 读）；
// 画布颜色在暗色下被库反相再转色相，红色仍是红色系。
const REMOVAL_STROKE = '#ff5a5a'
const REMOVAL_PAD = 8

export function removalMarks(proposal: Proposal, elements: readonly BoardElement[]): BoardElement[] {
  const targets = new Set(proposal.remove ?? [])
  return elements
    .filter((element) => targets.has(element.id) && typeof element.x === 'number' && typeof element.y === 'number')
    .map((element) => {
      const width = typeof element.width === 'number' ? element.width : 0
      const height = typeof element.height === 'number' ? element.height : 0
      return {
        id: `${SUGGESTION_PREFIX}${proposal.id}:remove:${element.id}`,
        type: 'rectangle',
        x: (element.x as number) - REMOVAL_PAD,
        y: (element.y as number) - REMOVAL_PAD,
        width: width + REMOVAL_PAD * 2,
        height: height + REMOVAL_PAD * 2,
        angle: 0,
        strokeColor: REMOVAL_STROKE,
        backgroundColor: 'transparent',
        fillStyle: 'solid',
        strokeWidth: 2,
        strokeStyle: 'dashed',
        roughness: 0,
        opacity: 70,
        groupIds: [],
        frameId: null,
        roundness: null,
        seed: 1,
        version: 1,
        versionNonce: 1,
        isDeleted: false,
        boundElements: null,
        updated: 1,
        link: null,
        locked: true,
      }
    })
}
