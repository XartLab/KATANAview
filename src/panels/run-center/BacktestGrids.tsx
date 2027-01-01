// SPDX-License-Identifier: AGPL-3.0-only
// 参数扫描记录：`katana backtest grid list / get`（k-atana#4060/#4061，契约 contracts/backtest/grid.v1.schema.json）。
// 只看不起扫描；这里只排版，数字全是引擎给的。
import { SortableTable } from '@katana-ui/react/blocks'
import { FundingGaps } from './Backtest'
import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'

type Obj = Record<string, unknown>
const obj = (value: unknown): Obj => (typeof value === 'object' && value !== null ? (value as Obj) : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '—')
const percent = (value: unknown): string => (typeof value === 'number' ? `${(value * 100).toFixed(2)}%` : '—')
const ratio = (value: unknown): string => (typeof value === 'number' ? value.toFixed(2) : '—')
const num = (value: unknown): string => (typeof value === 'number' ? String(Number(value.toPrecision(10))) : '—')
const paramsText = (value: unknown): string =>
  Object.entries(obj(value))
    .map(([key, item]) => `${key}=${typeof item === 'string' ? item : JSON.stringify(item)}`)
    .join(', ')

/** 「回测记录」里参数扫描这一页：没选网格时是列表，选了是逐组结果。 */
export function BacktestGrids({
  result,
  grid,
  onPick,
}: {
  result: Obj
  grid: string | undefined
  onPick: (grid: string) => void
}) {
  return grid === undefined ? (
    <GridList rows={list(result.runs).map(obj)} onPick={onPick} />
  ) : (
    <GridDetail doc={result} />
  )
}

export function GridList({ rows, onPick }: { rows: Obj[]; onPick: (grid: string) => void }) {
  const { t } = useLingui()
  if (rows.length === 0)
    return (
      <p className="kc-run-note-inline">
        <Trans>还没有参数扫描结果，在引擎里跑 katana backtest grid 后记在这里</Trans>
      </p>
    )
  return (
    <SortableTable
      caption={t`参数扫描`}
      rows={rows}
      rowKey={(row) => text(row.grid_id)}
      presentation={{ variant: 'compact', className: 'kc-run-runs' }}
      columns={[
        {
          key: 'grid_id',
          label: t`编号`,
          sortable: false,
          render: (row) => (
            <Button size="sm" variant="ghost" onClick={() => onPick(text(row.grid_id))}>
              {text(row.grid_id)}
            </Button>
          ),
        },
        { key: 'strategy', label: t`策略`, sortable: false, render: (row) => text(row.strategy) },
        { key: 'symbol', label: t`品种`, sortable: false, render: (row) => text(row.symbol) },
        {
          key: 'range',
          label: t`区间`,
          sortable: false,
          render: (row) => `${typeof row.from === 'string' ? row.from : t`数据第一天`} – ${text(row.to)}`,
        },
        { key: 'trials', label: t`组数`, sortable: false, render: (row) => text(row.trials) },
        {
          key: 'failed',
          label: t`失败`,
          sortable: false,
          render: (row) => (
            <span className={Number(row.failed) > 0 ? 'kc-run-runs-bad' : undefined}>{text(row.failed)}</span>
          ),
        },
      ]}
    />
  )
}

export function GridDetail({ doc }: { doc: Obj }) {
  const { t } = useLingui()
  const trials = list(doc.trials).map(obj)
  const costs = obj(doc.costs)
  const strategy = text(doc.strategy)
  const symbol = text(doc.symbol)
  const from = typeof doc.from === 'string' ? doc.from : t`数据第一天`
  const to = text(doc.to)
  const taker = percent(typeof costs.taker === 'string' ? Number(costs.taker) : null)
  const slippage = text(costs.slippage_bps)
  // k-atana#4061 之前存下的网格没有逐组本金
  const hasCapital = trials.some((trial) => trial.capital !== undefined)
  const columns = hasCapital ? 13 : 12
  const walk = doc.walk_forward === undefined ? null : obj(doc.walk_forward)
  const times = (value: unknown) => {
    const count = ratio(value)
    return typeof value === 'number' ? t`${count} 倍` : '—'
  }
  /** 和单次回测同款：funding.total，计价币，正数是收到。 */
  const funding = (trial: Obj) => {
    const total = obj(trial.funding).total
    if (typeof total !== 'number') return '—'
    const amount = num(total)
    return t`${amount}（计价币）`
  }
  return (
    <>
      <p className="kc-run-strategy-summary">
        <Trans>
          策略 {strategy}，{symbol}，{from} 到 {to}。吃单费率 {taker}，滑点 {slippage} 基点
        </Trans>
      </p>
      <p className="kc-run-warn">
        {walk === null ? (
          <Trans>历史回测结果。没有跑滚动样本外，从这些组里挑最好的会高估。</Trans>
        ) : (
          <Trans>历史回测结果。参数按样本内挑，样本外合计只用来检验。</Trans>
        )}
      </p>
      <div className="kc-run-runs-scroll">
        <table className="kc-run-runs" aria-label={t`逐组结果`}>
          <thead>
            <tr>
              <th>{t`参数`}</th>
              <th>{t`品种`}</th>
              <th>{t`周期`}</th>
              <th>{t`末日`}</th>
              <th>{t`总收益`}</th>
              <th>{t`年化`}</th>
              <th>{t`换手`}</th>
              <th>{t`手续费+滑点`}</th>
              <th>{t`资金费（正数是收到）`}</th>
              {hasCapital && <th>{t`起始本金`}</th>}
              <th>{t`最大回撤`}</th>
              <th>{t`夏普`}</th>
              <th>{t`成交笔数`}</th>
            </tr>
          </thead>
          <tbody>
            {trials.map((trial) => {
              // 每组自己的品种、周期和末日（k-atana#4085）；之前存下的网格没有
              const feed = (
                <>
                  <td>{text(trial.symbol)}</td>
                  <td>{text(trial.interval)}</td>
                  <td>{text(trial.to)}</td>
                </>
              )
              if (trial.status === 'error') {
                const why = text(trial.error)
                return (
                  <tr key={text(trial.trial_id)} data-errors>
                    <td>{paramsText(trial.params)}</td>
                    {feed}
                    <td className="kc-run-runs-bad kc-run-runs-why" colSpan={columns - 4}>
                      <Trans>跑失败：{why}</Trans>
                    </td>
                  </tr>
                )
              }
              const metrics = obj(trial.metrics)
              return (
                <tr key={text(trial.trial_id)}>
                  <td>{paramsText(trial.params)}</td>
                  {feed}
                  <td>{percent(metrics.total_return)}</td>
                  <td>{percent(metrics.cagr)}</td>
                  <td>{times(metrics.turnover)}</td>
                  <td>{percent(metrics.fees_and_slippage)}</td>
                  <td>{funding(trial)}</td>
                  {hasCapital && <td>{text(trial.capital)}</td>}
                  <td>{percent(metrics.max_drawdown)}</td>
                  <td>{ratio(metrics.sharpe)}</td>
                  <td>{text(metrics.trades)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {walk !== null && <WalkForward report={walk} times={times} />}
    </>
  )
}

function WalkForward({ report, times }: { report: Obj; times: (value: unknown) => string }) {
  const { t } = useLingui()
  const out = obj(report.out_of_sample)
  const train = text(report.train_days)
  const test = text(report.test_days)
  const first = text(out.first)
  const last = text(out.last)
  const total = percent(out.total_return)
  const cagr = percent(out.cagr)
  const drawdown = percent(out.max_drawdown)
  const sharpe = ratio(out.sharpe)
  const turnover = times(out.turnover)
  const fees = percent(out.fees_and_slippage)
  return (
    <>
      <p className="kc-run-strategy-summary">
        <Trans>
          滚动样本外：训练 {train} 天、测试 {test} 天，{first} 到 {last}
        </Trans>
      </p>
      <p className="kc-run-strategy-summary">
        <Trans>
          样本外合计：总收益 {total}，年化 {cagr}，换手 {turnover}，手续费+滑点 {fees}，最大回撤 {drawdown}，夏普{' '}
          {sharpe}
        </Trans>
      </p>
      <SortableTable
        caption={t`滚动样本外各段`}
        rows={list(report.folds).map((item, at) => ({ id: String(at), fold: obj(item) }))}
        rowKey="id"
        presentation={{ variant: 'compact', className: 'kc-run-runs' }}
        columns={[
          {
            key: 'window',
            label: t`测试区间`,
            sortable: false,
            render: ({ fold }) => list(fold.test_window).map(text).join(' – '),
          },
          { key: 'params', label: t`选中的参数`, sortable: false, render: ({ fold }) => paramsText(fold.params) },
          {
            key: 'train_sharpe',
            label: t`训练夏普`,
            sortable: false,
            render: ({ fold }) => ratio(fold.train_sharpe),
          },
          {
            key: 'return',
            label: t`测试收益`,
            sortable: false,
            render: ({ fold }) => percent(obj(fold.test).total_return),
          },
          {
            key: 'drawdown',
            label: t`测试最大回撤`,
            sortable: false,
            render: ({ fold }) => percent(obj(fold.test).max_drawdown),
          },
          { key: 'sharpe', label: t`测试夏普`, sortable: false, render: ({ fold }) => ratio(obj(fold.test).sharpe) },
        ]}
      />
      <FundingGaps gaps={report.funding_gaps} />
    </>
  )
}
