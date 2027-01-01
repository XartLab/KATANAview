// SPDX-License-Identifier: AGPL-3.0-only

// 分页的看板（盘前、盘中、盘后）看过的页留着，切回来直接亮出，不重建、不闪空。
// 留着的只能是同一天、同一时段的：日期或时段变了就丢掉，宁可重新取，也不能把别的日子的数摆出来。

/** 留着的一页。 */
export type KeptPage = {
  id: string
  /** 换了就是另一份，整页重建。 */
  serial: number
  /** 画出来的是哪个交易日的（设置里的，空是最近一天）。 */
  date: string
  /** 建起来时是哪一段（最近一天是哪天、该看哪一页）；亮着时过了界也不改，切走再回来就重建。 */
  clock: string
  /** 什么时候切走的（毫秒）；亮着是 null。 */
  leftAt: number | null
}

/** 切走多久就不留了（毫秒）。依据：盘中的表多是一分钟内刷新一次，隔十分钟再看，旧数已经没有参考价值，也该把内存还回去。 */
export const KEEP_MS = 10 * 60_000

/**
 * 现在该留哪些页。shown 是亮着的那一页，drawn 是格子实际画的日期，date 是选中的日期（刚换日期时两个会差一拍）。
 * 没变就原样返回同一个数组。
 */
export function keepPages(
  kept: readonly KeptPage[],
  { shown, drawn, date, clock, now }: { shown: string; drawn: string; date: string; clock: string; now: number },
): readonly KeptPage[] {
  const next = kept.flatMap((page): KeptPage[] => {
    if (page.id === shown && page.leftAt === null) return page.date === drawn ? [page] : [{ ...page, date: drawn }]
    if (page.date !== date || page.clock !== clock || now - (page.leftAt ?? now) > KEEP_MS) return []
    if (page.id === shown) return [{ ...page, leftAt: null }]
    return page.leftAt === null ? [{ ...page, leftAt: now }] : [page]
  })
  if (!next.some((page) => page.id === shown)) {
    const serial = Math.max(0, ...kept.map((page) => page.serial)) + 1
    next.push({ id: shown, serial, date: drawn, clock, leftAt: null })
  }
  return next.length === kept.length && next.every((page, at) => page === kept[at]) ? kept : next
}
