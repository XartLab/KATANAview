// SPDX-License-Identifier: AGPL-3.0-only
import { nodeElement, nodeOf, type Board, type BoardElement, type Proposal } from '../kit/whiteboard-model'
import { asSuggestion, bounds, remapIds, removalMarks, translate } from './whiteboard-scene'

// 建议 → 完整元素。mermaid 与元素骨架要在浏览器里转（库要测文字、画布），所以 Excalidraw 与 mermaid 转换器都按需加载。
// 做法照 Excalidraw 官方：convertToExcalidrawElements（骨架 → 元素，https://docs.excalidraw.com/docs/@excalidraw/excalidraw/api/utils，
// 2026-11-15 读）与 @excalidraw/mermaid-to-excalidraw 的 parseMermaidToExcalidraw（README 用法，同日读）。

/** 骨架里的元素统一成直线、普通无衬线（Helvetica，字体号 2），转换前改，文字才按这个字体量宽；不用库默认的手绘体。 */
export function plain(skeleton: readonly unknown[]): unknown[] {
  return skeleton.map((item) => {
    if (typeof item !== 'object' || item === null) return item
    const element = item as Record<string, unknown>
    const label = element.label && typeof element.label === 'object' ? { ...element.label, fontFamily: 2 } : undefined
    return {
      ...element,
      roughness: 0,
      ...(element.type === 'text' ? { fontFamily: 2 } : {}),
      ...(label ? { label } : {}),
    }
  })
}

/** 摆在已有内容右边留的空隙（场景单位，约一个小形状宽）。 */
const GAP = 120

// 一条建议转不出来（mermaid 解析卡住、库加载不下来）时不能一直占着：到点按失败处理，人可以拒绝它。
// 15 秒没有实测依据（审查里 1447 个元素的重 mermaid 转换在几毫秒到几百毫秒量级，没量过慢机器与冷加载），待定：测量票 #2002。
export const RESOLVE_TIMEOUT_MS = 15_000

export function resolveProposal(proposal: Proposal, board: Board, taken: number): Promise<BoardElement[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('转换超时')), RESOLVE_TIMEOUT_MS)
    resolveNow(proposal, board, taken).then(
      (elements) => {
        clearTimeout(timer)
        resolve(elements)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })
}

async function resolveNow(proposal: Proposal, board: Board, taken: number): Promise<BoardElement[]> {
  if (proposal.mermaid === undefined && proposal.elements === undefined) return []
  const { convertToExcalidrawElements } = await import('@excalidraw/excalidraw')
  // 白板节点（#2402）不交给库的骨架转换（它不认 customData）：按节点外形自己补全，位置照骨架。
  const nodes = (proposal.elements ?? []).flatMap((element) => {
    const node = nodeOf(element)
    if (!node) return []
    const at = { x: typeof element.x === 'number' ? element.x : 0, y: typeof element.y === 'number' ? element.y : 0 }
    return [nodeElement(node, element.id, at)]
  })
  let skeleton: unknown[] = (proposal.elements ?? []).filter((element) => nodeOf(element) === null)
  let moved = false
  if (proposal.mermaid !== undefined) {
    const { parseMermaidToExcalidraw } = await import('@excalidraw/mermaid-to-excalidraw')
    const parsed = await parseMermaidToExcalidraw(proposal.mermaid)
    skeleton = [...skeleton, ...parsed.elements]
    moved = true
  }
  // 图片要文件表，建议里不收。
  const converted = [
    ...nodes,
    ...(convertToExcalidrawElements(plain(skeleton) as never) as unknown as BoardElement[]).filter(
      (element) => element.type !== 'image',
    ),
  ]
  if (!moved) return converted
  // mermaid 转出来从 (0,0) 起：摆到已有内容（含前面几条建议）的右边，顶部对齐，不压在旧内容上。
  const box = bounds(converted)
  const existing = bounds(board.elements)
  const x = Math.max(existing?.maxX ?? -GAP, taken - GAP) + GAP
  return box ? translate(converted, x - box.minX, (existing?.minY ?? 0) - box.minY) : converted
}

/** 给人看的画布内容：正式元素加上建议态的元素。 */
export function sceneWith(board: Board, resolved: ReadonlyMap<string, BoardElement[]>): BoardElement[] {
  return [
    ...board.elements,
    ...board.proposals.flatMap((proposal) => {
      const marks = removalMarks(proposal, board.elements)
      return [...asSuggestion(proposal, resolved.get(proposal.id) ?? [], marks), ...marks]
    }),
  ]
}

/** 接受时存进正式元素的 id：换成新的，免得跟已有元素撞（Agent 给的骨架 id 是它自己起的）。 */
export const freshIds = (elements: readonly BoardElement[]) => {
  const map = new Map<string, string>()
  return remapIds(elements, (id) => {
    const known = map.get(id)
    if (known) return known
    const next = crypto.randomUUID().replaceAll('-', '').slice(0, 21)
    map.set(id, next)
    return next
  })
}

/** 整张白板导成 PNG（data URL）给模型看：正式元素加建议态元素，深色底。 */
export async function exportBoardImage(board: Board): Promise<string> {
  const { exportToBlob } = await import('@excalidraw/excalidraw')
  const resolved = new Map<string, BoardElement[]>()
  let taken = bounds(board.elements)?.maxX ?? 0
  for (const proposal of board.proposals) {
    // 转不出来的建议不画（给模型的截图尽力而为）。
    const elements = await resolveProposal(proposal, board, taken).catch(() => [])
    resolved.set(proposal.id, elements)
    taken = bounds(elements)?.maxX ?? taken
  }
  const blob = await exportToBlob({
    elements: sceneWith(board, resolved) as never,
    appState: {
      exportBackground: true,
      viewBackgroundColor: '#16171a',
      theme: 'dark',
      exportWithDarkMode: true,
    } as never,
    files: null,
    mimeType: 'image/png',
  })
  const buffer = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (const byte of buffer) binary += String.fromCharCode(byte)
  return `data:image/png;base64,${btoa(binary)}`
}
