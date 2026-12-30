// SPDX-License-Identifier: AGPL-3.0-only
import { DecimalField } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import type { ExitMark } from '@katanaview/ledger'
import { Checkbox } from '../../ui/Checkbox'
import { Select } from '../../ui/Select'
import { nextMove, resolveRule, type AutoRule, type AutoUnit } from './auto-rule'

// 止损下面的两行，照 ATAS X 的 SL/TP 窗口 Simple 页（2026-12-29 看官方帮助的界面图）：自动保本（触发、偏移、单位）、
// 移动止损（每走、移动、单位）。没开止损时两行灰着。算法跟网关共用（packages/ledger/src/auto-stop.ts）。

export function AutoStopFields({
  value,
  change,
  enabled,
  tick,
  qty,
  stop,
  cost,
  long,
  last,
  running,
}: {
  value: AutoRule | undefined
  change: (next: AutoRule | undefined) => void
  /** 止损开着：这两项都是移动止损单，没有止损就没有可移的。 */
  enabled: boolean
  tick: string
  /** 仓位或这张单的数量；空着时用不了金额。 */
  qty: string
  stop: string
  cost: string
  long: boolean
  last: string | null
  /** 已经在跑的那条规则走到哪了（保本移过没有、移动止损的起点）；改过参数就不给。 */
  running?: ExitMark | undefined
}) {
  const { t } = useLingui()
  const { trailing, breakeven } = value ?? {}
  const put = (next: AutoRule) => change(next.trailing || next.breakeven ? next : undefined)
  const units = [
    ['ticks', t`跳`],
    ['percent', '%'],
    ['money', t`金额`],
  ] as const
  const unitOf = (id: string): AutoUnit => units.find(([unit]) => unit === id)?.[0] ?? 'ticks'
  const row = (
    name: string,
    hint: string,
    on: boolean,
    toggle: (next: boolean) => void,
    unit: AutoUnit,
    setUnit: (next: AutoUnit) => void,
    fields: readonly (readonly [string, string, (next: string) => void])[],
  ) => (
    <div className="kc-auto-row" role="group" aria-label={name} title={hint}>
      <Checkbox checked={on} disabled={!enabled && !on} onChange={toggle}>
        {name}
      </Checkbox>
      {fields.map(([label, text, set]) => (
        <div key={label} className="kc-auto-cell">
          <span className="kc-auto-label">{label}</span>
          <DecimalField
            label={`${name} · ${label}`}
            value={text}
            step={unit === 'percent' ? '0.1' : '1'}
            base="0"
            disabled={!on || !enabled}
            onValueChange={set}
          />
        </div>
      ))}
      <Select
        label={t`${name}的单位`}
        value={unit}
        options={units}
        disabled={!on || !enabled}
        disabledOptions={qty ? undefined : new Set(['money'])}
        onValue={(next) => setUnit(unitOf(next))}
      />
    </div>
  )
  const resolved = resolveRule(value, qty, tick)
  const move =
    resolved && enabled && !running?.watching && !running?.fault
      ? nextMove({ ...running, auto: resolved }, { stop, cost, tick, long, last })
      : null
  return (
    <div className="kc-auto-stop">
      {row(
        t`自动保本`,
        t`浮盈达到「触发」后，把止损移到开仓均价加「偏移」。只移一次。`,
        !!breakeven,
        (on) => put({ trailing, breakeven: on ? { unit: 'ticks', after: '', offset: '0' } : undefined }),
        breakeven?.unit ?? 'ticks',
        (unit) => breakeven && put({ trailing, breakeven: { ...breakeven, unit } }),
        [
          [
            t`触发`,
            breakeven?.after ?? '',
            (after) => breakeven && put({ trailing, breakeven: { ...breakeven, after } }),
          ],
          [
            t`偏移`,
            breakeven?.offset ?? '',
            (offset) => breakeven && put({ trailing, breakeven: { ...breakeven, offset } }),
          ],
        ],
      )}
      {row(
        t`移动止损`,
        t`价格每往有利方向走「每走」这么多，止损就跟着移「移动」这么多，可以移很多次。`,
        !!trailing,
        (on) => put({ breakeven, trailing: on ? { unit: 'ticks', distance: '', step: '' } : undefined }),
        trailing?.unit ?? 'ticks',
        (unit) => trailing && put({ breakeven, trailing: { ...trailing, unit } }),
        [
          [
            t`每走`,
            trailing?.distance ?? '',
            (distance) => trailing && put({ breakeven, trailing: { ...trailing, distance } }),
          ],
          [t`移动`, trailing?.step ?? '', (step) => trailing && put({ breakeven, trailing: { ...trailing, step } })],
        ],
      )}
      {!enabled ? (
        <p className="kc-auto-note">{t`先开止损，才能用自动保本和移动止损`}</p>
      ) : value && !resolved ? (
        <p className="kc-auto-note">{t`填正数，保本的偏移要小于触发`}</p>
      ) : (
        value && (
          <p className="kc-auto-note" role="status">
            {move && t`价到 ${move.at}，止损移到 ${move.stop}。`}
            {running?.breakevenDone && t`已保本。`}
            {t`本机服务关掉后不再移动，止损单留在原价。`}
          </p>
        )
      )}
    </div>
  )
}
