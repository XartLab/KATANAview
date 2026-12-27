// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { PanelState } from '../kit/PanelState'
import { ListTable } from '../kit/table/ListTable'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { BacktestResult } from '../../connections/sources/research'
import { useBasisText } from './BacktestRules'
import { exitSummary, type ExitRow, type ExitRowId } from './exit-model'
import '../../styles/backtest-rules.css'

// 回测报告的「成交约束」页（#2170 起，#3039 加出场原因与离场规则）：三块，从结果到规则——
// 1. 出场原因：每个原因几笔、赢几笔、净盈亏合计与平均（涨跌色跟用户的涨跌配色），被涨跌停或 T+1 推迟的单列一行写比原定价多卖少卖了多少；
// 2. 约束挡下的：涨停买不进、跌停卖不出、T+1 挡住各几次，滑点与费用各花了多少；
// 3. 规则与口径：这次用的交收、涨跌幅、申报单位、费率、离场规则、滑点与价格口径（按前复权 / 不复权回测与最近一次因子日期）。
// 宽的时候 1、2 在左、3 在右（容器查询，backtest-rules.css）；窄的时候从上到下。

const money = (value: number) => (Number.isFinite(value) ? value.toFixed(2) : '—')
const signed = (value: number) => (value > 0 ? `+${money(value)}` : money(value))
const tone = (value: number) => (value > 0 ? 'up' : value < 0 ? 'down' : undefined)

export function ConstraintsReport({ run, result }: { run: StrategyRun; result: BacktestResult }) {
  const { t } = useLingui()
  const constraints = run.constraints
  const basis = useBasisText(run)
  if (!constraints) return <PanelState title={t`没有成交约束的记录`} />
  const pine = run.origin === 'pine'
  const summary = exitSummary(result.trades)
  const names: Record<ExitRowId, string> = {
    signal: t({ message: '信号', context: 'exit reason' }),
    'stop-loss': t({ message: '止损', context: 'exit reason' }),
    'take-profit': t({ message: '止盈', context: 'exit reason' }),
    'max-hold': t({ message: '到期', context: 'exit reason' }),
    ruined: t({ message: '本金亏光', context: 'exit reason' }),
    'margin-call': t({ message: 'Margin call', context: 'exit reason' }),
    open: t`未平`,
    unknown: '—',
  }
  const exits = run.exits
  const rows = summary.rows.filter((row) => row.trades > 0 || (!pine && row.id === 'signal'))
  const count = (reason: string) => result.blocks?.filter((block) => block.reason === reason).length ?? 0
  const limitUp = result.skipped.filter((skip) => skip.reason === 'limit-up').length
  const noCash = result.skipped.filter((skip) => skip.reason === 'no-cash').length
  const { deferred } = summary
  const marginText = ({ long, short, declared }: { long: number; short: number; declared: boolean }) => {
    const side = (percent: number) => (percent === 0 ? t`不查` : `${percent}%`)
    const source = declared ? t`脚本写的` : t`脚本没写，用 Pine v6 默认`
    return t`多 ${side(long)} · 空 ${side(short)}（${source}）`
  }
  const percentOff = (value: number | null | undefined) => (value == null ? t`关` : `${value}%`)
  type Line = { id: string; label: string; value: string; tone?: 'up' | 'down' }
  const blocked: Line[] = [
    ...(constraints.kind === 'applied'
      ? [
          { id: 'limitUp', label: t`涨停开盘买不到（撤单）`, value: t`${limitUp} 次` },
          { id: 'noCash', label: t`现金不够（少买）`, value: t`${noCash} 次` },
          { id: 'limitDown', label: t`跌停开盘卖不出（顺延）`, value: t`${count('limit-down')} 次` },
          { id: 't1', label: t`T+1 挡住的卖出（顺延）`, value: t`${count('t1')} 次` },
        ]
      : []),
    // Pine：保证金在引擎里查，不够的入场单不成交、跌破所需保证金按公式强平（docs 0071）。
    ...(result.margin
      ? [
          { id: 'noMargin', label: t`资金不够没成交的入场单`, value: t`${noCash} 次` },
          {
            id: 'marginCall',
            label: t`Margin call 强平`,
            value: t`${summary.rows.find((row) => row.id === 'margin-call')?.trades ?? 0} 笔`,
          },
        ]
      : []),
    ...(pine
      ? []
      : [
          {
            id: 'slippage',
            label: t`滑点让成交价变差`,
            value:
              result.costs?.slippage === undefined
                ? '—'
                : run.calendar === 'cn'
                  ? t`${money(result.costs.slippage)} 元`
                  : money(result.costs.slippage),
          },
          {
            id: 'fees',
            label: t`费用合计`,
            value: result.costs
              ? run.calendar === 'cn'
                ? t`${money(result.costs.commission + result.costs.stamp + result.costs.transfer)} 元`
                : money(result.costs.commission)
              : '—',
          },
        ]),
  ]
  const fees = result.fees
  const rules: Line[] = [
    ...(constraints.kind === 'applied'
      ? [
          {
            id: 'settlement',
            label: t`交收`,
            value: constraints.settlement === 'T+1' ? t`T+1：当天买的当天不能卖` : t`T+0：当天买的当天能卖`,
          },
          {
            id: 'limit',
            label: t({ message: '涨跌幅', context: 'price limit' }),
            value:
              constraints.limitSchedule.length > 1
                ? constraints.limitSchedule
                    .map((segment) => {
                      const date = new Date(segment.from + 8 * 3_600_000).toISOString().slice(0, 10)
                      const width = segment.percent === null ? t`不设` : `±${segment.percent}%`
                      return t`${width}（${date} 起）`
                    })
                    .join(' → ')
                : constraints.priceLimitPercent === null
                  ? t`不设`
                  : `±${constraints.priceLimitPercent}%`,
          },
          {
            id: 'lot',
            label: t`申报单位`,
            value: t`起买 ${constraints.lot.min} 股，之后按 ${constraints.lot.step} 股递增`,
          },
          {
            id: 'commission',
            label: t`佣金`,
            value: fees ? t`${fees.commissionRate * 100}%，最低 ${fees.commissionMin} 元（买卖都收）` : '—',
          },
          {
            id: 'stamp',
            label: t`印花税`,
            value: fees
              ? fees.stampRate > 0
                ? t`${fees.stampRate * 100}%（只收卖出）`
                : t`不收（ETF 与可转债免收）`
              : '—',
          },
          { id: 'transfer', label: t`过户费`, value: fees ? t`${fees.transferRate * 100}%（买卖都收）` : '—' },
        ]
      : []),
    ...(result.margin
      ? [
          {
            id: 'margin',
            label: t`保证金`,
            value: marginText(result.margin),
          },
        ]
      : []),
    ...(pine
      ? []
      : [
          { id: 'stopLoss', label: t`止损`, value: percentOff(exits?.stopLossPercent) },
          { id: 'takeProfit', label: t`止盈`, value: percentOff(exits?.takeProfitPercent) },
          {
            id: 'maxHold',
            label: t`最长持有`,
            value: exits?.maxHoldDays == null ? t`关` : t`${exits.maxHoldDays} 个交易日，到期按收盘价卖`,
          },
        ]),
    {
      id: 'slippageRule',
      label: t`滑点`,
      value: !run.slippage
        ? '—'
        : constraints.kind !== 'applied'
          ? t`${run.slippage.ticks} 跳 × ${run.slippage.tick}`
          : t`${run.slippage.ticks} 跳 × ${run.slippage.tick}（买加卖减，涨跌停价封顶）`,
    },
    ...(basis ? [{ id: 'prices', label: t`价格口径`, value: basis.text }] : []),
    ...(basis?.adjusted && constraints.kind === 'applied'
      ? [{ id: 'limitBasis', label: t`涨跌停价`, value: t`按复权后的前收盘算，跟交易所的会差一点` }]
      : []),
  ]
  const lineColumns = (name: string) =>
    [
      { id: 'label', label: name, width: 180, text: (row: Line) => row.label },
      { id: 'value', label: t`这次`, width: 260, text: (row: Line) => row.value },
    ] as const
  return (
    <div className="kc-bt-constraints" data-constraint-kind={constraints.kind}>
      {constraints.kind === 'off' && run.calendar === 'cn' && (
        <p className="kc-backtest-note" data-constraints="off">
          {constraints.reason === 'user'
            ? t`你在回测设置里关了「A 股约束」：这份报告按没有涨跌停、T+1、整手与印花税的成交算。`
            : constraints.reason === 'engine'
              ? t`Pine 策略在外部的 WASM 引擎里撮合，A 股的涨跌停、T+1、整手与印花税管不到：这份报告没有 A 股约束，成交按引擎自己的规则。`
              : t`这个品种不是 A 股（没有交易所规则表）：没有 A 股约束。`}
        </p>
      )}
      <div className="kc-bt-col">
        <section className="kc-bt-block" aria-label={t`出场原因`}>
          <h3 className="kc-bt-heading">{t`出场原因`}</h3>
          <ListTable
            label={t`出场原因`}
            rows={rows}
            rowId={(row) => row.id}
            columns={[
              { id: 'reason', label: t`原因`, width: 96, text: (row: ExitRow) => names[row.id] },
              { id: 'trades', label: t`笔数`, width: 64, align: 'end', text: (row) => String(row.trades) },
              {
                id: 'wins',
                label: t`赚的`,
                width: 64,
                align: 'end',
                text: (row) => (row.trades === 0 ? '—' : String(row.wins)),
              },
              {
                id: 'pnl',
                label: constraints.kind !== 'applied' ? t`净盈亏` : t`净盈亏（元）`,
                width: 110,
                align: 'end',
                text: (row) => (row.trades === 0 ? '—' : signed(row.pnl)),
                tone: (row) => tone(row.pnl),
              },
              {
                id: 'average',
                label: constraints.kind !== 'applied' ? t`平均每笔` : t`平均每笔（元）`,
                width: 100,
                align: 'end',
                text: (row) => (row.trades === 0 ? '—' : signed(row.pnl / row.trades)),
                tone: (row) => tone(row.pnl),
              },
            ]}
          />
          {deferred.trades > 0 ? (
            <p className="kc-bt-deferred" data-deferred={deferred.trades}>
              <span>
                {t`顺延后成交 ${deferred.trades} 笔`}
                <span className="kc-bt-sub">
                  {[
                    deferred.limitDown > 0 ? t`跌停挡住 ${deferred.limitDown} 笔` : null,
                    deferred.t1 > 0 ? t`T+1 挡住 ${deferred.t1} 笔` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <span className="kc-bt-impact" data-tone={tone(deferred.impact)}>
                {deferred.impact < 0
                  ? t`比原定价少卖 ${money(-deferred.impact)} 元`
                  : t`比原定价多卖 ${money(deferred.impact)} 元`}
              </span>
            </p>
          ) : (
            constraints.kind === 'applied' && <p className="kc-backtest-note">{t`没有被涨跌停或 T+1 推迟的出场。`}</p>
          )}
        </section>
        <section className="kc-bt-block" aria-label={t`约束挡下的`}>
          <h3 className="kc-bt-heading">{t`约束挡下的`}</h3>
          <ListTable
            label={t`约束挡下的`}
            rows={blocked}
            rowId={(row) => row.id}
            columns={[
              { id: 'label', label: t`项`, width: 180, text: (row: Line) => row.label },
              { id: 'value', label: t`次数 / 金额`, width: 110, align: 'end', text: (row) => row.value },
            ]}
          />
        </section>
      </div>
      <section className="kc-bt-block kc-bt-rules-block" aria-label={t`规则与口径`}>
        <h3 className="kc-bt-heading">{t`规则与口径`}</h3>
        <ListTable label={t`成交约束`} rows={rules} rowId={(row) => row.id} columns={lineColumns(t`项`)} />
        {!pine && (
          <p className="kc-backtest-note">
            {t`止损止盈按持仓成本的百分比：盘中到线按线价，开盘就越过按开盘价（取更差的那个）；同一根两条线都到，止损先走。日线策略在收盘出信号、下一根开盘成交。`}
          </p>
        )}
      </section>
    </div>
  )
}
