// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { Sparkline } from '@katana-ui/react'
import { dec } from '@katanaview/ledger'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { NumberInput } from '../../../ui/NumberInput'
import { TextInput } from '../../../ui/TextInput'
import { ListTable } from '../../kit/table/ListTable'
import { advanceJobs, changeJobs, createBatch, type JobBatch, type JobInputs } from './portfolio-jobs'

const amount = (n: number) => dec(String(n)).toFormat(2)
const pct = (r: number) => (r * 100).toFixed(3) + '%'

export function PortfolioJobs(input: JobInputs) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [owner, setOwner] = useState('')
  const [feeBp, setFeeBp] = useState(0)
  const [batch, setBatch] = useState<JobBatch>()
  const [detail, setDetail] = useState<number>()
  const [error, setError] = useState<Exclude<ReturnType<typeof createBatch>, JobBatch>>()
  const running = batch?.jobs.some((j) => j.state === 'running')
  const paused = batch?.jobs.some((j) => j.state === 'paused')
  const queued = batch?.jobs.some((j) => j.state === 'queued')
  const active = !!(running || paused || queued)

  useEffect(() => {
    if (!running) return
    let frame = 0
    const advance = () => {
      setBatch((current) => (current ? advanceJobs(current, 16) : current))
      frame = requestAnimationFrame(advance)
    }
    frame = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(frame)
  }, [running])

  const create = () => {
    const result = createBatch(input, owner, feeBp)
    if (typeof result === 'string') {
      setError(result)
      return
    }
    setBatch(result)
    setError(undefined)
    setDetail(undefined)
  }
  const change = (action: Parameters<typeof changeJobs>[1], every?: number) => {
    setBatch((current) => (current ? changeJobs(current, action, every) : current))
  }
  const errors = {
    inputs: t`请填写负责人并核对费率`,
    data: t`选区缺少至少两个可比较的同步收盘点，请核对行情与权重生效时间`,
    weights: t`请核对基准的品种、权重和生效时间`,
    equity: t`无法核对选区权益和出入金，未创建任务`,
  }
  const states = {
    queued: t`待执行`,
    running: t`运行中`,
    paused: t`已暂停`,
    completed: t`已完成`,
    cancelled: t`已取消`,
    failed: t`计算失败`,
  }
  const frequency = (every: number) => (every === 0 ? t`买入持有` : every === 1 ? t`每期` : t`每 ${every} 期`)
  const selected = batch?.jobs.find((j) => j.every === detail && j.state === 'completed')
  const total = batch ? batch.frames.length - 1 : 0
  return (
    <section aria-label={t`批量组合回测`}>
      <div className="kc-cost-chips">
        <strong>{t`批量组合回测`}</strong>
        <label>
          {t`回测负责人`}{' '}
          <TextInput
            size="sm"
            aria-label={t`回测负责人`}
            maxLength={48}
            value={owner}
            disabled={active}
            onChange={(event) => setOwner(event.target.value)}
          />
        </label>
        <label>
          {t`回测单边费率`}{' '}
          <NumberInput
            size="sm"
            label={t`回测单边费率`}
            min={0}
            max={9999}
            step={1}
            width={95}
            unit="bp"
            value={feeBp}
            onValue={setFeeBp}
            disabled={active}
          />
        </label>
        <Button size="sm" disabled={active || !owner.trim()} onClick={create}>{t`创建回测任务`}</Button>
      </div>
      {error && (
        <div role="status" className="kc-gate-missing">
          {errors[error]}
        </div>
      )}
      {batch && (
        <>
          <div className="kc-cost-note">
            {batch.account} · {formatDateTime(batch.start, zone)} – {formatDateTime(batch.end, zone)} ·{' '}
            {batch.imported ? t`导入基准` : t`等权组合`} · {batch.symbols.join(' / ')}
            {' · '}
            {batch.feeBp} bp · {t`期初权益`} {amount(batch.opening)} {batch.currency} · {t`同期账户时间加权收益`}{' '}
            {pct(batch.actual)}
            {batch.skipped > 0 && (
              <>
                {' '}
                · {t`未到权重生效时间或缺期初报价，跳过起始快照`} {batch.skipped}
              </>
            )}
          </div>
          <div className="kc-cost-chips">
            <Button size="sm" disabled={!queued} onClick={() => change('start')}>{t`启动全部任务`}</Button>
            <Button size="sm" disabled={!running} onClick={() => change('pause')}>{t`暂停全部任务`}</Button>
            <Button size="sm" disabled={!paused} onClick={() => change('resume')}>{t`续跑全部任务`}</Button>
            <Button size="sm" disabled={!active} onClick={() => change('cancel')}>{t`取消未完成任务`}</Button>
            <span
              role="status"
              aria-label={t`批量回测进度`}
              data-actual={batch.actual}
              data-start={batch.start}
              data-end={batch.end}
            >
              {t`已完成`} {batch.jobs.filter((j) => j.state === 'completed').length}/{batch.jobs.length}
            </span>
          </div>
          <ListTable
            label={t`组合回测任务`}
            rows={batch.jobs}
            rowId={(job) => String(job.every)}
            columns={[
              {
                id: 'frequency',
                label: t`再平衡频率`,
                width: 97,
                cell: (j) => (
                  <span
                    data-frequency={j.every}
                    data-state={j.state}
                    data-done={j.done}
                    data-total={total}
                    data-opening={batch.opening}
                    data-nav={j.nav}
                    data-return={j.state === 'completed' ? j.nav / batch.opening - 1 : undefined}
                    data-fee={j.fee}
                    data-turnover={j.turnover}
                    data-owner={batch.owner}
                  >
                    {frequency(j.every)}
                  </span>
                ),
              },
              { id: 'owner', label: t`负责人`, width: 99, cell: () => batch.owner },
              { id: 'state', label: t`状态`, width: 85, cell: (j) => states[j.state] },
              { id: 'progress', label: t`已算区间`, width: 84, align: 'end', cell: (j) => j.done + '/' + total },
              {
                id: 'control',
                label: t`操作`,
                width: 135,
                cell: (j) =>
                  j.state === 'completed' ? (
                    <Button
                      size="sm"
                      aria-pressed={detail === j.every}
                      onClick={() => setDetail(detail === j.every ? undefined : j.every)}
                    >{t`查看结果`}</Button>
                  ) : j.state === 'cancelled' || j.state === 'failed' ? (
                    '—'
                  ) : (
                    <>
                      {j.state === 'queued' ? (
                        <Button size="sm" onClick={() => change('start', j.every)}>{t`启动`}</Button>
                      ) : j.state === 'paused' ? (
                        <Button size="sm" onClick={() => change('resume', j.every)}>{t`续跑`}</Button>
                      ) : (
                        <Button size="sm" onClick={() => change('pause', j.every)}>{t`暂停`}</Button>
                      )}
                      <Button size="sm" onClick={() => change('cancel', j.every)}>{t`取消`}</Button>
                    </>
                  ),
              },
              {
                id: 'nav',
                label: t`期末权益`,
                width: 112,
                align: 'end',
                cell: (j) => (j.state === 'completed' ? amount(j.nav) : '—'),
              },
              {
                id: 'return',
                label: t`费后收益率`,
                width: 105,
                align: 'end',
                cell: (j) => (j.state === 'completed' ? pct(j.nav / batch.opening - 1) : '—'),
              },
              {
                id: 'relative',
                label: t`相对账户`,
                width: 99,
                align: 'end',
                cell: (j) => (j.state === 'completed' ? pct(j.nav / batch.opening - 1 - batch.actual) : '—'),
              },
              {
                id: 'drawdown',
                label: t`最大回撤`,
                width: 98,
                align: 'end',
                cell: (j) => (j.state === 'completed' ? pct(j.drawdown) : '—'),
              },
              {
                id: 'changes',
                label: t`调仓次数`,
                width: 82,
                align: 'end',
                cell: (j) => (j.state === 'completed' ? j.changes : '—'),
              },
              {
                id: 'turnover',
                label: t`双向成交额`,
                width: 106,
                align: 'end',
                cell: (j) => (j.state === 'completed' ? amount(j.turnover) : '—'),
              },
              {
                id: 'fee',
                label: t`手续费`,
                width: 92,
                align: 'end',
                cell: (j) => (j.state === 'completed' ? amount(j.fee) : '—'),
              },
            ]}
          />
          {batch.jobs
            .filter((j) => j.state === 'failed')
            .map((j) => (
              <div key={j.every} className="kc-gate-missing">
                {frequency(j.every)} · {formatDateTime(batch.frames[j.done + 1].time, zone)} ·{' '}
                {j.missing ? t`缺收盘价` + ' ' + j.missing : t`净值无法核对`}
              </div>
            ))}
          <div className="kc-cost-note">{t`本地任务按创建时选区的收盘价和已生效权重回放，期间双向调仓计费，首尾不交易。按价格收益模拟，不含整手、冲击或保证金。离开回放页即结束任务。`}</div>
          {selected && (
            <>
              <div className="kc-cost-chips">
                <strong>{frequency(selected.every)}</strong>
                <Sparkline className="kc-an-spark" label={t`回测权益路径`} values={selected.path.map((p) => p.nav)} />
                {t`净盈亏`} {amount(selected.nav - batch.opening)} {batch.currency}
              </div>
              <ListTable
                label={t`回测逐期结算`}
                rows={selected.path}
                rowId={(r) => String(r.time)}
                maxHeight={220}
                columns={[
                  { id: 'time', label: t`收盘时刻`, width: 171, cell: (r) => formatDateTime(r.time, zone) },
                  { id: 'nav', label: t`费后权益`, width: 120, align: 'end', cell: (r) => amount(r.nav) },
                  {
                    id: 'pnl',
                    label: t`累计净盈亏`,
                    width: 119,
                    align: 'end',
                    cell: (r) => amount(r.nav - batch.opening),
                  },
                  { id: 'turnover', label: t`双向成交额`, width: 122, align: 'end', cell: (r) => amount(r.amount) },
                  { id: 'fee', label: t`手续费`, width: 97, align: 'end', cell: (r) => amount(r.fee) },
                ]}
              />
            </>
          )}
        </>
      )}
    </section>
  )
}
