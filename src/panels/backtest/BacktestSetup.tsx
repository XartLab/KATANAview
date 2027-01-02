// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { frameLabel } from '@katanaview/market/frames'
import { useState } from 'react'
import { MAX_CAPITAL, SCRIPT_REF } from '../../analysis/script/definition'
import { EXAMPLE_SCRIPTS, PINE_STRATEGY_EXAMPLES } from '../../analysis/script/examples'
import { OKX_SERVICE_SOURCE } from '../../connections/connect/okx-account'
import { useServiceSources } from '../../connections/sources/data-sources'
import { textOf } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'
import { Select } from '../../ui/Select'
import { SearchSelect } from '../../ui/SearchSelect'
import {
  exampleName,
  exampleReportName,
  STRATEGY_GROUP_NAMES,
  STRATEGY_GROUP_OF,
  TV_LABELS,
} from '../../analysis/script/strategy-labels'
import { chartFrame } from '../kit/chart-interval'
import { usePanelHost } from '../kit/host'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { useLocalServiceDisconnected } from '../kit/use-service-down'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { LayerVersion, PanelAction, PanelContext, PanelInstance } from '../kit/types'
import { StarterRows } from './StarterRows'
import { engineBar, isTsmomSymbol, TSMOM, tsmomScript } from './tsmom'
import '../../styles/contour-ground.css'

const strategies = [...EXAMPLE_SCRIPTS, ...PINE_STRATEGY_EXAMPLES].filter((item) => exampleReportName(item.id))

/** 图上的周期引擎跑不了时换成日线：引擎里这个策略默认就是日线。 */
const FALLBACK_FRAME = 'D'

export function BacktestSetup({
  ctx,
  charts,
  replace,
  onRun,
  onCancel,
}: {
  ctx: PanelContext
  charts: PanelInstance[]
  /** 只允许替换正在看的原样内置策略。 */
  replace?: Pick<StrategyRun, 'chartId' | 'layerId'>
  onRun: (key: string) => void
  onCancel?: () => void
}) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const [chartId, setChartId] = useState<string | null>(null)
  const [capital, setCapital] = useState(Number(TSMOM.params.capital))
  const [failure, setFailure] = useState<string | null>(null)
  const chart = charts.find((item) => item.id === chartId) ?? charts.find((item) => item.symbol) ?? charts[0]
  // 图上的品种和周期引擎跑得了就照图上的跑，跑不了的那项才换。
  const symbol = chart?.symbol && isTsmomSymbol(chart.symbol) ? chart.symbol : TSMOM.symbol
  const timeframe = (chart && engineBar(chart.config.settings) && chartFrame(chart.config.settings)) || FALLBACK_FRAME
  const frame = textOf(frameLabel(timeframe))
  const resolved = useResolvedSymbol(symbol, chart?.id)
  const serviceDown = useLocalServiceDisconnected() || resolved.state === 'serviceDown'
  const okx = useServiceSources().find((source) => source.id === OKX_SERVICE_SOURCE && source.state === 'ready')
  const ready = resolved.state === 'ready' && resolved.source.id === OKX_SERVICE_SOURCE
  const script = ready ? tsmomScript(capital, resolved.instrument) : null
  const code = resolved.state === 'ready' ? resolved.instrument.code : symbol
  const matches = chart && symbol === chart.symbol && !!engineBar(chart.config.settings)
  const existing = (source: string, ref: string = SCRIPT_REF) =>
    chart?.config.layers.find(
      (layer) => layer.ref === ref && layer.script === source && !Object.keys(layer.params ?? {}).length,
    )
  const start = (source: string, ref: string = SCRIPT_REF) => {
    if (!chart) return
    const apply = (action: PanelAction) => {
      const result = host.panelAction(chart.id, action)
      setFailure(result.ok ? null : result.message)
      return result
    }
    if (source === script && !matches) {
      const changes: PanelAction[] = [
        { type: 'symbol', symbol },
        { type: 'set', key: 'barType', value: 'time' },
        { type: 'set', key: 'timeframe', value: timeframe },
      ]
      if (!changes.every((action) => apply(action).ok)) return
    }
    const layer = existing(source, ref)
    if (layer) {
      if (layer.hidden && !apply({ type: 'layer', id: layer.id, hidden: false }).ok) return
      onRun(`${chart.id}:${layer.id}`)
      return
    }
    // 换同类脚本会覆盖 before，跨类则会删除整层。两份都必须是原样示例。
    const target =
      replace && replace.chartId === chart.id
        ? chart.config.layers.find((item) => item.id === replace.layerId)
        : undefined
    const pristine = (version: LayerVersion) =>
      !Object.keys(version.params ?? {}).length &&
      (strategies.some((item) => (item.ref ?? SCRIPT_REF) === target?.ref && item.script === version.script) ||
        (target?.ref === SCRIPT_REF &&
          resolved.state === 'ready' &&
          version.script === tsmomScript(Number(TSMOM.params.capital), resolved.instrument)))
    const replaced = target && pristine(target) && (!target.before || pristine(target.before)) ? target : undefined
    if (replaced?.ref === ref) {
      if (apply({ type: 'layer', id: replaced.id, script: source, params: {} }).ok) onRun(`${chart.id}:${replaced.id}`)
      return
    }
    // 换的是另一种脚本（脚本图层与 Pine 图层不能互相换源码）：先收掉看着的那一层，再加新的。
    if (replaced && !apply({ type: 'layer', id: replaced.id, remove: true }).ok) return
    const added = apply({ type: 'addLayer', ref, script: source })
    if (added.ok) onRun(`${chart.id}:${added.id}`)
  }
  return (
    <div className="kc-backtest kc-contour">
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
          {!serviceDown && !onCancel && (
            <StarterRows chart={chart} workspaceId={ctx.workspaceId} onFailure={setFailure} />
          )}
          <div className="kc-backtest-bar">
            <strong>{t`时间序列动量`}</strong>
            <span>{TSMOM.strategyId}</span>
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
            {script && !serviceDown && (
              <Button size="sm" onClick={() => start(script)}>
                {matches ? t`回测时间序列动量` : t`切到 ${code} · ${frame} 并回测`}
              </Button>
            )}
            {!serviceDown && resolved.state === 'offline' && okx && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => host.setConnection(okx.id, true)}
              >{t`连接 OKX 行情`}</Button>
            )}
          </div>
          <p className="kc-backtest-note">
            {serviceDown
              ? t`本机服务断了，正在重连，连上后自动恢复。`
              : ready
                ? t`${textOf(resolved.source.name)} · ${code} · ${frame} · 只做多 · 回看 1 根 · 窗口 2 根 · 目标波 20% · 杠杆 1 倍`
                : resolved.state === 'loading'
                  ? t`正在读取 OKX 品种目录…`
                  : t`请连接 OKX 行情并确认目录里有 ${symbol}。`}
          </p>
          {resolved.state === 'failed' && <p role="alert">{resolved.message}</p>}
          {chart.symbol && (
            <div className="kc-backtest-bar">
              {t`当前图表策略`}
              {/* 起点那几行已经有均线和突破，只在换策略时留着这两个。 */}
              {onCancel &&
                EXAMPLE_SCRIPTS.filter((item) => item.id === 'ma-cross' || item.id === 'turtle').map(
                  ({ id, script: source }) => (
                    <Button key={id} size="sm" onClick={() => start(source)}>
                      {id === 'ma-cross' ? t`均线交叉` : t`海龟突破`}
                    </Button>
                  ),
                )}
              <SearchSelect
                value={null}
                label={t`更多回测策略`}
                placeholder={t`更多策略（含 TradingView 内置）`}
                searchPlaceholder={t`搜索策略，中英文名都行`}
                empty={t`没有匹配的策略`}
                width={260}
                options={strategies.map((item) => {
                  const group = STRATEGY_GROUP_OF[item.id]
                  const note =
                    item.id in TV_LABELS ? i18n._(TV_LABELS[item.id as keyof typeof TV_LABELS].note) : undefined
                  return {
                    id: item.id,
                    text: i18n._(exampleName(item.id)),
                    description: note,
                    keywords: [item.id],
                    group: group ? i18n._(STRATEGY_GROUP_NAMES[group]) : undefined,
                  }
                })}
                onValue={(id) => {
                  const picked = strategies.find((item) => item.id === id)
                  if (picked) start(picked.script, picked.ref ?? SCRIPT_REF)
                }}
              />
            </div>
          )}
        </>
      )}
      <p className="kc-backtest-note">{t`回测用一段固定的历史行情，跑完可以改区间；不向交易账户下单。`}</p>
      {failure && <p role="alert">{failure}</p>}
    </div>
  )
}
