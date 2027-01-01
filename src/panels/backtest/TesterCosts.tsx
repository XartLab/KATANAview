// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { MAX_COMMISSION_PERCENT, MAX_SLIPPAGE_TICKS } from '../../analysis/script/definition'
import { Button } from '../../ui/Button'
import { TextInput } from '../../ui/TextInput'
import { isPerpetual } from '../kit/order/backtest-costs'
import type { BacktestCosts } from '../kit/order/backtest-setup'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { SaveCosts } from './use-cost-lever'

export function TesterCosts({ run, saved, save }: { run: StrategyRun; saved: BacktestCosts; save: SaveCosts }) {
  const { t } = useLingui()
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<{ label: string; text: string } | null>(null)
  const perp = isPerpetual(run.symbol)
  const field = (label: string, key: 'capital' | 'commission' | 'slippage', mode?: BacktestCosts['mode']) => {
    const current = key === 'commission' && mode !== saved.mode ? undefined : saved[key]
    const fallback =
      key === 'capital'
        ? run.initialCapital
        : key === 'commission' && (mode || saved.mode)
          ? undefined
          : run.costs?.[key]
    return (
      <label key={label}>
        {label}
        <TextInput
          size="sm"
          inputMode="decimal"
          aria-label={label}
          value={draft?.label === label ? draft.text : (current ?? '')}
          placeholder={fallback == null ? '—' : String(fallback)}
          onChange={(e) => {
            setDraft({ label, text: e.currentTarget.value })
            const raw = e.currentTarget.value.trim(),
              n = raw === '' ? undefined : Number(raw)
            if (n !== undefined) {
              if (!Number.isFinite(n) || n < 0 || (key === 'capital' && n === 0))
                return setError(key === 'capital' ? t`本金必须大于 0` : t`请输入非负数`)
              if (key === 'slippage' && (!Number.isInteger(n) || n > MAX_SLIPPAGE_TICKS))
                return setError(t`滑点须为 0 至 ${MAX_SLIPPAGE_TICKS} 的整数`)
              if (key === 'commission' && !mode && n > MAX_COMMISSION_PERCENT)
                return setError(t`手续费不能超过 ${MAX_COMMISSION_PERCENT}`)
            }
            setError('')
            if (key === 'commission') {
              if (n === undefined && saved.mode !== mode) return
              save({ commission: n, mode: n === undefined ? undefined : mode })
            } else save({ [key]: n })
          }}
          onBlur={() => setDraft(null)}
        />
      </label>
    )
  }
  return (
    <section className="kc-tester-costs" aria-label={t`本金与成本`}>
      {field(t`初始资金`, 'capital')}
      {run.constraints?.kind !== 'applied' && field(perp ? t`统一费率 %` : t`佣金 %`, 'commission')}
      {!perp && run.origin === 'pine' && (
        <>
          {field(t`每张佣金`, 'commission', 'cash_per_contract')}
          {field(t`每单佣金`, 'commission', 'cash_per_order')}
        </>
      )}
      {field(t`滑点（跳）`, 'slippage')}
      <Button
        size="sm"
        onClick={() => {
          setError('')
          setDraft(null)
          save({ capital: undefined, commission: undefined, mode: undefined, slippage: undefined, funding: undefined })
        }}
      >{t`恢复脚本里的值`}</Button>
      {error && <span role="alert">{error}</span>}
      <small>
        {perp
          ? t`仅本图 · 挂单和吃单使用同一费率`
          : run.origin === 'pine'
            ? t`仅本图 · 三种佣金取最后编辑的一种`
            : t`仅本图`}
      </small>
    </section>
  )
}
