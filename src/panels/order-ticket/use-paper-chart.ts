// SPDX-License-Identifier: AGPL-3.0-only
import type { OrderTicketLabels } from '@katana-ui/react/blocks'
import { parseDec } from '@katanaview/ledger'
import { t } from '@lingui/core/macro'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { OrderDraftLook } from '../kit/link-bus'
import type { PanelContext } from '../kit/types'
import { useChartDraft, type DraftField } from './use-chart-draft'

// @katana-ui/react 0.8.0 blocks/order-ticket.tsx（2026-12-22）：限价可控，数量与保护腿只在组件内部。
// 仅读取本票据的草稿来画图，不从 DOM 组装交易请求。Switch 的最终 data-slot 是 switch。
type Leg = 'takeProfit' | 'stopLoss'
type Labels = Pick<OrderTicketLabels, 'sizingModes' | 'exitUnits'>
const positive = (value: string) => (parseDec(value.trim())?.gt(0) ? value.trim() : null)
const switchOf = (root: HTMLElement) =>
  root.querySelector<HTMLButtonElement>('[data-slot="order-ticket"] button[role="switch"]')

function legInput(root: HTMLElement, leg: Leg, labels: Labels) {
  const tp = leg === 'takeProfit'
  const unit = root.querySelector(tp ? '[data-slot="ticket-tp-unit"]' : '[data-slot="ticket-sl-unit"]')
  // 单位下拉尚未挂好，或填的是百分比、收益率、盈亏额：不能拿价格覆盖原单位。
  if (unit && (!labels.exitUnits?.price || unit.textContent?.trim() !== labels.exitUnits.price)) return null
  return root.querySelector<HTMLInputElement>(
    tp ? 'input[data-slot="ticket-take-profit"]' : 'input[data-slot="ticket-stop-loss"]',
  )
}

export function readPaperFields(root: HTMLElement, labels: Labels) {
  if (root.hidden) return null
  const amount = root.querySelector<HTMLInputElement>('input[data-slot="ticket-amount"]')
  const toggle = switchOf(root)
  // 平仓页没有保护开关，不投影开仓草稿。
  if (!amount || !toggle) return null
  const exits = toggle.getAttribute('aria-checked') === 'true'
  const unit = amount.getAttribute('aria-label')
  const read = (leg: Leg) => (exits ? positive(legInput(root, leg, labels)?.value ?? '') : null)
  return {
    market: !root.querySelector('input[data-slot="ticket-price"]'),
    exits,
    qty: unit === labels.sizingModes.quantity ? (positive(amount.value) ?? '') : '',
    amount: amount.value,
    unit,
    takeProfit: read('takeProfit'),
    stopLoss: read('stopLoss'),
  }
}

/** 停在「平仓」页的市价单上（平仓页没有保护开关，市价单没有价格框）。 */
export const onCloseMarket = (root: HTMLElement) =>
  !root.hidden &&
  !switchOf(root) &&
  root.querySelector('input[data-slot="ticket-amount"]') !== null &&
  !root.querySelector('input[data-slot="ticket-price"]')

function writeLeg(root: HTMLElement, leg: Leg, price: string, labels: Labels) {
  if (root.hidden || switchOf(root)?.getAttribute('aria-checked') !== 'true') return
  const input = legInput(root, leg, labels)
  if (!input || input.disabled || input.readOnly || input.value === price) return
  input.setRangeText(price, 0, input.value.length, 'end')
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

export function usePaperChart(
  ctx: PanelContext,
  accountId: string,
  instrument: string,
  last: string | null,
  blocked: boolean,
  labels: OrderTicketLabels,
  paper: NonNullable<OrderDraftLook['paper']>,
) {
  const root = useRef<HTMLDivElement>(null)
  const [limit, setLimit] = useState(last)
  // 自动填进去的那个价：断流时跟着撤掉（人改过的留着），恢复后填新的
  const [seed, setSeed] = useState(last)
  if (limit === null && last !== null) {
    setLimit(last)
    setSeed(last)
  } else if (last === null && limit !== null && limit === seed) setLimit(null)
  const price = limit ?? ''
  const [fields, setFields] = useState<ReturnType<typeof readPaperFields>>(null)
  const [closing, setClosing] = useState(false)
  const [stopRow, setStopRow] = useState<HTMLElement | null>(null)
  const refresh = useEffectEvent(() => {
    const next = root.current && readPaperFields(root.current, labels)
    // OrderTicket 没有保护行插槽，沿用票据读数的挂载周期，把规则放在止损框和换算价之后。
    setStopRow(
      next?.exits
        ? (root.current
            ?.querySelector('[data-slot="ticket-stop-loss"]')
            ?.closest<HTMLElement>('[data-slot="box-input"]')?.parentElement?.parentElement ?? null)
        : null,
    )
    setFields((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    setClosing(root.current !== null && onCloseMarket(root.current))
  })
  useEffect(() => {
    const node = root.current
    if (!node) return
    refresh()
    // 只在 React 提交后读字段。抢在组件的 onChange 前同步会用旧值把刚填的数量覆盖。
    const observer = new MutationObserver(refresh)
    observer.observe(node, {
      childList: true,
      subtree: true,
      attributeFilter: ['aria-label', 'aria-checked', 'value', 'hidden'],
    })
    return () => observer.disconnect()
  }, [])
  const [sent, setSent] = useState<string | null>(null)
  // 市价只跟随最新价，不因一笔新行情让已提交的草稿重新出现。
  const key = JSON.stringify([accountId, instrument, fields, fields?.market ? null : price])
  const entry = positive(fields?.market ? (last ?? '') : price)
  const look: OrderDraftLook | null =
    fields && entry && !blocked && key !== sent && (!fields.market || fields.exits)
      ? {
          accountId,
          paper,
          field: 'price',
          market: fields.market,
          price: entry,
          qty: fields.qty,
          title: fields.market ? t`市价参考` : labels.orderTypes.limit,
          takeProfit: fields.takeProfit,
          stopLoss: fields.stopLoss,
        }
      : null
  const onMove = (field: DraftField, value: string) => {
    const node = root.current
    if (!node || node.hidden || !positive(value) || field === 'stopPrice') return
    if (field === 'price') return setLimit(value)
    const toggle = switchOf(node)
    if (!toggle) return
    if (toggle.getAttribute('aria-checked') === 'true') return writeLeg(node, field, value, labels)
    // 从限价入口拖出保护腿：先让原组件展开，再向新挂载的价格框发输入事件。
    toggle.click()
    requestAnimationFrame(() => {
      if (node === root.current) writeLeg(node, field, value, labels)
    })
  }
  // 关闭的只是本次预览，不清空票据，也不触发撤单。编辑任一字段后恢复。
  const dismiss = () => setSent(key)
  const { edit, decide } = useChartDraft(ctx.instance, accountId, instrument, look, onMove, dismiss)
  const conflict = entry && fields && exitConflict(entry, fields.takeProfit, fields.stopLoss)
  const quoteLimit = (value: string) => {
    setSent(null)
    setLimit(value)
  }
  return {
    root,
    fields,
    stopRow,
    entry,
    closing,
    price,
    conflict,
    onPriceChange: setLimit,
    quoteLimit,
    edit,
    decide,
    submitted: dismiss,
  }
}

/** 只约束新开单的提交，拖动可继续。持仓保护按触发参考价校验，与开仓成本无关。 */
export function exitConflict(entry: string, takeProfit: string | null, stopLoss: string | null) {
  const tp = takeProfit ? Number(takeProfit) - Number(entry) : null
  const sl = stopLoss ? Number(stopLoss) - Number(entry) : null
  if (tp === 0 || sl === 0) return t`止盈止损不能等于入场价`
  if (tp !== null && sl !== null && Math.sign(tp) === Math.sign(sl)) return t`新开单的止盈和止损须分列入场价两侧`
  return null
}
