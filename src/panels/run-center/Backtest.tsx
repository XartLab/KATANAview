// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { type EngineBacktestOutcome } from '@katanaview/market/wire/engine'

export type BacktestState = { running: true } | { running: false; outcome: EngineBacktestOutcome }

type Obj = Record<string, unknown>
const obj = (value: unknown): Obj => (typeof value === 'object' && value !== null ? (value as Obj) : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '—')
/** 结果包里的比率是小数（0.12 = 12%）；算不出来的是 null。 */
const percent = (value: unknown): string => (typeof value === 'number' ? `${(value * 100).toFixed(2)}%` : '—')
const ratio = (value: unknown): string => (typeof value === 'number' ? value.toFixed(2) : '—')

/** 引擎读结果时从权益曲线和成交算的按月拆分（k-atana#4224）；老引擎没有 monthly 这一项。 */
function Monthly({ rows }: { rows: unknown }) {
  const { t } = useLingui()
  const months = list(rows).map(obj)
  if (months.length === 0) return null
  return (
    <>
      <p className="kc-run-strategy-meta">
        <Trans>按月（UTC）。平仓笔数和净盈亏只算当月平掉的交易，盈亏不含资金费。</Trans>
      </p>
      <div className="kc-run-runs-scroll">
        <table className="kc-run-runs" aria-label={t`按月结果`}>
          <thead>
            <tr>
              <th>{t`月份`}</th>
              <th>{t`收益`}</th>
              <th>{t`平仓笔数`}</th>
              <th>{t`平仓净盈亏`}</th>
            </tr>
          </thead>
          <tbody>
            {months.map((row) => (
              <tr key={text(row.month)}>
                <td>{text(row.month)}</td>
                <td>{percent(row.return)}</td>
                <td>{text(row.trades)}</td>
                <td>{ratio(row.net_pnl)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

/** 缺资金费的段：按 0 算或没进回测，收益会显得比实际好。 */
export function FundingGaps({ gaps }: { gaps: unknown }) {
  return list(gaps)
    .map(obj)
    .map((gap, at) => {
      const symbol = text(gap.symbol)
      const from = text(gap.from)
      const to = text(gap.to)
      return (
        <p key={at} className="kc-run-warn">
          {gap.effect === 'zero' ? (
            <Trans>
              {symbol} 从 {from} 到 {to} 缺资金费，按 0 算的。
            </Trans>
          ) : (
            <Trans>
              {symbol} 从 {from} 到 {to} 缺资金费，这段没进回测。
            </Trans>
          )}
        </p>
      )
    })
}

/** notIncluded：启动表单里填了、但引擎回测不算的项（回测只收策略、品种和参数）。 */
export function Backtest({ state, notIncluded = [] }: { state: BacktestState; notIncluded?: readonly string[] }) {
  const { t } = useLingui()
  if (state.running)
    return (
      <p className="kc-run-note-inline" role="status">
        <Trans>正在回测…缺的行情数据会先下载，可能要几分钟。</Trans>
      </p>
    )
  const { outcome } = state
  if (!outcome.ok)
    return (
      <div className="kc-run-note-inline is-warn" role="alert">
        <p>
          <Trans>回测没跑成：</Trans>
        </p>
        <pre className="kc-run-backtest-error">
          {outcome.code === 'no_connection'
            ? t`还没有填 k-atana 文件夹：先在账户里加「策略引擎」连接。`
            : outcome.message}
        </pre>
      </div>
    )
  const { result } = outcome
  const metrics = obj(result.metrics)
  const data = obj(result.data)
  const costs = obj(result.costs)
  // 一笔都没成交（连没平的仓也没有）：一行说清。引擎没有专门的原因字段，拒单和出错记在 errors 里（k-atana#4079 打印的也是它）。
  const idle =
    metrics.trades === 0 &&
    !(typeof metrics.turnover === 'number' && metrics.turnover > 0) &&
    !(Number(obj(result.funding).settlements) > 0) &&
    list(result.trades).length === 0
  const errors = list(result.errors)
  const why = idle && typeof errors[0] === 'string' ? errors[0] : null
  const notices = [...list(result.holdout).map((item) => obj(item).notice), ...errors.slice(why === null ? 0 : 1)]
  // 换手是倍数；费用是占起始权益的小数（k-atana#4061）。旧引擎和旧结果包没有这两项。
  const turnover = ratio(metrics.turnover)
  const traded = typeof metrics.turnover === 'number' && typeof metrics.fees_and_slippage === 'number'
  const rows: [string, string][] = [
    [t`总收益`, percent(metrics.total_return)],
    [t`年化`, percent(metrics.cagr)],
    [t`换手`, typeof metrics.turnover === 'number' ? t`${turnover} 倍` : '—'],
    [t`手续费+滑点`, percent(metrics.fees_and_slippage)],
    [t`最大回撤`, percent(metrics.max_drawdown)],
    [t`夏普`, ratio(metrics.sharpe)],
    [t`胜率`, percent(metrics.win_rate)],
    [t`成交笔数`, text(metrics.trades)],
  ]
  // 引擎给的是带时间的 ISO 串；日线回测只写日期
  const from = text(data.first).slice(0, 10)
  const to = text(data.last).slice(0, 10)
  const symbol = text(data.symbol)
  // 费率在结果包里是字符串小数
  const taker = percent(typeof costs.taker === 'string' ? Number(costs.taker) : null)
  const slippage = text(costs.slippage_bps)
  const run = text(result.run_id)
  const left = notIncluded.join(t`、`)
  const feeSource = typeof costs.fee_source === 'string' ? costs.fee_source : null
  return (
    <section className="kc-run-backtest" aria-label={t`回测结果`}>
      <p>
        <Trans>
          回测 {symbol}，{from} 到 {to}
        </Trans>
      </p>
      {left !== '' && (
        <p className="kc-run-warn">
          <Trans>这次回测没算表单里的 {left}，带上它们跑出来会不一样。</Trans>
        </p>
      )}
      <FundingGaps gaps={result.funding_gaps} />
      {list(result.assumptions).map((line, at) => (
        <p key={at} className="kc-run-warn">
          {text(line)}
        </p>
      ))}
      {idle && <p className="kc-run-warn">{why === null ? <Trans>没有成交</Trans> : <Trans>没有成交：{why}</Trans>}</p>}
      <dl className="kc-run-backtest-metrics">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <Monthly rows={result.monthly} />
      {!traded && (
        <p className="kc-run-warn">
          <Trans>这份结果没有换手和费用合计（引擎版本较旧，更新后重跑就有）。</Trans>
        </p>
      )}
      <p className="kc-run-warn">
        <Trans>历史回测结果，不是预期收益。</Trans>
      </p>
      {notices.map((notice, at) => (
        <p key={at} className="kc-run-warn">
          {typeof notice === 'string' ? notice : JSON.stringify(notice)}
        </p>
      ))}
      <p className="kc-run-strategy-summary">
        <Trans>
          吃单费率 {taker}，滑点 {slippage} 基点。编号 {run}
        </Trans>
        {feeSource !== null && <> · {feeSource}</>}
      </p>
    </section>
  )
}
