// SPDX-License-Identifier: AGPL-3.0-only
import { MotionPreference, Progress } from '@katana-ui/react'
import { formatQty, parseDec, type InstrumentSpec } from '@katanaview/ledger'
import { t } from '@lingui/core/macro'
import { ChevronRight } from 'lucide-react'
import { RollingText } from '../../ui/RollingText'
import { instrumentCode } from './ledger-view'
import type { OrderProgress } from './order-progress'
import { slippageBps, slippageTone } from './order-trace-view'
import { qtyUnit } from './trades-ask'
import '../../styles/order-progress.css'

type Display = {
  node: OrderProgress
  places: number | null
  spec?: InstrumentSpec
}

export function progressLabel({ node, places, spec }: Display) {
  const scope = node.scope === 'parent' ? t`母单` : node.scope === 'child' ? t`子单` : t`本单`
  const reason =
    node.reason === 'mixed'
      ? t`母子单成交口径冲突`
      : node.reason === 'invalid'
        ? t`关联或成交明细待核实`
        : node.reason === 'overfill'
          ? t`已成超过目标`
          : node.reason === 'unlinked'
            ? t`缺少母单记录`
            : ''
  const unit = spec?.kind === 'stock' ? t`股` : qtyUnit(spec)
  const suffix = unit ? ' ' + unit : ''
  const quantity = (raw: string) => {
    const number = parseDec(raw)
    if (!number) return '—'
    const formatted = formatQty(raw, places)
    return number.eq(formatted.replaceAll(',', '')) ? formatted : number.toFormat()
  }
  const ratio = quantity(node.filledQty) + ' / ' + quantity(node.targetQty) + suffix
  const remaining = node.remainingQty === null ? '' : quantity(node.remainingQty) + suffix
  // 进度只作近似显示。最后一笔以前不可因四舍五入提前报成 100%。
  const value =
    node.progress === null
      ? null
      : node.remainingQty === '0'
        ? 100
        : Math.min(99.9, Math.round(node.progress * 1000) / 10)
  const percent = value === null ? '—' : value === 0 && parseDec(node.filledQty)?.gt(0) ? '<0.1%' : value + '%'
  const bps = node.scope === 'parent' ? slippageBps(node.slippage) : null
  const cost =
    bps === null
      ? ''
      : bps.startsWith('+')
        ? t`差 ${bps.slice(1)} 基点`
        : bps.startsWith('-')
          ? t`好 ${bps.slice(1)} 基点`
          : t`与到达价持平`
  const text = [scope, reason, ratio, percent, remaining && t`余 ${remaining}`, cost && t`相对到达价${cost}`]
    .filter(Boolean)
    .join(' · ')
  return { scope, reason, ratio, remaining, value, percent, text, cost }
}

/** 委托表、追踪摘要和明细都用同一口径。展开与追踪为两个独立的焦点，不接交易控件。 */
export function OrderProgressCell(
  props: Display & {
    mode?: 'row' | 'summary' | 'detail'
    disclosure?: { count: number; expanded: boolean; toggle: () => void }
    onTrace?: () => void
  },
) {
  const { node, spec, mode = 'row', disclosure, onTrace } = props
  const { scope, reason, ratio, remaining, value, percent, text, cost } = progressLabel(props)
  const code = instrumentCode(node.order.instrument)
  const summary = mode === 'summary'
  const identity = JSON.stringify([
    node.order.accountId,
    node.order.id,
    node.scope,
    spec?.ref,
    spec?.contractSize,
    node.targetQty,
  ])
  const meter = (
    <>
      {mode !== 'detail' && <span className="kc-op-kind">{scope}</span>}
      {value !== null && (
        <>
          <span className="kc-op-percent" aria-hidden="true">
            <RollingText key={identity} text={percent} value={value} animate />
          </span>
          <Progress key={identity} aria-label={t`${code} ${scope}成交进度`} aria-valuetext={text} value={value} />
        </>
      )}
      <span className="kc-op-qty">{ratio}</span>
      {remaining && mode !== 'detail' && <span className="kc-op-left">{t`余 ${remaining}`}</span>}
      {cost && mode === 'row' && (
        <span className="kc-op-cost" data-tone={slippageTone(node.slippage)}>
          {cost}
        </span>
      )}
      {reason && <span className="kc-op-reason">{reason}</span>}
    </>
  )
  return (
    <MotionPreference value="system">
      <div className={`kc-op is-${mode}`} data-order={node.order.id} data-scope={node.scope} title={text}>
        {disclosure && (
          <button
            type="button"
            className="kc-op-toggle"
            aria-expanded={disclosure.expanded}
            aria-label={
              disclosure.expanded
                ? t`收起 ${code} 的 ${disclosure.count} 笔子单`
                : t`展开 ${code} 的 ${disclosure.count} 笔子单`
            }
            onClick={(event) => {
              event.stopPropagation()
              disclosure.toggle()
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <ChevronRight size={13} aria-hidden="true" />
            {disclosure.count}
          </button>
        )}
        {onTrace ? (
          <button
            type="button"
            className="kc-op-read"
            aria-label={t`追踪 ${code} ${text}`}
            onClick={(event) => {
              event.stopPropagation()
              onTrace()
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {meter}
          </button>
        ) : (
          <div className="kc-op-read">{meter}</div>
        )}
        {summary && node.children.length > 0 && (
          <span className="kc-op-count">{t`共 ${node.children.length} 笔子单`}</span>
        )}
      </div>
    </MotionPreference>
  )
}
