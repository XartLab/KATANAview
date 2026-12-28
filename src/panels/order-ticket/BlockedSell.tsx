// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useId, useSyncExternalStore, type RefObject } from 'react'
import { createPortal } from 'react-dom'

// 现货、股票一点都卖不了时的卖出钮：灰着、下面写原因。KatanaUI 的票据只能两个钮一起锁，
// 所以它自己的卖出钮藏掉（replay-trading.css 认 data-no-sell），这一个放进同一排。

type Props = { label: string; reason: string; className?: string }

export function BlockedSellButton({ label, reason, className }: Props) {
  const id = useId()
  return (
    <>
      <button type="button" data-slot="ticket-sell-blocked" className={className} disabled aria-describedby={id}>
        {label}
      </button>
      <p id={id} data-slot="ticket-sell-reason">
        {reason}
      </p>
    </>
  )
}

export function BlockedSell({ root, ...props }: Omit<Props, 'className'> & { root: RefObject<HTMLElement | null> }) {
  // 下单钮那一排是票据自己渲染的，它换过一次就跟着换
  const subscribe = useCallback(
    (changed: () => void) => {
      const observer = new MutationObserver(changed)
      if (root.current) observer.observe(root.current, { childList: true, subtree: true })
      return () => observer.disconnect()
    },
    [root],
  )
  const own = useSyncExternalStore(
    subscribe,
    () => root.current?.querySelector('[data-slot="ticket-submit"][data-side="sell"]') ?? null,
    () => null,
  )
  // 样式照抄票据自己的卖出钮（含 disabled 的灰态），不另写一份
  return (
    own?.parentElement && createPortal(<BlockedSellButton {...props} className={own.className} />, own.parentElement)
  )
}
