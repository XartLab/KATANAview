// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { D } from '@katanaview/ledger'
import { useState } from 'react'
import { textOf } from '../../i18n/text'
import { formatDateTime } from '../../time/format'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { ListTable } from '../kit/ListTable'
import type { KitHistorySnapshot, KitHistoryStrategy } from '../../connections/kit-history'

const historyTime = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return value
  const time = Date.parse(value)
  return Number.isFinite(time) ? formatDateTime(time) : value
}

export function KitHistoryView({ snapshot, onRun }: { snapshot: KitHistorySnapshot; onRun: () => void }) {
  const { t } = useLingui()
  const [selected, setSelected] = useState<string>('weekly_top10')
  const names: Record<KitHistoryStrategy, string> = {
    weekly_top10: t`每周前十策略`,
    buffered_top10: t`缓冲换仓前十策略`,
    risk_adjusted: t`风险调整策略`,
    downside: t`下行风险策略`,
    balanced: t`均衡配置策略`,
  }
  const orderStates: Record<string, string> = {
    filled: t`已成交`,
    partial: t`部分成交`,
    working: t`挂单中`,
    canceled: t`已撤销`,
    rejected: t`已拒绝`,
    skipped: t`未下单`,
    expired: t`已过期`,
  }
  const reasons: Record<string, string> = {
    lot_below_minimum: t`目标金额不足最小申报数量`,
    invalid_simulated_price: t`模拟报价无效`,
    insufficient_cash: t`可用资金不足以支付最小手数及费用`,
  }
  const result = snapshot.status === 'ready' ? snapshot.result : undefined
  const run = result?.runs.find((item) => item.strategy === selected) ?? result?.runs[0]
  const state = {
    idle: t`尚未运行历史模拟`,
    running: t`正在运行本地历史模拟`,
    error: t`历史模拟失败`,
    ready: t`历史模拟已完成`,
  }[snapshot.status]

  return (
    <section className="kc-task" aria-label={t`本地历史模拟`} aria-busy={snapshot.status === 'running'}>
      <header className="kc-task-head">
        <strong>{t`本地历史模拟`}</strong>
        <Button size="sm" type="button" disabled={snapshot.status === 'running'} onClick={onRun}>
          {t`运行本地历史模拟`}
        </Button>
      </header>
      <p role="note">{t`仅供历史事后研究，与真实订单分开；预测为本机缓存，模拟权益不是网站实盘业绩，不代表未来收益。`}</p>
      <p role={snapshot.status === 'error' ? 'alert' : 'status'}>
        {state}
        {snapshot.message && <> · {snapshot.message}</>}
      </p>
      {snapshot.status === 'ready' && !result && <p>{t`未收到历史结果，不显示模拟数据。`}</p>}
      {result && (
        <>
          <dl className="flex flex-wrap gap-x-6 gap-y-1">
            <div>
              <dt>{t`历史区间`}</dt>
              <dd>
                {result.start} — {result.end}
              </dd>
            </div>
            <div>
              <dt>{t`股票池数量`}</dt>
              <dd>{result.universe}</dd>
            </div>
          </dl>
          {result.assumptions[0] && <p role="note">{textOf(result.assumptions[0])}</p>}
          <details>
            <summary>{t`研究假设与限制`}</summary>
            {result.assumptions.length > 1 ? (
              <ul aria-label={t`研究假设与限制`}>
                {result.assumptions.slice(1).map((assumption, index) => (
                  <li key={index}>{textOf(assumption)}</li>
                ))}
              </ul>
            ) : result.assumptions.length === 0 ? (
              <p>{t`未提供研究假设；不能据此判断模拟有效性。`}</p>
            ) : null}
            <p>
              {t`排除的含公司行动股票：`}
              {result.excludedActions.length > 0 ? result.excludedActions.join(', ') : t`无`}
            </p>
          </details>
          <div className="kc-task-head">
            <strong>{t`查看策略结果`}</strong>
            <Select
              label={t`选择历史模拟策略`}
              value={run?.strategy ?? null}
              options={result.runs.map((item) => [item.strategy, names[item.strategy]])}
              onValue={setSelected}
              placeholder={t`没有策略结果`}
              disabled={result.runs.length === 0}
            />
          </div>
          {!run && <p>{t`没有策略结果，不显示模拟数据。`}</p>}
          {run && (
            <div className="flex flex-col gap-2" role="group" aria-label={names[run.strategy]}>
              <h4 className="kc-run-title">{names[run.strategy]}</h4>
              <dl className="flex flex-wrap gap-x-6 gap-y-1">
                <div>
                  <dt>{t`期末模拟现金`}</dt>
                  <dd title={run.cash}>{new D(run.cash).toFixed(2)} CNY</dd>
                </div>
                <div>
                  <dt>{t`期末模拟权益（非实盘业绩）`}</dt>
                  <dd title={run.equity}>{new D(run.equity).toFixed(2)} CNY</dd>
                </div>
              </dl>
              <h4 className="kc-run-title">{t`信号与目标`}</h4>
              {run.signals.length === 0 ? (
                <p>{t`没有信号记录`}</p>
              ) : (
                <ListTable
                  label={t`历史信号与目标`}
                  rows={run.signals}
                  rowId={(_, index) => String(index)}
                  maxHeight={220}
                  columns={[
                    { id: 'anchor', label: t`信号日期`, width: 110, text: (row) => row.anchor },
                    { id: 'execute', label: t`执行日期`, width: 110, text: (row) => row.execute },
                    {
                      id: 'targets',
                      label: t`目标股票`,
                      width: 280,
                      text: (row) => row.targets.join(', ') || t`无目标股票`,
                    },
                  ]}
                />
              )}
              <h4 className="kc-run-title">{t`全部模拟订单`}</h4>
              <p>{t`列表包含因手数或资金不足而未下单的记录。`}</p>
              {run.orders.length === 0 ? (
                <p>{t`没有模拟订单`}</p>
              ) : (
                <ListTable
                  label={t`全部模拟订单`}
                  rows={run.orders}
                  rowId={(_, index) => String(index)}
                  maxHeight={220}
                  columns={[
                    { id: 'at', label: t`时间`, width: 180, text: (row) => historyTime(row.at) },
                    { id: 'symbol', label: t`股票`, width: 110, text: (row) => row.symbol },
                    { id: 'side', label: t`方向`, width: 60, text: (row) => (row.side === 'buy' ? t`买入` : t`卖出`) },
                    { id: 'qty', label: t`数量`, width: 90, text: (row) => row.qty },
                    { id: 'state', label: t`状态`, width: 110, text: (row) => orderStates[row.state] ?? row.state },
                    {
                      id: 'reason',
                      label: t`原因`,
                      width: 220,
                      text: (row) => (row.reason ? (reasons[row.reason] ?? row.reason) : '—'),
                    },
                  ]}
                />
              )}
              <h4 className="kc-run-title">{t`模拟成交与费用`}</h4>
              {run.fills.length === 0 ? (
                <p>{t`没有模拟成交`}</p>
              ) : (
                <ListTable
                  label={t`模拟成交与费用`}
                  rows={run.fills}
                  rowId={(_, index) => String(index)}
                  maxHeight={220}
                  columns={[
                    { id: 'at', label: t`时间`, width: 180, text: (row) => historyTime(row.at) },
                    { id: 'symbol', label: t`股票`, width: 110, text: (row) => row.symbol },
                    { id: 'side', label: t`方向`, width: 60, text: (row) => (row.side === 'buy' ? t`买入` : t`卖出`) },
                    { id: 'qty', label: t`数量`, width: 90, text: (row) => row.qty },
                    { id: 'price', label: t`成交价`, width: 100, text: (row) => row.price },
                    { id: 'fees', label: t`费用`, width: 100, text: (row) => row.fees },
                  ]}
                />
              )}
              <h4 className="kc-run-title">{t`期末模拟持仓`}</h4>
              {run.positions.length === 0 ? (
                <p>{t`没有模拟持仓`}</p>
              ) : (
                <ListTable
                  label={t`期末模拟持仓`}
                  rows={run.positions}
                  rowId={(_, index) => String(index)}
                  maxHeight={220}
                  columns={[
                    { id: 'symbol', label: t`股票`, width: 110, text: (row) => row.symbol },
                    { id: 'qty', label: t`数量`, width: 90, text: (row) => row.qty },
                    { id: 'close', label: t`期末收盘价`, width: 110, text: (row) => row.close },
                    { id: 'value', label: t`持仓市值`, width: 110, text: (row) => row.value },
                  ]}
                />
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
