// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState, type CSSProperties } from 'react'
import { scheduleAnimationFrame } from '../../time/ui-clock'

// 引导页里几个只管动的小件。

/** 旧一页原样留个影子，退到远处虚掉；新页照常进场，不用等它，连着按也不排队。 */
export function leaveGhost(column: HTMLElement) {
  const page = column.querySelector<HTMLElement>('.kc-onb-page:not([data-ghost])')
  if (!page) return
  const ghost = page.cloneNode(true) as HTMLElement
  ghost.dataset.ghost = ''
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  for (const node of ghost.querySelectorAll('[id]')) node.removeAttribute('id')
  ghost.style.top = `${page.offsetTop - column.scrollTop}px`
  column.append(ghost)
  const fade = ghost.animate(
    [
      { opacity: 1, filter: 'blur(0)' },
      { opacity: 0, filter: 'blur(10px)', scale: '0.94' },
    ],
    {
      duration: 320,
      easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
    },
  )
  fade.onfinish = () => ghost.remove()
}

/** 模拟账户的起始权益，从 0 滚上去。 */
export function Equity({ amount }: { amount: number }) {
  const [value, setValue] = useState(0)
  useEffect(() => {
    let cancel = () => {}
    let start = 0
    const tick = (now: number) => {
      start ||= now
      const t = Math.min((now - start) / 700, 1)
      setValue(Math.round(amount * (1 - (1 - t) ** 3)))
      if (t < 1) cancel = scheduleAnimationFrame(tick)
    }
    cancel = scheduleAnimationFrame(tick)
    return () => cancel()
  }, [amount])
  return <small className="kc-onb-equity">{value.toLocaleString('en-US')} USDT</small>
}

const CANDLES = [
  [2, 7, 16, true],
  [10, 5, 12, true],
  [18, 6, 14, false],
  [26, 9, 18, false],
  [34, 3, 13, true],
] as const

export function Candles({ up, down }: { up: string; down: string }) {
  return (
    <svg className="kc-onb-candles" viewBox="0 0 40 22" aria-hidden="true">
      {CANDLES.map(([x, top, bottom, rises], index) => (
        <g key={x} style={{ fill: rises ? up : down, '--order': index } as CSSProperties}>
          <rect x={x + 2} y={top - 3} width="1" height={bottom - top + 6} />
          <rect x={x} y={top} width="5" height={bottom - top} />
        </g>
      ))}
    </svg>
  )
}
