// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { openSourceIds } from '../../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { useId, useState, type FormEvent } from 'react'
import { knownInstrument, useDirectory, useServiceSources } from '../../../connections/sources/data-sources'
import { sourceFor } from '../../../connections/sources/sources'
import { zoneLabel } from '../../../time/zone'
import { Button } from '../../../ui/Button'
import { ConsoleDialog } from '../../../ui/ConsoleDialog'
import { DateTimeInput } from '../../../ui/DateTimeInput'
import { usePanelHost } from '../../kit/host'
import type { PanelContext } from '../../kit/types'
import { EstimateBadge } from '../../kit/EstimateBadge'
import { useChartZone } from '../../kit/drawing/chart-zone'
import { parseDateTime, toInputs } from '../timeframe/go-to-date'
import { coverageText, estimatedFrom, replayCoverage } from './replay-coverage'
import { startFromDate } from './replay-session'

// 回放的「选择日期…」（#251，照 TradingView：选一个日期当起点，含「选第一个可用日」；选的日期没有数据时从第一根可用的开始）。
// 日期与时刻按这张图的时区解读（输入框下面写明是哪个），跟「转到日期」一样；时刻留空是当天 0 点。
// 日期只能选数据源有数据的那一段（最早有数据的那天到今天）；逐笔只覆盖最近一段的数据源（币安永续 48 小时……）写明逐笔从哪一刻起，
// 日期框的 min / max 只管日历弹层能翻到哪；表单不走浏览器的校验（noValidate），手打早于最早数据的照 TradingView 从第一根开始、晚于现在的写我们自己的原因。
// 选的起点早于它时当场说「回放交易会按 K 线估算」，并给「选最早有逐笔的时刻」（#394，决策记录 0032，replay-coverage.ts）。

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
  const { t } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  useServiceSources()
  const zone = useChartZone(ctx)
  const formId = useId()
  // 偏移（夏令时）按打开这一刻算，不在渲染里取时间。
  const [openedAt] = useState(() => Date.now())
  const symbol = ctx.instance.symbol
  // 产品类型从品种目录来：目录到了要重画（不然认不出是永续还是现货）
  useDirectory(connections)
  const source = symbol ? sourceFor(symbol, connections, ctx.instance.id) : undefined
  const first = source?.firstTime ?? null
  const coverage =
    source && symbol
      ? replayCoverage(source.firstTime, source.replayHistory, knownInstrument(symbol)?.product, symbol, openedAt)
      : null
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [error, setError] = useState<string | null>(null)
  const chosen = parseDateTime(date, time === '' ? '00:00' : time, zone)
  const estimate = coverage !== null && chosen !== null && estimatedFrom(coverage, chosen)
  const fill = (at: number) => {
    const inputs = toInputs(at, zone)
    setDate(inputs.date)
    setTime(inputs.time)
    setError(null)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const target = parseDateTime(date, time, zone)
    if (target === null) return setError(date === '' ? t`请选一个日期` : t`日期或时刻不对`)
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
      title={t`选择回放起点`}
      description={t({
        message:
          '选一个日期和时刻当回放的起点（按这张图的时区解读）；起点落在哪根 K 线就从哪根开始，早于最早有数据的时刻就从第一根可用的开始。',
        context: 'tooltip',
      })}
      width={460}
      footer={
        <>
          <Button onClick={onClose}>
            <Trans>取消</Trans>
          </Button>
          <Button type="submit" form={formId} variant="primary">
            <Trans>从这里开始</Trans>
          </Button>
        </>
      }
    >
      <form id={formId} className="k-dlg-body kc-goto-form" noValidate onSubmit={submit}>
        <div className="kc-goto-row">
          <span className="kc-goto-label">
            <Trans>日期</Trans>
          </span>
          <DateTimeInput
            label={t`回放起点`}
            autoFocus
            min={first === null ? undefined : toInputs(first, zone).date}
            max={toInputs(openedAt, zone).date}
            date={date}
            onDate={setDate}
            time={time}
            onTime={setTime}
          />
        </div>
        <div className="kc-goto-actions">
          <Button size="sm" disabled={first === null} onClick={() => first !== null && fill(first)}>
            <Trans>选第一个可用日</Trans>
          </Button>
          {coverage?.tradesFrom != null && coverage.tradesFrom !== Infinity && (
            <Button size="sm" onClick={() => fill(Math.ceil(coverage.tradesFrom! / 60_000) * 60_000)}>
              <Trans>选最早有逐笔的时刻</Trans>
            </Button>
          )}
        </div>
        {coverage && (
          <p className="kc-goto-help" data-testid="replay-coverage">
            {coverageText(coverage, zone)}
          </p>
        )}
        {estimate && (
          <p className="kc-goto-help" role="note">
            <EstimateBadge /> <Trans>这个起点没有能用来撮合的逐笔：回放交易会按 {coverage!.finest} K 线估算。</Trans>
          </p>
        )}
        <p className="kc-goto-help" data-testid="replay-zone">
          <Trans>日期和时刻按 {zoneLabel(zone, openedAt)} 解读。</Trans>
        </p>
        <p className="kc-goto-help">
          <Trans>时刻留空是当天 0 点。选的日期没有数据时，从第一根可用的开始。</Trans>
        </p>
        <p className={`kc-goto-message${error ? ' is-bad' : ''}`} role="alert">
          {error ?? ''}
        </p>
      </form>
    </ConsoleDialog>
  )
}
