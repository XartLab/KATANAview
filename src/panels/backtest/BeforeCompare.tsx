// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { PnlText } from '@katana-ui/react/quotes'
import { useMemo, useState } from 'react'
import { Button } from '../../ui/Button'
import { DefinitionDiff } from '../../ui/DefinitionDiff'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { Layer, PanelAction } from '../kit/types'
import { paramChanges, runFigures, sourceText } from './before-model'
import { money, signed } from '../kit/number-text'
import { useInputName } from './use-optimize-labels'

/** 改过脚本或参数以后，写明跟上一次差多少、改了什么；能切回去，也能不比了。曲线里那条细线是上一次的权益。 */
export function BeforeCompare({
  run,
  layer,
  onLayer,
}: {
  run: StrategyRun
  layer: Layer
  onLayer: (action: Extract<PanelAction, { type: 'layer' }>) => void
}) {
  const { t } = useLingui()
  const nameOf = useInputName()
  const [open, setOpen] = useState(false)
  const { before } = layer
  const sources = useMemo(
    () => before && [sourceText(layer.ref, before.script), sourceText(layer.ref, layer.script)],
    [layer.ref, layer.script, before],
  )
  if (!before || !sources || run.status.kind !== 'done') return null
  const earlier = run.before?.status
  const now = runFigures(run.status.result, run.initialCapital)
  const was = earlier?.kind === 'done' ? runFigures(earlier.result, run.before!.initialCapital) : null
  const scriptChanged = sources[0] !== sources[1]
  const changes = paramChanges(layer, before).map(
    (item) => `${nameOf(item.title)} ${item.before ?? '—'} → ${item.after ?? '—'}`,
  )
  const rows = was && [
    { id: 'net', name: t`净盈亏`, was: signed(was.net), now: signed(now.net), delta: now.net - was.net },
    {
      id: 'drawdown',
      name: t`最大回撤`,
      was: money(was.drawdown),
      now: money(now.drawdown),
      delta: now.drawdown - was.drawdown,
    },
    { id: 'trades', name: t`平仓笔数`, was: String(was.trades), now: String(now.trades), delta: null },
  ]
  return (
    <section className="kc-bt-before" aria-label={t`跟上一次比`}>
      <div className="kc-backtest-bar">
        <strong>{t`跟上一次比`}</strong>
        {rows ? (
          rows.map((row) => (
            <span key={row.id} data-figure={row.id}>
              {row.name} {row.was} → <b>{row.now}</b>
              {row.delta !== null && row.delta !== 0 && (
                <>
                  {' '}
                  <PnlText value={row.delta}>{signed(row.delta)}</PnlText>
                </>
              )}
            </span>
          ))
        ) : (
          <span role="status">
            {earlier?.kind === 'error' ? t`上一次的没跑成：${earlier.message}` : t`正在用同一段行情重跑上一次的…`}
          </span>
        )}
      </div>
      <div className="kc-backtest-bar">
        <span className="kc-backtest-note" data-changes>
          {[...changes, ...(scriptChanged ? [t`脚本改过`] : [])].join(' · ')}
        </span>
        {scriptChanged && (
          <Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{t`看改了哪几行`}</Button>
        )}
        <Button
          size="sm"
          onClick={() =>
            onLayer({ type: 'layer', id: layer.id, script: before.script ?? '', params: before.params ?? {} })
          }
        >
          {t`切回上一次`}
        </Button>
        <Button size="sm" onClick={() => onLayer({ type: 'layer', id: layer.id, before: null })}>{t`不比了`}</Button>
      </div>
      {open && scriptChanged && (
        <DefinitionDiff name={run.title} before={sources[0]!} after={sources[1]!} language="katana-script" />
      )}
    </section>
  )
}
