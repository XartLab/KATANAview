// SPDX-License-Identifier: AGPL-3.0-only
import type { DisplayZone as Zone } from '../../../time/zone'

/** 这张图现在怎么看：周期（非时间柱没有）与时区（这张图实际用的那个，见 chart-zone.ts）。 */
export type View = { frame: string | null; zone: Zone }

// 提醒的「看图」（#alerts）：先选定一张目标图，把「品种 + 要停的时刻」直接写进这张图自己的待办；
// 图能画了（连着这个品种、数据到了）就取走一次并删掉（go-to.ts 的 flushLook）。不走联动广播，所以只动这一张图。
// 待办没有计时：这张图换了品种（换品种的动作、或它连上的是别的品种）、或又来了新的看图，旧的就作废。视图状态，不存档。

export type Look = { symbol: string; at: number; view: () => View }

const looks = new Map<string, Look>()
let flusher: ((id: string) => void) | null = null

/** go-to.ts 登记：图 ready 时和写入待办时怎么检查并执行。 */
export function setLookFlusher(flush: (id: string) => void) {
  flusher = flush
}

/** 写入这张图的待办（取代旧的），图已经能画就立刻执行。 */
export function requestLook(id: string, look: Look) {
  looks.set(id, look)
  flusher?.(id)
}

export const peekLook = (id: string): Look | undefined => looks.get(id)

/** 作废（图换了品种，或要取走执行）。 */
export function dropLook(id: string) {
  looks.delete(id)
}
