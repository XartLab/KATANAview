// SPDX-License-Identifier: AGPL-3.0-only
import { useId, useState, type FormEvent } from 'react'
import { zoneLabel, type DisplayZone as Zone } from '../../time/zone'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import type { PanelContext } from '../kit/types'
import { goToTime, showCustomRange, viewOf, type GoResult } from './go-to'
import { dayBounds, parseDateTime, RANGE_PRESETS, rangeStart, toInputs } from './go-to-date'
import { liveCharts } from './live-charts'

// 转到日期（Alt+G）照 TradingView 底部的 Go to：「日期」页转到某一刻，「自定义区间」页设起、止。
// 日期与时刻按这张图的时区解读（设置 › 时间轴 › 时区，默认跟随菜单 › 设置 › 时区）；时刻可以空（起、日期页是当天 0 点，止是当天结束）。

const TABS = [
  ['date', '日期'],
  ['range', '自定义区间'],
] as const
type Tab = (typeof TABS)[number][0]

/** 输入框的初值：日期页是图上最新一根所在的日子，自定义区间是最近一个月；图上没有数据时留空。 */
function initial(id: string, zone: Zone) {
  const bars = liveCharts.get(id)?.mainSeries().bars()
  const last = bars?.at(-1)?.time
  if (last === undefined) return { last: '', from: '' }
  const month = RANGE_PRESETS.find((preset) => preset.id === '1M')!
  return { last: toInputs(last, zone).date, from: toInputs(rangeStart(month, last, zone) ?? last, zone).date }
}

export function GoToDateDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  // 每次打开都从头来：输入框回到初值，上一次的错误不留（换 key 重建表单）。
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession(session + 1)
  }
  return <GoToForm key={session} ctx={ctx} open={open} onClose={onClose} />
}

function GoToForm({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const id = ctx.instance.id
  const view = viewOf(ctx.settings, ctx.instance.symbol)
  const formId = useId()
  // 偏移（夏令时）按打开这一刻算，不在渲染里取时间。
  const [openedAt] = useState(() => Date.now())
  const [start] = useState(() => initial(id, view.zone))
  const [tab, setTab] = useState<Tab>('date')
  const [date, setDate] = useState(start.last)
  const [time, setTime] = useState('')
  const [fromDate, setFromDate] = useState(start.from)
  const [fromTime, setFromTime] = useState('')
  const [toDate, setToDate] = useState(start.last)
  const [toTime, setToTime] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    let task: Promise<GoResult>
    if (tab === 'date') {
      const target = parseDateTime(date, time, view.zone)
      if (target === null) return setError(date === '' ? '请选一个日期' : '日期或时刻不对')
      task = goToTime(id, target, view)
    } else {
      const from = parseDateTime(fromDate, fromTime, view.zone)
      const to = toTime === '' ? (dayBounds(toDate, view.zone)?.end ?? null) : parseDateTime(toDate, toTime, view.zone)
      if (from === null) return setError(fromDate === '' ? '请选起的日期' : '起的日期或时刻不对')
      if (to === null) return setError(toDate === '' ? '请选止的日期' : '止的日期或时刻不对')
      if (from > to) return setError('起要在止之前')
      task = showCustomRange(id, from, to, view)
    }
    setError(null)
    setBusy(true)
    const result = await task
    setBusy(false)
    if (result.ok) onClose()
    else setError(result.message)
  }

  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title="转到日期"
      description="把图表转到某个日期和时刻，或把可见范围设成一段区间；日期和时刻按这张图的时区解读。"
      width={460}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button type="submit" form={formId} variant="primary" disabled={busy}>
            {busy ? '正在补历史…' : tab === 'date' ? '转到' : '显示这一段'}
          </Button>
        </>
      }
    >
      <form id={formId} className="k-dlg-body kc-goto-form" onSubmit={submit}>
        <Segmented
          size="sm"
          label="转到的方式"
          value={tab}
          options={TABS}
          onValue={(next) => {
            setTab(next as Tab)
            setError(null)
          }}
        />
        {tab === 'date' ? (
          <Row first label="日期" name="转到" date={date} time={time} onDate={setDate} onTime={setTime} />
        ) : (
          <>
            <Row first label="起" name="起" date={fromDate} time={fromTime} onDate={setFromDate} onTime={setFromTime} />
            <Row label="止" name="止" date={toDate} time={toTime} onDate={setToDate} onTime={setToTime} />
          </>
        )}
        <p className="kc-goto-help" data-testid="goto-zone">
          日期和时刻按 {zoneLabel(view.zone, openedAt)} 解读。
        </p>
        <p className="kc-goto-help">
          {tab === 'date'
            ? '时刻留空是当天 0 点。那一刻之前图上还没有的，会往前补历史。'
            : '时刻留空：起是当天 0 点，止是当天结束。'}
        </p>
        <p className={`kc-goto-message${error ? ' is-bad' : ''}`} role="alert">
          {error ?? ''}
        </p>
      </form>
    </ConsoleDialog>
  )
}

function Row({
  first,
  label,
  name,
  date,
  time,
  onDate,
  onTime,
}: {
  /** 打开或换页时光标放在这一行的日期上。 */
  first?: boolean
  label: string
  /** 读屏用的名字：「转到的日期」「起的时刻」。 */
  name: string
  date: string
  time: string
  onDate: (value: string) => void
  onTime: (value: string) => void
}) {
  return (
    <div className="kc-goto-row">
      <span className="kc-goto-label">{label}</span>
      <span className="kc-goto-inputs">
        <TextInput
          type="date"
          aria-label={`${name}的日期`}
          autoFocus={first}
          className="kc-goto-date"
          value={date}
          onChange={(event) => onDate(event.target.value)}
        />
        <TextInput
          type="time"
          aria-label={`${name}的时刻`}
          className="kc-goto-time"
          value={time}
          onChange={(event) => onTime(event.target.value)}
        />
      </span>
    </div>
  )
}
