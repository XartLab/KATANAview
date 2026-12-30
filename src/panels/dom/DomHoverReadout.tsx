// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLayoutEffect, useRef } from 'react'
import type { DomHover } from './dom-painter'
import { formatDistance } from '../kit/market/dom-model'

/**
 * 悬停读数：贴在价格列右边（读数左边 = 价格列右边，没有间隙）；右边放不下就翻到价格列左边。
 * 读数宽度由文字决定，要量过才知道放不放得下，所以在绘制前（layout effect）量了再定位。
 */
export function DomHoverReadout({ hover }: { hover: DomHover }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const host = el?.parentElement
    if (!el || !host) return
    const width = el.offsetWidth
    el.style.left = `${hover.right + width <= host.clientWidth ? hover.right : Math.max(0, hover.left - width)}px`
  }, [hover])
  return (
    <span ref={ref} className="kc-dom-hover" style={{ left: `${hover.right}px`, top: `${hover.y}px` }}>
      {hover.lot
        ? t`委托 ${hover.lot.id} · 第 ${hover.lot.priority} 笔 · ${hover.lot.price} × ${Number(hover.lot.remaining.toPrecision(5))}`
        : hover.order
          ? `${hover.order.side === 'buy' ? t`买入` : t`卖出`}${hover.order.kind === 'stop' ? t`止损` : t`限价`} ${hover.order.price}`
          : t`距中间价 ${formatDistance(hover.percent)}`}
    </span>
  )
}
