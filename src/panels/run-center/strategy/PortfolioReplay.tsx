// SPDX-License-Identifier: AGPL-3.0-only
import { PortfolioReplayAudit } from './PortfolioReplayAudit'
import { useEffect, useEffectEvent, useState } from 'react'
import { useSelector } from '@tanstack/react-store'
import type { AdjustFactor } from '@katanaview/market/adjust'
import { openSourceIds } from '../../../connections/connect/connection'
import { useServiceSources } from '../../../connections/sources/data-sources'
import { liveSourceFor } from '../../../connections/sources/sources'
import { serviceSources } from '../../../connections/sources/service-sources'
import { usePanelHost } from '../../kit/host'
import { isAshare } from '../../ledger-tables/nav-view'
import { useLingui } from '@lingui/react/macro'
import { dec } from '@katanaview/ledger'
import { useDisplayZone } from '../../../time/use-display-zone'
import { formatDate } from '../../../time/format'
import { NumberInput } from '../../../ui/NumberInput'
import { Button } from '../../../ui/Button'
import { ListTable } from '../../kit/table/ListTable'
import { pct } from '../../ledger-tables/rebalance-rows'
import type { Asset, Constraints, alignedReturns } from './portfolio-optimizer'
import {
  adjustedSeries,
  dayLiquidity,
  replayAllocation,
  trainPortfolio,
  capacityEdge,
  replayAttribution,
} from './portfolio-replay'

type Props = ReturnType<typeof alignedReturns> & {
  assets: Asset[]
  symbols: string[]
  inspect: (instrument: string) => void
  rules: Constraints
  prices: Parameters<typeof dayLiquidity>[1]
  currency: string
  base: string
  target: { id: string; updatedAt: number }
  knownUnits: boolean
}
// 与 useManyDayCloses 相同的行情连接。只在要求复权时读因子，不把读取失败当成无除权。
function useReplayFactors(symbols: string[], enabled: boolean, last: number | undefined) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  useServiceSources()
  const requests = symbols.map((symbol) => ({
    symbol,
    source: isAshare(symbol) ? liveSourceFor(symbol, connections)?.id : null,
  }))
  const key = enabled ? JSON.stringify([requests, last]) : null
  const [state, setState] = useState<{ key: string; values: AdjustFactor[][] | null }>()
  const current = useEffectEvent(() => requests)
  useEffect(() => {
    if (!key) return
    const controller = new AbortController()
    void Promise.all(
      current().map(async ({ symbol, source }) => {
        if (source === null) return []
        const query = source && serviceSources.query(source)
        if (!query) throw Error(symbol)
        const table = await query('cn.adjustFactors', { symbol }, controller.signal)
        if (table.dataset !== 'cn.adjustFactors' || table.source.fallback || table.source.incomplete)
          throw Error(symbol)
        return table.rows.map((row) => ({
          time: typeof row.date === 'number' ? row.date : NaN,
          factor: typeof row.factor === 'number' ? row.factor : NaN,
        }))
      }),
    ).then(
      (values) => {
        if (!controller.signal.aborted) setState({ key, values })
      },
      () => {
        if (!controller.signal.aborted) setState({ key, values: null })
      },
    )
    return () => controller.abort()
  }, [key])
  return state && state.key === key ? state.values : undefined
}

const money = (n: number) => dec(String(n)).toFormat(2)
const bp = (value: number | null) => (value === null ? '—' : (value * 10000).toFixed(3))
export function PortfolioReplay({
  target,
  series,
  periods,
  assets,
  rules,
  prices,
  currency,
  base,
  knownUnits,
  symbols,
  inspect,
}: Props) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [size, setSize] = useState<number>()
  const [scenario, setScenario] = useState('1×')
  const [chosen, setChosen] = useState<string>()
  const [participation, setParticipation] = useState(100)
  const [stress, setStress] = useState(false)
  const [strength, setStrength] = useState(10)
  const [retained, setRetained] = useState(50)

  const capital = size ?? Number(base)
  const [adjust, setAdjust] = useState(false)
  const canAdjust = symbols.some(isAshare)
  const enabled = canAdjust && adjust
  const factors = useReplayFactors(symbols, enabled, periods.at(-1)?.end)
  const returns = enabled ? factors && adjustedSeries(periods, series, prices, factors) : series
  const adjustment = canAdjust && (
    <div className="kc-cost-chips">
      <Button size="sm" aria-pressed={enabled} onClick={() => setAdjust(!enabled)}>{t`A 股后复权`}</Button>
      {enabled && returns && t`按生效日调整收益，容量仍按不复权价乘成交量，未另记现金分红。`}
    </div>
  )
  if (!returns)
    return (
      <>
        {adjustment}
        <div role="status" className="kc-gate-missing">
          {factors === undefined ? t`正在读取同源复权因子` : t`复权因子缺失或无法与交易日配对，请切回原始价格`}
        </div>
      </>
    )
  const fit = trainPortfolio(assets, returns, periods, rules)
  if (fit.issue)
    return (
      <>
        {adjustment}
        <div role="status" className="kc-gate-missing">
          {fit.issue === 'history'
            ? t`样本内至少需要 20 段同步收益`
            : fit.issue === 'gap'
              ? t`样本外收盘时段不连续，无法接续持仓`
              : t`样本内约束没有可用解，请调整权重或上限`}
        </div>
      </>
    )
  const goals = assets.map((a) => a.goal)
  const flow = knownUnits ? dayLiquidity(fit.periods, prices) : null
  const stressed = stress && !!flow
  const impactBp = stressed ? strength : 0
  const liquidityPct = stressed ? retained : 100
  const first = formatDate(periods[0].start, zone)
  const split = formatDate(fit.periods[0].start, zone)
  const end = formatDate(fit.periods[fit.periods.length - 1].end, zone)
  const baseline = replayAllocation(goals, goals, fit.returns, capital, rules.feeBp)
  const model = replayAllocation(goals, fit.weights, fit.returns, capital, rules.feeBp)
  if (!baseline || !model)
    return (
      <>
        {adjustment}
        <div className="kc-gate-missing" role="status">{t`请核对资金、费用与收益序列`}</div>
      </>
    )
  const scales = flow
    ? [1, 10, 100].flatMap((multiplier) => {
        const amount = capital * multiplier
        const scenario = replayAllocation(goals, fit.weights, fit.returns, amount, rules.feeBp, {
          flow,
          participation,
          impactBp,
          liquidityPct,
        })
        return scenario ? [{ label: multiplier + '×', amount, ...scenario }] : []
      })
    : []
  const rows = [
    { label: t`目标组合`, amount: capital, ...baseline },
    { label: t`求解组合`, amount: capital, ...model },
    ...scales,
  ]
  const edge = flow && capacityEdge(model.path, flow, participation, liquidityPct)
  const selected = rows.find((r) => r.label === scenario) ?? rows[1]
  const report = replayAttribution(selected.path, baseline.path)!
  const detail = report.parts.map((item, i) => ({ ...item, name: symbols[i] }))
  const at = (day: number) => formatDate(fit.periods[day].end, zone)
  const asset = chosen ? symbols.indexOf(chosen) : -1
  const history =
    asset < 0
      ? []
      : selected.path.map((point, day) => ({
          day,
          ...point.legs[asset],
          tail: report.tail.some((row) => row.day === day),
          dailyVolume: flow ? flow[day][asset] * (liquidityPct / 100) : null,
          cash: point.cash,
        }))
  return (
    <>
      {adjustment}
      <div className="kc-cost-chips">
        {t`起始资金`}{' '}
        <NumberInput label={t`起始资金`} value={capital} min={0.01} step={1} width={145} size="sm" onValue={setSize} />{' '}
        {currency}
        {t`日成交参与上限`}{' '}
        <NumberInput
          label={t`日成交参与上限`}
          value={participation}
          min={0.01}
          max={100}
          step={0.1}
          width={95}
          unit="%"
          size="sm"
          onValue={setParticipation}
        />
        {flow && (
          <Button
            size="sm"
            aria-pressed={stress}
            onClick={() => {
              setStress(!stress)
              if (!stress && !scales.some((r) => r.label === scenario)) setScenario('1×')
            }}
          >{t`流动性压力情景`}</Button>
        )}
      </div>
      {flow && stressed && (
        <>
          <div className="kc-cost-chips">
            {t`满参与冲击`}
            <NumberInput
              size="sm"
              label={t`满参与冲击`}
              value={strength}
              width={100}
              unit="bp"
              min={0}
              max={9999}
              step={1}
              onValue={setStrength}
            />
            {t`压力下日量保留`}
            <NumberInput
              size="sm"
              label={t`压力下日量保留`}
              value={retained}
              width={92}
              unit="%"
              min={0}
              max={100}
              step={5}
              onValue={setRetained}
            />
          </div>
          <div className="kc-cost-note">{t`仅倍数行施压。冲击费率按满参与冲击乘实际成交占压力后日量比例的平方根估算。先扣卖出费用与冲击，再按剩余资金等比例缩减买单。资金临界值按冲击前的需求计算。`}</div>
          {scales.length === 0 && (
            <div
              role="status"
              className="kc-gate-missing"
            >{t`压力情景不可用，请检查资金与费率，满参与冲击和基础费率之和须小于 10000 bp`}</div>
          )}
        </>
      )}
      <div className="kc-cost-note">
        {t`样本内 70%`} {first} – {split} · {fit.cut} {t`段`} · {t`样本外 30%`} {split} – {end} · {fit.periods.length}{' '}
        {t`段`}
      </div>
      <PortfolioReplayAudit
        key={target.id}
        input={{
          target: { id: target.id, updatedAt: target.updatedAt },
          symbols,
          assets,
          series: returns,
          periods,
          rules,
          adjusted: enabled,
          capital,
          currency,
          capacity: flow ? { flow, participation, impactBp, liquidityPct } : undefined,
        }}
      />
      <ListTable
        label={t`资金规模与可成交量`}
        rows={rows}
        rowId={(r) => r.label}
        columns={[
          {
            id: 'scale',
            label: t`方案`,
            width: 105,
            cell: (r) => (
              <Button size="sm" aria-pressed={r.label === selected.label} onClick={() => setScenario(r.label)}>
                {r.label}
              </Button>
            ),
          },
          { id: 'capital', label: currency, width: 123, align: 'end', cell: (r) => money(r.amount) },
          { id: 'ret', label: t`样本外收益`, width: 110, align: 'end', cell: (r) => pct(r.change) },
          { id: 'drawdown', label: t`最大回撤`, width: 96, align: 'end', cell: (r) => pct(r.drawdown) },
          { id: 'fee', label: t`试算成本`, width: 101, align: 'end', cell: (r) => money(r.cost) },
          { id: 'volume', label: t`拟成交额`, width: 112, align: 'end', cell: (r) => money(r.traded) },
          { id: 'cover', label: t`需求覆盖`, width: 98, align: 'end', cell: (r) => pct(r.covered) },
          { id: 'capped', label: t`未足额天数`, width: 105, align: 'end', cell: (r) => String(r.constrained) },
          ...(stressed
            ? [
                {
                  id: 'commission',
                  label: t`基础费用`,
                  width: 100,
                  align: 'end' as const,
                  cell: (r: typeof selected) => money(r.commission),
                },
                {
                  id: 'impact',
                  label: t`冲击成本`,
                  width: 100,
                  align: 'end' as const,
                  cell: (r: typeof selected) => money(r.impact),
                },
              ]
            : []),
        ]}
      />
      {edge && (
        <div className="kc-cost-chips">
          {t`首次触及日量上限的起始资金`} {money(edge.capital)} {currency} ·
          <Button
            size="sm"
            onClick={() => {
              setChosen(symbols[edge.asset])
              setScenario('1×')
            }}
          >
            {symbols[edge.asset]}
          </Button>
          {at(edge.day)} · {t`当日可参与额`} {money(edge.permitted)}
        </div>
      )}
      <div className="kc-cost-chips">
        <strong>{selected.label}</strong>
        {t`日波动`} {bp(report.volatility)} bp · {t`相对目标日跟踪误差`} {bp(report.tracking)} bp · {t`尾部损失`}{' '}
        {bp(report.loss)} bp
      </div>
      {flow && stressed && scales.includes(selected) && (
        <div role="status" aria-label={t`流动性压力结果`} className="kc-cost-chips">
          {selected.label} · {t`日量保留`} {liquidityPct}% · {t`基础费用`} {money(selected.commission)} · {t`冲击成本`}{' '}
          {money(selected.impact)} · {t`试算成本`} {money(selected.cost)} {currency}
        </div>
      )}
      <ListTable
        label={t`样本外风险与容量归因`}
        rows={detail}
        rowId={(r) => r.name}
        columns={[
          {
            id: 'asset',
            label: t`品种`,
            width: 137,
            cell: (r) => (
              <Button
                size="sm"
                aria-pressed={chosen === r.name}
                onClick={() => setChosen(chosen === r.name ? undefined : r.name)}
              >
                {r.name}
              </Button>
            ),
          },
          { id: 'net', label: t`净损益` + ' · ' + currency, width: 111, align: 'end', cell: (r) => money(r.net) },
          { id: 'fees', label: t`试算成本`, width: 89, align: 'end', cell: (r) => money(r.cost) },
          { id: 'volume', label: t`日量缺口`, width: 111, align: 'end', cell: (r) => money(r.volumeGap) },
          { id: 'funds', label: t`现金缺口`, width: 111, align: 'end', cell: (r) => money(r.cashGap) },
          { id: 'risk', label: t`波动贡献 bp`, width: 106, align: 'end', cell: (r) => bp(r.risk) },
          { id: 'active', label: t`跟踪贡献 bp`, width: 106, align: 'end', cell: (r) => bp(r.active) },
          { id: 'loss', label: t`尾部贡献 bp`, width: 106, align: 'end', cell: (r) => bp(r.loss) },
          ...(stressed
            ? [
                {
                  id: 'commission',
                  label: t`基础费用`,
                  width: 98,
                  align: 'end' as const,
                  cell: (r: (typeof detail)[number]) => money(r.commission),
                },
                {
                  id: 'impact',
                  label: t`冲击成本`,
                  width: 99,
                  align: 'end' as const,
                  cell: (r: (typeof detail)[number]) => money(r.impact),
                },
              ]
            : []),
        ]}
      />
      {asset >= 0 && (
        <>
          <div className="kc-cost-chips">
            <strong>{chosen}</strong> · {t`未足额天数`} {detail[asset].blockedDays}
            <Button size="sm" onClick={() => inspect(symbols[asset])}>{t`查看当前持仓`}</Button>
          </div>
          <ListTable
            label={t`样本外逐日成交与缺口`}
            rows={history}
            rowId={(r) => String(r.day)}
            columns={[
              { id: 'date', label: t`收盘日`, width: 131, cell: (r) => at(r.day) + (r.tail ? ' · ' + t`尾部` : '') },
              { id: 'start', label: t`期初权重`, width: 91, align: 'end', cell: (r) => pct(r.weight) },
              { id: 'requested', label: t`拟买卖额`, width: 112, align: 'end', cell: (r) => money(r.request) },
              { id: 'filled', label: t`模拟成交额`, width: 112, align: 'end', cell: (r) => money(r.trade) },
              { id: 'flow', label: t`日量缺口`, width: 93, align: 'end', cell: (r) => money(r.volumeGap) },
              { id: 'cash', label: t`现金缺口`, width: 93, align: 'end', cell: (r) => money(r.cashGap) },
              { id: 'fee', label: t`试算成本`, width: 86, align: 'end', cell: (r) => money(r.cost) },
              { id: 'net', label: t`当日净损益`, width: 105, align: 'end', cell: (r) => money(r.net) },
              ...(stressed && scales.includes(selected)
                ? [
                    {
                      id: 'daily-flow',
                      label: t`压力后日量金额`,
                      width: 123,
                      align: 'end' as const,
                      cell: (r: (typeof history)[number]) => (r.dailyVolume === null ? '—' : money(r.dailyVolume)),
                    },
                    {
                      id: 'part',
                      label: t`实际参与率`,
                      width: 99,
                      align: 'end' as const,
                      cell: (r: (typeof history)[number]) => pct(r.participation),
                    },
                    {
                      id: 'commission',
                      label: t`基础费用`,
                      width: 92,
                      align: 'end' as const,
                      cell: (r: (typeof history)[number]) => money(r.commission),
                    },
                    {
                      id: 'impact',
                      label: t`冲击成本`,
                      width: 92,
                      align: 'end' as const,
                      cell: (r: (typeof history)[number]) => money(r.impact),
                    },
                    {
                      id: 'endcash',
                      label: t`期末现金`,
                      width: 118,
                      align: 'end' as const,
                      cell: (r: (typeof history)[number]) => money(r.cash),
                    },
                  ]
                : []),
            ]}
          />
        </>
      )}
      <div className="kc-cost-note">{t`选方案与品种查看每日成交，卖出为负。先扣日量限制，再计算资金不足的未成交额。按逐日变动持仓核对相对不限量目标的含费跟踪误差和最差 5% 时段。资金临界值取不限量需求中最紧的一笔。`}</div>
      {!flow && <div role="status" className="kc-gate-missing">{t`缺同期成交量或数量单位，无法比较放大后的容量`}</div>}
      <div className="kc-cost-note">{t`样本内拟合后固定权重，样本外从目标持仓出发。每日收盘计算调整量，下一收盘先卖后买，使用假设单边成本。前两行不限制日量，倍数行用日成交量乘收盘价估算参与额。未模拟整手、盘口冲击、分红或涨跌停。`}</div>
    </>
  )
}
