// SPDX-License-Identifier: AGPL-3.0-only
// 回测记录：引擎存下的每次回测（`katana backtest list / get`，k-atana#4060/#4061）。
// 本机服务在 k-atana 文件夹里读，引擎不用在跑；这里只排版，数字全是引擎给的。
import { Trans, useLingui } from '@lingui/react/macro'
import { type EngineBacktestOutcome } from '@katanaview/market/wire/engine'
import { Sparkline } from '@katana-ui/react'
import { useEffect, useState } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Segmented } from '../../ui/Segmented'
import { Backtest } from './Backtest'
import { BacktestGrids } from './BacktestGrids'

type Obj = Record<string, unknown>
const obj = (value: unknown): Obj => (typeof value === 'object' && value !== null ? (value as Obj) : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '—')
const percent = (value: unknown): string => (typeof value === 'number' ? `${(value * 100).toFixed(2)}%` : '—')
const ratio = (value: unknown): string => (typeof value === 'number' ? value.toFixed(2) : '—')
/** 价格和数量：去掉二进制小数的尾巴。 */
const num = (value: unknown): string => (typeof value === 'number' ? String(Number(value.toPrecision(10))) : '—')
const day = (value: unknown): string => text(value).slice(0, 10)
const minute = (value: unknown): string => text(value).slice(0, 16).replace('T', ' ')
/** 列表行里没有 errors 时（现在的 `backtest list` 不带），最多逐条读这么多条最新的。 */
const CHECKED_ROWS = 20
const firstError = (errors: unknown): string | undefined => list(errors).find((item) => typeof item === 'string')

export function BacktestRuns({ store }: { store: EngineStore }) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  return (
    <section className="kc-run-runs-head" aria-label={t`回测记录`}>
      <strong>{t`回测记录`}</strong>
      <Button size="sm" onClick={() => setOpen(true)}>{t`查看`}</Button>
      {open && <RunsDialog store={store} onClose={() => setOpen(false)} />}
    </section>
  )
}

/** 读一次；种类、run 或 round 变了重读，旧的那次取消。 */
function useRead(
  store: EngineStore,
  run: string | undefined,
  round: number,
  grid: boolean,
): EngineBacktestOutcome | null {
  const [got, setGot] = useState<{ key: string; outcome: EngineBacktestOutcome } | null>(null)
  const key = `${grid ? 'grid' : 'run'}:${run ?? ''}#${round}`
  useEffect(() => store.backtestRead(run, (outcome) => setGot({ key, outcome }), grid), [store, run, key, grid])
  return got?.key === key ? got.outcome : null
}

function RunsDialog({ store, onClose }: { store: EngineStore; onClose: () => void }) {
  const { t } = useLingui()
  const [run, setRun] = useState<string | undefined>(undefined)
  const [round, setRound] = useState(0)
  const [kind, setKind] = useState('runs')
  const grid = kind === 'grids'
  const outcome = useRead(store, run, round, grid)
  return (
    <ConsoleDialog
      open
      onOpenChange={onClose}
      title={t`回测记录`}
      description={t`看引擎存下的回测结果`}
      width={840}
      footer={
        <>
          {run !== undefined && <Button onClick={() => setRun(undefined)}>{t`返回列表`}</Button>}
          <Button onClick={() => setRound(round + 1)}>{t`刷新`}</Button>
          <Button onClick={onClose}>{t`关闭`}</Button>
        </>
      }
    >
      <div className="kc-run-body">
        {run === undefined && (
          <Segmented
            size="sm"
            label={t`记录种类`}
            value={kind}
            options={[
              ['runs', t`单次回测`],
              ['grids', t`参数扫描`],
            ]}
            onValue={(next) => next && setKind(next)}
          />
        )}
        {outcome === null ? (
          <p className="kc-run-note-inline" role="status">
            <Trans>正在读回测记录…</Trans>
          </p>
        ) : !outcome.ok ? (
          <ReadError outcome={outcome} grid={grid} />
        ) : grid ? (
          <BacktestGrids result={outcome.result} grid={run} onPick={setRun} />
        ) : run === undefined ? (
          <CheckedRunList store={store} rows={list(outcome.result.runs).map(obj)} onPick={setRun} />
        ) : (
          <RunDetail doc={outcome.result} />
        )}
      </div>
    </ConsoleDialog>
  )
}

/** 列表行没说有没有出错时，一次读一条（`backtest get`）补上标记；离开列表就停。 */
function CheckedRunList({ store, rows, onPick }: { store: EngineStore; rows: Obj[]; onPick: (run: string) => void }) {
  const [found, setFound] = useState<ReadonlyMap<string, string>>(new Map())
  const unknown = rows
    .filter((row) => row.errors === undefined)
    .slice(0, CHECKED_ROWS)
    .map((row) => text(row.run_id))
    .join()
  useEffect(() => {
    const ids = unknown === '' ? [] : unknown.split(',')
    let alive = true
    let cancel: (() => void) | undefined
    const next = (at: number) => {
      const id = ids[at]
      if (!alive || id === undefined) return
      cancel = store.backtestRead(id, (outcome) => {
        const first = outcome.ok ? firstError(outcome.result.errors) : undefined
        if (first !== undefined) setFound((old) => new Map(old).set(id, first))
        next(at + 1)
      })
    }
    next(0)
    return () => {
      alive = false
      cancel?.()
    }
  }, [store, unknown])
  const unchecked = rows.filter((row) => row.errors === undefined).length > CHECKED_ROWS
  return <RunList rows={rows} onPick={onPick} found={found} unchecked={unchecked} />
}

export function ReadError({
  outcome,
  grid,
}: {
  outcome: Extract<EngineBacktestOutcome, { ok: false }>
  grid?: boolean
}) {
  if (outcome.code === 'no_connection')
    return (
      <p className="kc-run-note-inline is-warn" role="alert">
        <Trans>还没有填 k-atana 文件夹：先在账户里加「策略引擎」连接。</Trans>
      </p>
    )
  return (
    <div className="kc-run-note-inline is-warn" role="alert">
      <p>
        {outcome.code === 'unsupported' && grid ? (
          <Trans>这个版本的 k-atana 还没有参数扫描记录命令，更新 k-atana 后再看。</Trans>
        ) : outcome.code === 'unsupported' ? (
          <Trans>这个版本的 k-atana 还没有回测记录命令，更新 k-atana 后再看。</Trans>
        ) : (
          <Trans>没读到回测记录：</Trans>
        )}
      </p>
      <pre className="kc-run-backtest-error">{outcome.message}</pre>
    </div>
  )
}

export function RunList({
  rows,
  onPick,
  found,
  unchecked,
}: {
  rows: Obj[]
  onPick: (run: string) => void
  /** 运行编号 → 第一条出错原文。 */
  found?: ReadonlyMap<string, string>
  unchecked?: boolean
}) {
  const { t } = useLingui()
  const turnover = (value: unknown) => {
    const times = ratio(value)
    return typeof value === 'number' ? t`${times} 倍` : '—'
  }
  if (rows.length === 0)
    return (
      <p className="kc-run-note-inline">
        <Trans>还没有回测结果。挂策略时点「先回测」，跑完就记在这里。</Trans>
      </p>
    )
  return (
    <>
      <table className="kc-run-runs" aria-label={t`回测记录`}>
        <thead>
          <tr>
            <th>{t`策略`}</th>
            <th>{t`品种`}</th>
            <th>{t`区间`}</th>
            <th>{t`总收益`}</th>
            <th>{t`年化`}</th>
            <th>{t`换手`}</th>
            <th>{t`手续费+滑点`}</th>
            <th>{t`最大回撤`}</th>
            <th>{t`夏普`}</th>
            <th>{t`成交笔数`}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const error = firstError(row.errors) ?? found?.get(text(row.run_id))
            return (
              <tr key={text(row.run_id)} data-errors={error === undefined ? undefined : true}>
                <td>
                  <Button size="sm" variant="ghost" onClick={() => onPick(text(row.run_id))}>
                    {text(row.strategy)}
                  </Button>
                  {error !== undefined && (
                    <span className="kc-run-runs-error" title={error}>
                      {t`有出错记录`}
                    </span>
                  )}
                </td>
                <td>{text(row.symbol)}</td>
                <td>
                  {day(row.from)} – {day(row.to)}
                </td>
                <td>{percent(row.total_return)}</td>
                <td>{percent(row.cagr)}</td>
                <td>{turnover(row.turnover)}</td>
                <td>{percent(row.fees_and_slippage)}</td>
                <td>{percent(row.max_drawdown)}</td>
                <td>{ratio(row.sharpe)}</td>
                <td>{text(row.trades)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="kc-run-strategy-meta">
        <Trans>历史回测结果，不是预期收益。横线是引擎没给这一项。</Trans>
      </p>
      {unchecked && (
        <p className="kc-run-strategy-meta">
          <Trans>只查了最新 {CHECKED_ROWS} 条有没有出错记录。</Trans>
        </p>
      )}
    </>
  )
}

export function RunDetail({ doc }: { doc: Obj }) {
  const { t } = useLingui()
  const strategy = obj(doc.strategy)
  const name = `${text(strategy.id)}@${text(strategy.version)}`
  const capital = text(doc.capital)
  const currency = text(doc.currency)
  const funding = num(obj(doc.funding).total)
  const params = Object.entries(obj(doc.params))
    .map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(', ')
  const gaps = list(doc.funding_gaps).map(obj)
  const equity = list(doc.equity)
    .map((point) => obj(point).equity)
    .filter((value) => typeof value === 'number')
  const trades = list(doc.trades).map(obj)
  const total = text(doc.trades_total ?? trades.length)
  const shown = trades.length
  const contracts = doc.size_rules !== undefined
  return (
    <>
      <p className="kc-run-strategy-summary">
        <Trans>
          策略 {name}，本金 {capital} {currency}，资金费合计 {funding} {currency}（正数是收到）
        </Trans>
      </p>
      {params !== '' && <p className="kc-run-strategy-meta">{params}</p>}
      <Backtest state={{ running: false, outcome: { ok: true, result: doc } }} />
      {gaps.map((gap, at) => {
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
      })}
      {equity.length > 1 && (
        <figure className="kc-run-runs-curve">
          <figcaption>{t`权益曲线`}</figcaption>
          <Sparkline values={equity} label={t`权益曲线`} />
        </figure>
      )}
      {trades.length > 0 && (
        <>
          <p className="kc-run-strategy-meta">
            {contracts ? (
              <Trans>
                最近 {shown} 笔（共 {total} 笔），时间是 UTC，数量单位是张，盈亏不含资金费
              </Trans>
            ) : (
              <Trans>
                最近 {shown} 笔（共 {total} 笔），时间是 UTC，盈亏不含资金费
              </Trans>
            )}
          </p>
          <table className="kc-run-runs" aria-label={t`回测成交`}>
            <thead>
              <tr>
                <th>{t`开仓`}</th>
                <th>{t`平仓`}</th>
                <th>{t`方向`}</th>
                <th>{t`数量`}</th>
                <th>{t`开仓价`}</th>
                <th>{t`平仓价`}</th>
                <th>{t`手续费`}</th>
                <th>{t`净盈亏`}</th>
              </tr>
            </thead>
            <tbody>
              {trades.map((trade, at) => (
                <tr key={at}>
                  <td>{minute(trade.opened_at)}</td>
                  <td>{trade.open === true ? t`还没平` : minute(trade.closed_at)}</td>
                  <td>{trade.side === 'long' ? t`做多` : trade.side === 'short' ? t`做空` : text(trade.side)}</td>
                  <td>{num(trade.qty)}</td>
                  <td>{num(trade.entry_price)}</td>
                  <td>{trade.open === true ? '—' : num(trade.exit_price)}</td>
                  <td>{num(trade.commission)}</td>
                  <td>{num(trade.net_pnl)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  )
}
