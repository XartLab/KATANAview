// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { MAX_CAPITAL, SCRIPT_REF } from '../../analysis/script/definition'
import { EXAMPLE_SCRIPTS } from '../../analysis/script/examples'
import { OKX_SERVICE_SOURCE } from '../../connections/connect/okx-account'
import { useServiceSources } from '../../connections/sources/data-sources'
import { textOf } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'
import { Select } from '../../ui/Select'
import { usePanelHost } from '../kit/host'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import type { PanelAction, PanelContext, PanelInstance } from '../kit/types'
import { isMinuteChart, TSMOM, tsmomScript } from './tsmom'

export function BacktestSetup({
  ctx,
  charts,
  onRun,
  onCancel,
}: {
  ctx: PanelContext
  charts: PanelInstance[]
  onRun: (key: string) => void
  onCancel?: () => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [chartId, setChartId] = useState<string | null>(null)
  const [capital, setCapital] = useState(Number(TSMOM.params.capital))
  const [failure, setFailure] = useState<string | null>(null)
  const chart = charts.find((item) => item.id === chartId) ?? charts.find((item) => item.symbol) ?? charts[0]
  const resolved = useResolvedSymbol(TSMOM.symbol, chart?.id)
  const okx = useServiceSources().find((source) => source.id === OKX_SERVICE_SOURCE && source.state === 'ready')
  const ready = resolved.state === 'ready' && resolved.source.id === OKX_SERVICE_SOURCE
  const script = ready ? tsmomScript(capital, resolved.instrument) : null
  const matches = chart && isMinuteChart(chart)
  const existing = (source: string) =>
    chart?.config.layers.find((layer) => layer.ref === SCRIPT_REF && layer.script === source)
  const waiting = script && matches && existing(script)?.hidden === false && !onCancel
  const start = (source: string) => {
    if (!chart) return
    const apply = (action: PanelAction) => {
      const result = host.panelAction(chart.id, action)
      setFailure(result.ok ? null : result.message)
      return result
    }
    if (source === script && !matches) {
      if (chart.symbol !== TSMOM.symbol && !apply({ type: 'symbol', symbol: TSMOM.symbol }).ok) return
      if (
        chart.config.settings.barType &&
        chart.config.settings.barType !== 'time' &&
        !apply({ type: 'set', key: 'barType', value: 'time' }).ok
      )
        return
      if (!apply({ type: 'set', key: 'timeframe', value: 'M1' }).ok) return
    }
    const layer = existing(source)
    if (layer) {
      if (layer.hidden && !apply({ type: 'layer', id: layer.id, hidden: false }).ok) return
      onRun(`${chart.id}:${layer.id}`)
      return
    }
    const added = apply({ type: 'addLayer', ref: SCRIPT_REF, script: source })
    if (added.ok) onRun(`${chart.id}:${added.id}`)
  }
  return (
    <div className="kc-backtest">
      <div className="kc-backtest-bar">
        <strong>{t`选择回测策略`}</strong>
        {charts.length > 1 ? (
          <Select
            label={t`回测图表`}
            value={chart!.id}
            onValue={setChartId}
            options={charts.map((item, i) => [item.id, `${i + 1} · ${item.symbol ?? t`未选品种`}`] as const)}
          />
        ) : (
          <span>{chart?.symbol ?? t`未选品种`}</span>
        )}
        <Button
          size="sm"
          onClick={() => ctx.openDialog({ type: 'instruments', widgetId: chart?.id, placeChart: !chart })}
        >
          {t`选择品种`}
        </Button>
        <Button size="sm" variant="link" onClick={() => ctx.openDialog({ type: 'connections' })}>{t`行情连接`}</Button>
        {onCancel && <Button size="sm" onClick={onCancel}>{t`返回报告`}</Button>}
      </div>
      {chart && (
        <>
          <div className="kc-backtest-bar">
            <strong>{t`时间序列动量`}</strong>
            <span>
              {TSMOM.strategyId} · v{TSMOM.version}
            </span>
            <span className="kc-backtest-opt">
              {t`本金`}
              <NumberInput
                size="sm"
                width={124}
                label={t`本金`}
                unit="USDT"
                min={1}
                max={MAX_CAPITAL}
                value={capital}
                onValueChange={setCapital}
              />
            </span>
            {script && (
              <Button size="sm" variant="primary" disabled={!!waiting} onClick={() => start(script)}>
                {matches ? t`回测时间序列动量` : t`切换到 BTC 永续 1 分钟并回测`}
              </Button>
            )}
            {resolved.state === 'offline' && okx && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => host.setConnection(okx.id, true)}
              >{t`连接 OKX 行情`}</Button>
            )}
          </div>
          <p className="kc-backtest-note">
            {ready
              ? t`${textOf(resolved.source.name)} · ${resolved.instrument.code} · 1 分钟 · 只做多 · 回看 1 根 · 波动窗口 2 根 · 目标波动率 20% · 杠杆上限 1 倍`
              : resolved.state === 'loading'
                ? t`正在读取 OKX 品种目录…`
                : t`请连接 OKX 行情并确认目录中有 BTC/USDT 永续合约。`}
          </p>
          {waiting && <p role="status">{t`已添加策略，等待图表历史行情。`}</p>}
          {resolved.state === 'failed' && <p role="alert">{resolved.message}</p>}
          {chart.symbol && (
            <div className="kc-backtest-bar">
              {t`当前图表策略`}
              {EXAMPLE_SCRIPTS.filter((item) => item.id === 'ma-cross' || item.id === 'turtle').map(
                ({ id, script: source }) => (
                  <Button
                    key={id}
                    size="sm"
                    disabled={!onCancel && existing(source)?.hidden === false}
                    onClick={() => start(source)}
                  >
                    {id === 'ma-cross' ? t`均线交叉` : t`海龟突破`}
                  </Button>
                ),
              )}
            </div>
          )}
        </>
      )}
      <p className="kc-backtest-note">{t`使用图表已加载的历史行情回测，不向交易账户下单。`}</p>
      {failure && <p role="alert">{failure}</p>}
    </div>
  )
}
