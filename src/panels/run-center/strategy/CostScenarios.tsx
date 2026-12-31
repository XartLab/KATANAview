// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec, parseDec } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { NumberInput } from '../../../ui/NumberInput'
import { Select } from '../../../ui/Select'
import { TextInput } from '../../../ui/TextInput'
import { StatStrip } from '../../../ui/StatStrip'
import { ListTable } from '../../kit/table/ListTable'
import {
  calibrateExecution,
  costHistory,
  estimateCost,
  secondsOf,
  trialSeed,
  validateCost,
  validationOrders,
  type EstimatesInput,
} from './execution-scenarios'
import { MIN_SAMPLE } from './execution-cost'

type Peers = ReturnType<typeof costHistory>[number]
type PickOrder = (row: Peers[number]['row']) => void
const show = (x?: number | null) => (x != null && Number.isFinite(x) ? dec(String(x)).toFormat(2) : '—')

export function CostScenarios({
  entries,
  select,
  close,
}: {
  entries: EstimatesInput
  select: PickOrder
  close: () => void
}) {
  const { t } = useLingui()
  const [key, setKey] = useState('')
  const groups = costHistory(entries)
  const rows = groups.find((g) => g[0].key === key) ?? groups[0]
  return (
    <div className="kc-exec-scroll">
      <div className="kc-cost-chips">
        <Button size="sm" onClick={close}>{t`返回策略基准`}</Button>
        {rows && (
          <Select
            label={t`试算样本`}
            width={315}
            options={groups.map((g) => {
              const r = g[0]
              return [
                r.key,
                [
                  r.instrument,
                  r.side === 'buy' ? t`买入` : t`卖出`,
                  r.limited ? t`限价` : t`无限价`,
                  r.method,
                  r.currency,
                  t`${g.length} 笔`,
                ]
                  .filter(Boolean)
                  .join(' · '),
              ]
            })}
            value={rows[0].key}
            onValue={setKey}
          />
        )}
      </div>
      {rows ? (
        <Compare key={rows[0].key} history={rows} select={select} />
      ) : (
        <div className="kc-gate-missing">{t`暂无可比母单。需要完全成交、同币种费用和覆盖整个执行区间的逐笔。`}</div>
      )}
    </div>
  )
}

function Compare({ history, select }: { history: Peers; select: PickOrder }) {
  const { t } = useLingui()
  const ordered = [...history].sort((a, b) => a.amount - b.amount)
  const seed = trialSeed(history)
  const [customAmount, setAmount] = useState<number>()
  const [customSeconds, setSeconds] = useState<number>()
  const amount = customAmount ?? seed.amount
  const seconds = customSeconds ?? secondsOf(seed)
  const [cap, setCap] = useState(100)
  const [calibrate, setCalibrate] = useState(false)
  const [edge, setEdge] = useState('')
  const gross = parseDec(edge.trim())?.toNumber()
  const validation = validateCost(history)
  const error = { thin: t`样本不足`, range: t`超出样本`, cap: t`超过参与上限` }
  const rows = [
    [1, 1, cap],
    [0.5, 1, cap],
    [2, 1, cap],
    [5, 1, cap],
    [10, 1, cap],
    [1, 0.5, cap],
    [1, 2, cap],
    [1, 1, cap / 2],
  ].map(([x, y, limit]) => {
    const size = amount * x,
      duration = seconds * y
    const result = estimateCost(history, size, duration, limit)
    return { size, duration, limit, result, estimate: result?.estimate }
  })
  const base = rows[0]
  const durations = history.map(secondsOf)
  const currency = seed.currency
  return (
    <>
      <div className="kc-cost-chips">
        {t`委托金额`}{' '}
        <NumberInput
          size="sm"
          width={132}
          label={t`委托金额`}
          value={amount}
          min={0.01}
          step={0.01}
          onValue={setAmount}
        />
        {currency}
        {t`执行秒数`}{' '}
        <NumberInput
          size="sm"
          width={96}
          label={t`执行秒数`}
          value={seconds}
          min={0.001}
          step={0.001}
          onValue={setSeconds}
        />
        {t`参与上限`}
        <NumberInput
          size="sm"
          width={86}
          label={t`参与上限`}
          unit="%"
          value={cap}
          min={0.01}
          max={100}
          step={0.01}
          onValue={setCap}
        />
        {t`预期毛收益`}
        <TextInput
          size="sm"
          aria-label={t`预期毛收益`}
          placeholder={t`选填`}
          inputMode="decimal"
          value={edge}
          aria-invalid={!!edge && !Number.isFinite(gross)}
          onChange={(event) => setEdge(event.currentTarget.value)}
        />
        bp
        <Button size="sm" aria-pressed={calibrate} onClick={() => setCalibrate(!calibrate)}>{t`历史校准`}</Button>
      </div>
      <StatStrip
        label={t`交易前试算`}
        items={[
          {
            id: 'cost',
            label: t`预计损耗`,
            value: show(base.estimate?.cost),
            hint: base.result?.issue ? error[base.result.issue] : currency,
          },
          { id: 'fee', label: t`其中手续费`, value: show(base.estimate?.fee), hint: currency },
          { id: 'capacity', label: t`中位流动性下的容量`, value: show(base.result?.capacity), hint: currency },
          {
            id: 'error',
            label: t`样本外绝对误差均值`,
            value: show(validation.mae),
            hint: t`末段可比 ${validation.used}/${validation.held} 笔 · bp`,
          },
        ]}
      />
      <div className="kc-cost-note">
        {t`历史范围`} {show(ordered[0].amount)} – {show(ordered.at(-1)?.amount)} {currency} · {Math.min(...durations)} –{' '}
        {Math.max(...durations)} s ·{' '}
        {t`按限价内逐笔均价比较，取相近的 ${MIN_SAMPLE} 笔全额成交。覆盖数按历史每秒成交额推算，不代表成交概率。`}
      </div>
      {calibrate ? (
        <Calibration
          history={history}
          select={select}
          amount={amount}
          cap={cap}
          apply={(seconds, limit) => {
            setSeconds(seconds)
            setCap(limit)
            setCalibrate(false)
          }}
        />
      ) : (
        <ListTable
          label={t`规模与时长对照`}
          rows={rows}
          rowId={(_, i) => String(i)}
          columns={[
            { id: 'amount', label: currency, width: 100, align: 'end', cell: (r) => show(r.size) },
            { id: 'time', label: t`秒数`, width: 62, align: 'end', cell: (r) => String(r.duration) },
            { id: 'cap', label: t`上限 %`, width: 70, align: 'end', cell: (r) => show(r.limit) },
            { id: 'part', label: t`需参与 %`, width: 82, align: 'end', cell: (r) => show(r.result?.participation) },
            {
              id: 'covered',
              label: t`可覆盖窗口`,
              width: 92,
              align: 'end',
              cell: (r) => (r.result ? r.result.covered + '/' + history.length : '—'),
            },
            { id: 'slip', label: t`滑点 bp`, width: 78, align: 'end', cell: (r) => show(r.estimate?.slippage) },
            {
              id: 'cost',
              label: t`含费 bp`,
              width: 106,
              align: 'end',
              cell: (r) => (r.result?.issue ? error[r.result.issue] : show(r.estimate?.bp)),
            },
            {
              id: 'net',
              label: t`净收益 bp`,
              width: 90,
              align: 'end',
              cell: (r) => show(gross != null && r.estimate ? gross - r.estimate.bp : null),
            },
          ]}
        />
      )}
      {!calibrate && base.estimate && (
        <div className="kc-cost-chips">
          {t`本次参考订单`}
          {base.estimate.peers.map(({ row }) => (
            <Button key={row.key} size="sm" onClick={() => select(row)}>
              {row.order.clientOrderId}
            </Button>
          ))}
        </div>
      )}
    </>
  )
}

function Calibration({
  history,
  amount,
  cap,
  apply,
  select,
}: {
  history: Peers
  select: PickOrder
  amount: number
  cap: number
  apply: (seconds: number, limit: number) => void
}) {
  const { t } = useLingui()
  const result = calibrateExecution(history, amount, cap)
  if (result.issue) {
    const reasons = { thin: t`剔除重叠窗口后训练样本不足`, range: t`金额超出训练期范围`, cap: t`请检查参与上限` }
    return (
      <div className="kc-gate-missing" role="status">
        {reasons[result.issue]}
      </div>
    )
  }
  return (
    <>
      <div className="kc-cost-note">{t`按参与上限找能达到覆盖目标的最短历史时长。末四分之一只核对可用成交额，不作为成交概率。仅填入试算。`}</div>
      <ListTable
        label={t`时长与参与率校准`}
        rows={result.rows}
        rowId={(r) => String(r.target)}
        columns={[
          { id: 'target', label: t`窗口覆盖目标`, width: 110, cell: (r) => r.target + '%' },
          {
            id: 'duration',
            label: t`秒数`,
            width: 70,
            align: 'end',
            cell: (r) => (r.fit ? String(r.fit.seconds) : '—'),
          },
          {
            id: 'limit',
            label: t`参与上限`,
            width: 96,
            align: 'end',
            cell: (r) => (r.fit ? show(r.fit.limit) + '%' : '—'),
          },
          {
            id: 'train',
            label: t`训练期覆盖`,
            width: 102,
            align: 'end',
            cell: (r) => (r.fit ? r.fit.covered + '/' + result.train : '—'),
          },
          {
            id: 'held',
            label: t`留出期覆盖`,
            width: 102,
            align: 'end',
            cell: (r) => (r.fit ? r.fit.held + '/' + result.test : '—'),
          },
          { id: 'bp', label: t`训练期含费 bp`, width: 120, align: 'end', cell: (r) => show(r.fit?.bp) },
          {
            id: 'apply',
            label: t`试算`,
            width: 112,
            cell: ({ fit }) =>
              fit ? (
                <Button size="sm" onClick={() => apply(fit.seconds, fit.limit)}>{t`填入试算`}</Button>
              ) : (
                t`上限内不可达`
              ),
          },
        ]}
      />
      <details>
        <summary>{t`留出期误差核查`}</summary>
        <div className="kc-cost-note">{t`按每张留出母单的实际金额和时长，用训练期样本重新试算。误差为实际含费损耗减去预计损耗，正值表示低估。此处不套用上表的目标参数。`}</div>
        <ListTable
          label={t`留出期逐单误差`}
          rows={validationOrders(history)}
          rowId={({ observation }) => observation.row.key}
          columns={[
            {
              id: 'order',
              label: t`母单`,
              width: 135,
              cell: ({ observation }) => (
                <Button size="sm" onClick={() => select(observation.row)}>
                  {observation.row.order.clientOrderId}
                </Button>
              ),
            },
            {
              id: 'amount',
              label: history[0].currency,
              width: 90,
              align: 'end',
              cell: ({ observation }) => show(observation.amount),
            },
            {
              id: 'seconds',
              label: t`秒数`,
              width: 70,
              align: 'end',
              cell: ({ observation }) => show(secondsOf(observation)),
            },
            { id: 'estimate', label: t`预计 bp`, width: 90, align: 'end', cell: (r) => show(r.estimated) },
            { id: 'actual', label: t`实际 bp`, width: 90, align: 'end', cell: (r) => show(r.actual) },
            { id: 'delta', label: t`误差 bp`, width: 90, align: 'end', cell: (r) => show(r.error) },
            {
              id: 'trace',
              label: t`训练期参考母单`,
              width: 400,
              cell: (r) =>
                r.issue === 'range'
                  ? t`金额或时长超出训练期范围`
                  : r.issue === 'cap'
                    ? t`历史成交额不足`
                    : r.issue === 'thin'
                      ? t`训练样本不足`
                      : r.peers.map(({ row }) => (
                          <Button size="sm" key={row.key} onClick={() => select(row)}>
                            {row.order.clientOrderId}
                          </Button>
                        )),
            },
          ]}
        />
      </details>
    </>
  )
}
