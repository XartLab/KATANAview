// SPDX-License-Identifier: AGPL-3.0-only
import { MatrixHeat } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { mcPool, mcShares, type McFilter, type McStatistic } from '@katanaview/market/backtest-monte-carlo'
import { monthlyReturns } from '@katanaview/market/backtest-monthly'
import { useMemo, useState } from 'react'
import type { BacktestResult } from '../../connections/sources/research'
import { zonedClock } from '../../time/clock'
import { useDisplayZone } from '../../time/use-display-zone'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { signed } from '../kit/number-text'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { TrialPlot } from './TrialPlot'
import { useMonteCarlo } from './use-monte-carlo'
import '../../styles/backtest-trial.css'

// 照 NinjaTrader 8 的 Monte Carlo Simulation，横轴是分位位置，悬停显示实际比例。
// 官方帮助页没写模拟次数默认值，这里 1000（用户指定）。

const DEFAULT_SIMULATIONS = 1000

export function MonteCarloView({ result }: { result: BacktestResult }) {
  const { t } = useLingui()
  const [statistic, setStatistic] = useState<McStatistic>('profit')
  const [filter, setFilter] = useState<McFilter>({ results: 'all', side: 'all', dropWinPct: 0, dropLossPct: 0 })
  const [simulations, setSimulations] = useState(DEFAULT_SIMULATIONS)
  // 0 是默认：等于报告里已平仓的笔数。
  const [perRun, setPerRun] = useState(0)
  const closed = useMemo(() => result.trades.filter((trade) => !trade.open), [result.trades])
  const drawn = perRun > 0 ? perRun : closed.length
  const pool = useMemo(() => mcPool(closed, filter), [closed, filter])
  const mc = useMonteCarlo(pool, simulations, drawn, statistic)
  // 标题、曲线、读数、说明都从 mc.shown 取（算好的那一组），重算期间整体保持旧的，不混搭。
  const shown = mc.shown
  const shownStatistic = shown?.statistic ?? statistic
  const percentText = (share: number) => `${(share * 100).toFixed(1)}%`
  const off = t({ message: '关', context: 'exit rule off' })
  const percentField = (key: 'dropWinPct' | 'dropLossPct', caption: string, label: string) => (
    <NumberInput
      size="sm"
      width={124}
      caption={caption}
      unit="%"
      label={label}
      value={filter[key]}
      min={0}
      max={100}
      step={5}
      autoValue={0}
      autoText={off}
      onValueChange={(value) => setFilter({ ...filter, [key]: value })}
    />
  )
  return (
    <div className="kc-trial" data-trial="luck">
      {closed.length === 0 ? (
        <p className="kc-backtest-note">{t`还没有已平仓的交易可抽样。`}</p>
      ) : (
        <>
          <div className="kc-trial-bar" role="group" aria-label={t`蒙特卡洛参数`}>
            <Segmented
              size="sm"
              label={t`统计量`}
              value={statistic}
              onValue={(value) => setStatistic(value as McStatistic)}
              options={[
                ['profit', t`累计盈亏`],
                ['drawdown', t`最大回撤`],
              ]}
            />
            <Segmented
              size="sm"
              label={t`输赢`}
              value={filter.results}
              onValue={(value) => setFilter({ ...filter, results: value as McFilter['results'] })}
              options={[
                ['all', t`全部`],
                ['wins', t`只看赢`],
                ['losses', t`只看亏`],
              ]}
            />
            <Segmented
              size="sm"
              label={t`多空`}
              value={filter.side}
              onValue={(value) => setFilter({ ...filter, side: value as McFilter['side'] })}
              options={[
                ['all', t`多和空`],
                ['long', t`只看多`],
                ['short', t`只看空`],
              ]}
            />
            {percentField('dropWinPct', t`去盈利极端值`, t`去掉盈利极端值 %`)}
            {percentField('dropLossPct', t`去亏损极端值`, t`去掉亏损极端值 %`)}
            <NumberInput
              size="sm"
              width={128}
              caption={t`模拟次数`}
              label={t`模拟次数`}
              value={simulations}
              min={10}
              max={20000}
              step={100}
              onValueChange={(value) => setSimulations(Math.round(value))}
            />
            <NumberInput
              size="sm"
              width={128}
              caption={t`每次笔数`}
              label={t`每次模拟的笔数`}
              value={drawn}
              min={1}
              max={100000}
              step={Math.max(1, Math.round(closed.length / 10))}
              onValueChange={(value) => setPerRun(Math.round(value))}
            />
          </div>
          {pool.length === 0 ? (
            <p className="kc-backtest-note">{t`筛完没有交易可抽。`}</p>
          ) : (
            <div data-trial="mc" data-mc-ms={mc.ms.toFixed(2)} data-mc-pool={pool.length} data-mc-pending={mc.pending}>
              {shown && mc.curve.length > 0 && (
                <>
                  <TrialPlot
                    label={shownStatistic === 'profit' ? t`累计盈亏的模拟分布` : t`最大回撤的模拟分布`}
                    lines={[
                      {
                        id: 'mc',
                        name: shownStatistic === 'profit' ? t`累计盈亏` : t`最大回撤`,
                        className: 'kc-bt-line-1',
                        points: mc.curve.map((point) => ({ x: point.percent, y: point.value })),
                      },
                    ]}
                    xText={(x) => `${Math.round(x)}%`}
                    yText={signed}
                    reading={(index) => {
                      const value = mc.curve[index]!.value
                      const share = mcShares(mc.sorted, value)
                      const below = percentText(share.below)
                      const equal = percentText(share.equal)
                      const above = percentText(share.above)
                      return t`${signed(value)}：${below} 的模拟低于它，${equal} 等于，${above} 高于`
                    }}
                  />
                  <p className="kc-backtest-note">
                    {t`横轴：模拟结果从小到大排到第几成。有放回抽样，${shown.pool.length} 笔里每次抽 ${shown.trades} 笔，共 ${shown.simulations} 次。结果有并列时，读数里低于、等于、高于分开算。`}
                  </p>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

// 照 pyfolio 的月度收益热力图。没有已平仓交易时仍可单独查看逐月权益。
export function MonthlyReturnsView({ run, result }: { run: StrategyRun; result: BacktestResult }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const table = useMemo(() => {
    const clock = zonedClock(zone)
    return monthlyReturns(run.times, result.equity, run.initialCapital, (time) => {
      const { year, month } = clock.parts(time)
      return { year, month }
    })
  }, [run.times, run.initialCapital, result.equity, zone])
  return (
    <div className="kc-trial">
      <p className="kc-trial-title">{t`月度收益（%）`}</p>
      {table.rows.length === 0 ? (
        <p className="kc-backtest-note">{t`没有权益数据。`}</p>
      ) : (
        <div className="kc-trial-grid" data-trial="monthly">
          <MatrixHeat
            columns={Array.from({ length: 12 }, (_, month) => ({ id: String(month), label: String(month + 1) }))}
            rows={table.rows.map((row) => ({
              id: String(row.year),
              label: String(row.year),
              cells: row.months.map((value) => ({ value })),
            }))}
            sortable={false}
            scale="diverging"
            formatValue={(value) => value.toFixed(1)}
            labels={{
              grid: t`月度收益`,
              corner: t`年 / 月`,
              value: t`月收益 %`,
              legend: { low: t`亏损`, high: t`盈利` },
              empty: '',
              cell: (year, month, value) => `${year} · ${month} · ${value}%`,
            }}
          />
        </div>
      )}
    </div>
  )
}
