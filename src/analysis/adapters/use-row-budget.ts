// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useLayoutEffect, useState, type RefObject } from 'react'
import { scrollHostOf } from './use-table-room'

// 看板格子里叠着几节的表（按板数、按日分组）：由格子滚，不能像单节的表那样收住高、交给虚拟列表。
// 原来一打开就把每节的行全挂上（连板梯队一百多行，点开卡两百多毫秒）；现在先挂看得见的，滚到哪补到哪，下面用等高的空位占着。
// 挂上的不再拆：来回滚不重画。

/** 看得见的下面多挂几行，滚起来不露空（同 DataGrid 虚拟列表的 overscan）。 */
const OVERSCAN = 8
/** 还没量到格子时先挂这几行：量好（画出来之前）再补到看得见的底边，宁可少挂，挂上的不拆。 */
const FIRST_ROWS = OVERSCAN

/** 滚到这里要挂到第几行：从表顶到看得见的底边，加几行余量。 */
export const rowsInView = (bottom: number, rowPx: number): number => Math.max(0, Math.ceil(bottom / rowPx)) + OVERSCAN

/** 只留前 budget 行：排在后面的节连标题一起不挂。rest 是没挂的行数和标题数，用来占位。 */
export function cutSections<Section extends { rows: readonly unknown[]; title?: unknown }>(
  sections: readonly Section[],
  budget: number,
): { shown: Section[]; rest: number } {
  const shown: Section[] = []
  let left = budget
  let rest = 0
  for (const section of sections) {
    if (left <= 0) {
      rest += section.rows.length + (section.title ? 1 : 0)
      continue
    }
    const rows = section.rows.length > left ? section.rows.slice(0, left) : section.rows
    shown.push(rows === section.rows ? section : { ...section, rows })
    rest += section.rows.length - rows.length
    // 标题也占一行高。
    left -= rows.length + (section.title ? 1 : 0)
  }
  return { shown, rest }
}

/** active 时返回该挂几行（只增不减）；all 一次全挂（键盘进了表、要找的行还没挂）。 */
export function useRowBudget(wrap: RefObject<HTMLElement | null>, rowPx: number, active: boolean) {
  const [budget, setBudget] = useState(FIRST_ROWS)
  const all = useCallback(() => setBudget(Number.POSITIVE_INFINITY), [])
  const read = useCallback(() => {
    const node = wrap.current
    if (!node) return
    const host = scrollHostOf(node)
    // 不在能滚的格子里：没有「滚到再补」这回事，全挂。
    if (!host) return all()
    const need = rowsInView(host.getBoundingClientRect().bottom - node.getBoundingClientRect().top, rowPx)
    setBudget((now) => (need > now ? need : now))
  }, [wrap, rowPx, all])
  useLayoutEffect(() => {
    const host = active && wrap.current ? scrollHostOf(wrap.current) : null
    if (!host) return
    // 挂上就会先报一次，赶在画出来之前。
    const observer = new ResizeObserver(read)
    observer.observe(host)
    host.addEventListener('scroll', read, { passive: true })
    return () => {
      observer.disconnect()
      host.removeEventListener('scroll', read)
    }
  }, [active, read, wrap])
  return { budget: active ? budget : Number.POSITIVE_INFINITY, all }
}
