// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, type RefObject } from 'react'

const KEY = 'katana.orderTicket.lastType'
const read = (): string | null => {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}
const write = (type: 'limit' | 'market') => {
  try {
    localStorage.setItem(KEY, type)
  } catch {
    // 存不了（隐私模式、配额）就不记
  }
}

/**
 * 记住上次选的限价 / 市价：面板切走再回来、刷新后还是它（TradingView、ATAS 都留着）。票据组件自己管这个选择，不收初值也不
 * 往外报，所以跟 PaperOrderTicket 选价时一样按它的 data-slot 找按钮。放在票据旁边（同一个父元素里），
 * 跟票据一起挂上、一起卸下。
 */
export function TicketTypeMemory({ priced }: { priced: RefObject<boolean> }) {
  const anchor = useRef<HTMLSpanElement>(null)
  // 图上点的价在 PaperOrderTicket 的 layout effect 里送到，这里要晚一步：带着价来的是限价单，恢复成市价会按市价发出去。
  useEffect(() => {
    const list = anchor.current?.parentElement?.querySelector('[data-slot="ticket-type"]')
    // 顺序是限价、市价（票据组件里写死的）
    const market = list?.querySelectorAll('button')[1]
    if (!list || !market) return
    const chosen = () => market.getAttribute('aria-selected') === 'true'
    // 带价来的也算选了限价：跟在已打开的票据上点价一样记下
    if (priced.current) write('limit')
    else if (read() === 'market' && !chosen()) market.click()
    const observer = new MutationObserver(() => write(chosen() ? 'market' : 'limit'))
    observer.observe(list, { subtree: true, attributes: true, attributeFilter: ['aria-selected'] })
    return () => observer.disconnect()
  }, [priced])
  return <span ref={anchor} hidden />
}
