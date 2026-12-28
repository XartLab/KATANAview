// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertStatus, LotPlan, PriceAlert } from '@katanaview/alerts'
import { formatPrice } from '@katana-ui/react/quant/format'
import { formatQty } from '@katanaview/ledger'
import { rulesFor, settlementBasis, tickSizeOf } from '@katanaview/market/rules'
import { i18n } from '@lingui/core'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
import { openSourceIds } from '../../connections/connect/connection'
import { useAlertMirror } from '../../connections/service/use-alert-mirror'
import { useDirectory, useLiveQuotes } from '../../connections/sources/data-sources'
import { textOf } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { DateTimeInput } from '../../ui/DateTimeInput'
import { faultText, LOT_ROLES, statusName } from '../kit/alerts/alerts'
import { usePanelHost } from '../kit/host'
import { limitOf } from '../kit/symbol/watchlist-model'
import type { PanelDialogProps } from '../kit/types'
import { FormMessage } from './FormMessage'
import { instrumentCode, readAccounts, readPositions } from './ledger-view'
import {
  gapPercent,
  lotForm,
  lotLines,
  rangeOf,
  settingOf,
  planLot,
  tradingDaysLeft,
  type LotForm,
  type LotLine,
} from './lot-reminders'
import { TargetRange } from './TargetRange'
import { useLedgerRead } from './use-ledger'
import '../../styles/lot-reminders.css'

// 设持仓提醒（#3067，对齐 TSP G06）：仓位簿叶行右键「设持仓提醒…」打开。一条仓位里的买入批次（交易台账的 FIFO 批次）一行一个，
// 勾上的批次按上面的参数各生成止盈、止损、到期三条提醒（lotReminderPlan），整组写进本机服务的告警簿（alertAction 的 setLot）。
// 每行看清成本、现价、离止损止盈还差多少（双向刻度）、到期还剩几个交易日；止盈止损价超出当日涨跌停写「今日到不了」，
// T+1 当天买入的批次写「明日起可卖」。台账只读；批次卖完由 workspace/monitors/lot-reminders.ts 把提醒停下。

export type LotRequest = { accountId: string; instrument: string }

export const asLotRequest = (params: unknown): LotRequest | null => {
  const value = params as Partial<LotRequest> | null | undefined
  return value && typeof value.accountId === 'string' && typeof value.instrument === 'string'
    ? { accountId: value.accountId, instrument: value.instrument }
    : null
}

const STATUS_ORDER: AlertStatus[] = ['triggered', 'active', 'expired', 'stopped']

export function LotRemindersDialog({ onClose, params }: PanelDialogProps) {
  const request = asLotRequest(params)
  return request ? <LotForm request={request} onClose={onClose} /> : null
}

function LotForm({ request, onClose }: { request: LotRequest; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const accounts = useLedgerRead(readAccounts)
  const positions = useLedgerRead(readPositions)
  const mirror = useAlertMirror()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  const refs = useMemo(() => [request.instrument], [request.instrument])
  const quote = useLiveQuotes(refs, connections).get(request.instrument) ?? null
  const instrument = directory?.byRef.get(request.instrument)
  // 规则与交易日按打开对话框的那一刻取（同一个对话框里不跨日）。
  const [now] = useState(() => Date.now())
  const rules = instrument ? rulesFor(instrument, now) : null
  const basis = instrument ? settlementBasis(instrument, now) : null
  const tick = instrument ? tickSizeOf(instrument, now) : null
  const places = tick === null ? null : Math.max(0, -Math.floor(Math.log10(tick) + 1e-9))
  const price = (value: number | null) => (value === null ? '—' : formatPrice(value, { precision: places }))
  const limit = limitOf(instrument, quote, now)
  const last = quote?.last ?? null

  const account = accounts.find((item) => item.id === request.accountId)
  const position = positions.find(
    (row) => row.accountId === request.accountId && row.instrument === request.instrument && row.leg === 'net',
  )
  const online = mirror.link === 'online'
  const lines = basis ? lotLines(position, online ? mirror.book.alerts : [], basis.tradeDateOf) : []
  // 勾哪几个批次：一开始全勾。表单从第一个设过的批次填回去，都没设过用默认值。
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null)
  const chosen = picked ?? new Set(lines.map((line) => line.trade))
  const [form, setForm] = useState<LotForm | null>(null)
  const draft = form ?? lotForm(lines.find((line) => line.setting)?.setting ?? null)
  const patch = (next: Partial<LotForm>) => setForm({ ...draft, ...next })
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  // 日历按每个批次自己的买入日与到期生成（planLot），旧批次不卡新批次。
  const planOf = (line: LotLine): LotPlan =>
    planLot({
      account: request.accountId,
      symbol: request.instrument,
      line,
      tick: tick ?? 0.01,
      setting: settingOf(draft),
      calendar: rules?.calendar,
      sameDay: basis?.settlement === 'T+0',
    })

  const why =
    account?.costMethod === 'average'
      ? t`这个账户按均价记账，没有分批次；改成先进先出（FIFO）后才能按批次提醒。`
      : !instrument || !basis
        ? t`这个品种的交易规则还没读到（先连上 A 股行情），算不出最小价位与交易日。`
        : rules?.settlement !== 'T+1' && rules?.settlement !== 'T+0'
          ? t`持仓提醒只给有交易规则的市场（A 股）。`
          : !online
            ? t`本机服务现在连不上，提醒存在服务里，连上以后再设。`
            : lines.length === 0
              ? t`这条仓位没有多头批次。`
              : null

  const save = async (clear: boolean) => {
    const targets = lines.filter((line) => chosen.has(line.trade))
    if (targets.length === 0) return setMessage({ text: t`先勾上要设提醒的批次`, bad: true })
    const plans = targets.map((line) => ({ line, plan: clear ? null : planOf(line) }))
    const broken = plans.find(({ plan }) => plan && !plan.ok)
    if (broken?.plan && !broken.plan.ok) return setMessage({ text: i18n._(broken.plan.message), bad: true })
    setBusy(true)
    try {
      for (const { line, plan } of plans) {
        const result = await host.alertAction({
          type: 'setLot',
          account: request.accountId,
          trade: line.trade,
          symbol: request.instrument,
          drafts: plan?.ok ? plan.drafts : [],
        })
        if (!result.ok) return setMessage({ text: result.message, bad: true })
      }
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const toggle = (trade: string, on: boolean) => {
    const next = new Set(chosen)
    if (on) next.add(trade)
    else next.delete(trade)
    setPicked(next)
  }
  const anySet = lines.some((line) => chosen.has(line.trade) && line.reminders.length > 0)
  const today = basis?.today ?? ''
  const locked = (line: LotLine) => basis?.settlement === 'T+1' && line.buyDay === today

  const status = (line: LotLine) => {
    if (line.reminders.length === 0) return t`未设`
    const faults = line.reminders.map((alert) => mirror.faults[alert.id])
    const fault = ['stalled', 'noexright', 'lasttrade']
      .map((code) => faults.find((item) => item?.code === code))
      .find(Boolean)
    if (fault) return faultText(fault, 'live')
    const worst = STATUS_ORDER.find((item) => line.reminders.some((alert) => alert.status === item))!
    const hit = line.reminders.filter((alert) => alert.status === 'triggered')
    return hit.length > 0
      ? t`${hit.map((alert) => textOf(LOT_ROLES[alert.lot!.role])).join('、')} ${statusName('triggered')}`
      : statusName(worst)
  }

  const row = (line: LotLine) => {
    const on = chosen.has(line.trade)
    const plan = on && !why ? planOf(line) : null
    const shown = (role: 'target' | 'stop'): number | null => {
      if (plan) return plan.ok ? (plan[role]?.price ?? null) : null
      return line.reminders.find((alert: PriceAlert) => alert.lot?.role === role)?.price ?? null
    }
    const stop = shown('stop')
    const target = shown('target')
    const dueDay = plan
      ? plan.ok
        ? (plan.due?.day ?? null)
        : null
      : line.reminders.some((alert) => alert.lot?.role === 'due')
        ? savedDue(line, rules?.calendar)
        : null
    const cost = Number(line.cost)
    const range = rangeOf(cost, last, stop, target)
    // 离止盈 / 止损还差多少（从现价算，带方向）；现价已经到了或过了那一价，直说。
    const gap = (level: number | null, role: 'target' | 'stop') => {
      const value = level === null ? null : gapPercent(last, level)
      if (value === null) return ''
      if (role === 'target' ? value <= 0 : value >= 0) return role === 'target' ? t`现价已到止盈价` : t`现价已到止损价`
      return t`差 ${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(2)}%`
    }
    const left = dueDay ? tradingDaysLeft(today, dueDay, rules?.calendar) : null
    const code = instrumentCode(request.instrument)
    return (
      <tr key={line.trade} className={on ? 'is-on' : undefined}>
        <td className="kc-lot-pick">
          <Checkbox
            checked={on}
            onChange={(next) => toggle(line.trade, next)}
            disabled={busy}
            label={t`批次 ${line.buyDay}`}
          />
        </td>
        <td>
          <span className="kc-lot-main">{line.buyDay.slice(5)}</span>
          {locked(line) && <small className="kc-lot-note is-warn">{t`明日起可卖`}</small>}
        </td>
        <td className="is-num">{formatQty(line.qty, 0)}</td>
        <td className="is-num">{price(cost)}</td>
        <td className="is-num">
          <span className="kc-lot-main is-down">{price(stop)}</span>
          <small className="kc-lot-note">
            {stop !== null && limit && stop < limit.down
              ? t`今日到不了（跌停价 ${price(limit.down)}）`
              : gap(stop, 'stop')}
          </small>
        </td>
        <td className="kc-lot-bar">
          {range ? (
            <TargetRange
              cost={range.cost}
              last={range.last}
              over={range.over}
              label={t`${code} 批次 ${line.buyDay}：止损 ${price(stop)}，成本 ${price(cost)}，现价 ${price(last)}，止盈 ${price(target)}`}
            />
          ) : (
            <span className="kc-lot-none">—</span>
          )}
        </td>
        <td className="is-num is-target">
          <span className="kc-lot-main is-up">{price(target)}</span>
          <small className="kc-lot-note">
            {target !== null && limit && target > limit.up
              ? t`今日到不了（涨停价 ${price(limit.up)}）`
              : gap(target, 'target')}
          </small>
        </td>
        <td className="is-num">
          <span className="kc-lot-main">{dueDay ? dueDay.slice(5) : '—'}</span>
          <small className="kc-lot-note">
            {left === null
              ? ''
              : left > 0
                ? t`${plural(left, { other: '还剩 # 个交易日' })}`
                : left === 0
                  ? t`今天到期`
                  : t`已到期`}
          </small>
        </td>
        <td className="kc-lot-state">{status(line)}</td>
      </tr>
    )
  }

  const dueModes = [
    ['none', t({ message: '不设', context: '持仓提醒的到期' })],
    ['hold', t`持有天数`],
    ['date', t`到期日`],
  ] as const

  return (
    <ConsoleDialog
      open
      plain
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`设持仓提醒`}
      description={t`按台账的买入批次提醒：止盈、止损价碰到就提醒一次，到期按 A 股交易日数。提醒在本机服务里判，页面关着也照常；批次卖完自动停。除权除息后止盈止损会停下等你重设，数据源没给出除权日时跳空可能直接触发。`}
      width={820}
      className="kc-lt-dialog kc-lot-dialog"
    >
      <div className="k-dlg-body kc-lot-body">
        <p className="kc-lot-head">
          <b>{instrumentCode(request.instrument)}</b>
          {instrument?.name && <span>{instrument.name}</span>}
          <span>{account?.name ?? request.accountId}</span>
          <span>{t`${plural(lines.length, { other: '# 个批次' })}`}</span>
          <span className="kc-lot-head-last">
            {t`现价`} <b className="is-num">{price(last)}</b>
          </span>
        </p>
        <div className="kc-lot-form" role="group" aria-label={t`提醒参数`}>
          <div className="kc-lot-field">
            <span>{t({ message: '止盈', context: '持仓提醒' })}</span>
            <NumberInput
              size="sm"
              width={104}
              label={t`止盈 %`}
              unit="%"
              min={0}
              max={1000}
              step={0.5}
              value={draft.targetPct}
              autoValue={0}
              autoText={t({ message: '不设', context: '持仓提醒的到期' })}
              disabled={!!why || busy}
              onValue={(value) => patch({ targetPct: value })}
            />
          </div>
          <div className="kc-lot-field">
            <span>{t({ message: '止损', context: '持仓提醒' })}</span>
            <NumberInput
              size="sm"
              width={104}
              label={t`止损 %`}
              unit="%"
              min={0}
              max={99.9}
              step={0.5}
              value={draft.stopPct}
              autoValue={0}
              autoText={t({ message: '不设', context: '持仓提醒的到期' })}
              disabled={!!why || busy}
              onValue={(value) => patch({ stopPct: value })}
            />
          </div>
          <div className="kc-lot-field is-wide">
            <span>{t({ message: '到期', context: '持仓提醒' })}</span>
            <span className="kc-lot-field-row">
              <Segmented
                size="sm"
                label={t`到期的写法`}
                value={draft.dueMode}
                options={dueModes}
                onValue={(value) => patch({ dueMode: value as LotForm['dueMode'] })}
              />
              {draft.dueMode === 'hold' && (
                <NumberInput
                  size="sm"
                  width={120}
                  label={t`持有几个交易日`}
                  unit={t`交易日`}
                  min={1}
                  max={250}
                  step={1}
                  value={draft.holdDays}
                  disabled={!!why || busy}
                  onValue={(value) => patch({ holdDays: Math.round(value) })}
                />
              )}
              {draft.dueMode === 'date' && (
                <DateTimeInput
                  size="sm"
                  label={t`到期日`}
                  date={draft.date}
                  min={lines[0]?.buyDay}
                  onDate={(date) => patch({ date })}
                />
              )}
            </span>
          </div>
          <div className="kc-lot-field">
            <span>{t`提前`}</span>
            <NumberInput
              size="sm"
              width={120}
              label={t`提前几个交易日`}
              unit={t`交易日`}
              min={0}
              max={60}
              step={1}
              value={draft.leadDays}
              disabled={!!why || busy || draft.dueMode === 'none'}
              onValue={(value) => patch({ leadDays: Math.round(value) })}
            />
          </div>
        </div>
        {why ? (
          <FormMessage text={why} bad />
        ) : (
          <div className="kc-lot-table-wrap">
            <table className="kc-lot-table" aria-label={t`买入批次`}>
              <thead>
                <tr>
                  <th aria-label={t`选中`} />
                  <th>{t`买入`}</th>
                  <th className="is-num">{t`数量`}</th>
                  <th className="is-num">{t({ message: '成本', context: '持仓提醒' })}</th>
                  <th className="is-num">{t({ message: '止损', context: '持仓提醒' })}</th>
                  <th className="kc-lot-bar">{t`现价在哪`}</th>
                  <th className="is-num is-target">{t({ message: '止盈', context: '持仓提醒' })}</th>
                  <th className="is-num">{t({ message: '到期', context: '持仓提醒' })}</th>
                  <th>{t`提醒`}</th>
                </tr>
              </thead>
              <tbody>{lines.map(row)}</tbody>
            </table>
          </div>
        )}
        {message && <FormMessage text={message.text} bad={message.bad} />}
      </div>
      <footer className="k-dlg-foot">
        {!anySet && <p className="kc-lot-hint">{t`提醒在本机服务里判，页面关着也照常；批次卖完自动停。`}</p>}
        {anySet && (
          <Button className="kc-lot-clear" disabled={busy || !!why} onClick={() => void save(true)}>
            {t`删除所选批次的提醒`}
          </Button>
        )}
        <Button onClick={onClose}>{t`取消`}</Button>
        <Button variant="primary" disabled={busy || !!why || chosen.size === 0} onClick={() => void save(false)}>
          {t`保存提醒`}
        </Button>
      </footer>
    </ConsoleDialog>
  )
}

/** 没勾上的批次：到期日照它上次设的参数重算（提醒里只存了提醒的时刻）。 */
function savedDue(line: LotLine, calendar: string | undefined): string | null {
  if (!line.setting?.due) return null
  const plan = planLot({ account: '', symbol: '', line, tick: 0.01, setting: line.setting, calendar })
  return plan.ok ? (plan.due?.day ?? null) : null
}
