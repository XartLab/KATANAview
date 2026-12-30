// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, type RefObject } from 'react'

type TicketType = 'limit' | 'market'
/** 最近一次选的，只给第一次打开的面板当初值。 */
const LAST = 'katana.orderTicket.lastType'
/** 每个面板各自停在哪个，按面板编号记。 */
const PANELS = 'katana.orderTicket.panelTypes'
const MAX_PANELS = 50

const typeOf = (value: unknown): TicketType | null => (value === 'market' || value === 'limit' ? value : null)
const readPanels = (): [string, unknown][] => {
  const value: unknown = JSON.parse(localStorage.getItem(PANELS) ?? '[]')
  return Array.isArray(value) ? value.filter((row): row is [string, unknown] => Array.isArray(row)) : []
}
const read = (panel: string): TicketType | null => {
  try {
    const own = typeOf(readPanels().find(([id]) => id === panel)?.[1])
    return own ?? typeOf(localStorage.getItem(LAST))
  } catch {
    return null
  }
}
const keep = (panel: string, type: TicketType) => {
  try {
    const others = readPanels().filter(([id]) => id !== panel)
    localStorage.setItem(PANELS, JSON.stringify([...others, [panel, type]].slice(-MAX_PANELS)))
  } catch {
    // 存不了（隐私模式、配额）就不记
  }
}
const choose = (panel: string, type: TicketType) => {
  keep(panel, type)
  try {
    localStorage.setItem(LAST, type)
  } catch {
    // 同上
  }
}

/**
 * 记住上次选的限价 / 市价：面板切走再回来、刷新后还是它（TradingView、ATAS 都留着）。每个面板记自己的，别的面板选了市价，
 * 停在限价的这个切账户、切品种后仍是限价。票据组件自己管这个选择，不收初值也不往外报，所以跟 PaperOrderTicket
 * 选价时一样按它的 data-slot 找按钮。放在票据旁边（同一个父元素里），跟票据一起挂上、一起卸下。
 */
export function TicketTypeMemory({ panel, priced }: { panel: string; priced: RefObject<boolean> }) {
  const anchor = useRef<HTMLSpanElement>(null)
  // 图上点的价在 PaperOrderTicket 的 layout effect 里送到，这里要晚一步：带着价来的是限价单，恢复成市价会按市价发出去。
  useEffect(() => {
    const list = anchor.current?.parentElement?.querySelector('[data-slot="ticket-type"]')
    // 顺序是限价、市价（票据组件里写死的）
    const market = list?.querySelectorAll('button')[1]
    if (!list || !market) return
    const chosen = () => market.getAttribute('aria-selected') === 'true'
    // 带价来的也算选了限价：跟在已打开的票据上点价一样记下
    if (priced.current) choose(panel, 'limit')
    else {
      const type = read(panel) ?? 'limit'
      // 没点过也要记：不然它下次重新挂上，会跟着别的面板最近选的走
      keep(panel, type)
      if (type === 'market' && !chosen()) market.click()
    }
    const observer = new MutationObserver(() => choose(panel, chosen() ? 'market' : 'limit'))
    observer.observe(list, { subtree: true, attributes: true, attributeFilter: ['aria-selected'] })
    return () => observer.disconnect()
  }, [panel, priced])
  return <span ref={anchor} hidden />
}
