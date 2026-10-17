// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useId, useState, type FormEvent } from 'react'
import { useServiceSources } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { parseDateTime, toInputs, zoneOf } from './go-to-date'
import { startFromDate } from './replay-session'

// 回放的「选择日期…」（#251，照 TradingView：选一个日期当起点，含「选第一个可用日」；选的日期没有数据时从第一根可用的开始）。
// 日期与时刻按图表的时区设置解读，跟「转到日期」一样；时刻留空是当天 0 点。

export function ReplayDateDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  // 每次打开都从头来（换 key 重建表单）。
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession(session + 1)
  }
  return <ReplayDateForm key={session} ctx={ctx} open={open} onClose={onClose} />
}

function ReplayDateForm({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  useServiceSources()
  const zone = zoneOf(ctx.settings.timezone)
  const formId = useId()
  const symbol = ctx.instance.symbol
  const first = symbol ? (sourceFor(symbol, connections, ctx.instance.id)?.firstTime ?? null) : null
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const target = parseDateTime(date, time, zone)
    if (target === null) return setError(date === '' ? '请选一个日期' : '日期或时刻不对')
    const problem = startFromDate(ctx, host, target)
    if (problem) return setError(problem)
    onClose()
  }

  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title="选择回放起点"
      meta={zone === 'local' ? '本地时间' : 'UTC'}
      description="选一个日期和时刻当回放的起点；起点落在哪根 K 线就从哪根开始，早于最早有数据的时刻就从第一根可用的开始。"
      width={460}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button type="submit" form={formId} variant="primary">
            从这里开始
          </Button>
        </>
      }
    >
      <form id={formId} className="k-dlg-body kc-goto-form" onSubmit={submit}>
        <div className="kc-goto-row">
          <span className="kc-goto-label">日期</span>
          <span className="kc-goto-inputs">
            <TextInput
              type="date"
              aria-label="回放起点的日期"
              autoFocus
              className="kc-goto-date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
            <TextInput
              type="time"
              aria-label="回放起点的时刻"
              className="kc-goto-time"
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          </span>
        </div>
        <div>
          <Button
            size="sm"
            disabled={first === null}
            onClick={() => {
              if (first === null) return
              const inputs = toInputs(first, zone)
              setDate(inputs.date)
              setTime(inputs.time)
              setError(null)
            }}
          >
            选第一个可用日
          </Button>
        </div>
        <p className="kc-goto-help">时刻留空是当天 0 点。选的日期没有数据时，从第一根可用的开始。</p>
        <p className={`kc-goto-message${error ? ' is-bad' : ''}`} role="alert">
          {error ?? ''}
        </p>
      </form>
    </ConsoleDialog>
  )
}
