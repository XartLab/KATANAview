// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import type { BriefModule } from '../../analysis/brief/doc'
import { briefHistory, nextDayHistory, type BriefDay, type DayState } from '../../analysis/brief/history'
import { Button } from '../../ui/Button'
import { Led, type LedState } from '../../ui/Led'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'

// 稿件格的「历史」（#3014，TSP R03）：这个模块存过的稿，按 A 股交易日倒序一天一行——交易日、状态（草稿 / 已接受 / 已退回）、
// 几版（明日验证是几条）、写稿时的关注方向。点一行只读看那天的稿；顶上「回到今天」。
// 参考 TSP（shy3130/tick-stock-panel@2fcd397，MIT，2026-12-23 读）操作说明书.md 766–789 行的归档与回看：它按生成时间列报告，
// 这里按交易日（休市日的稿归到它说的那个交易日），同一天的几版合成一行，旧版不丢（稿件库里留着）。

const LED: Record<DayState, LedState> = { draft: 'warn', accepted: 'ok', rejected: 'off' }

export function BriefHistory({
  module,
  today,
  onOpen,
  onBack,
}: {
  module: BriefModule
  /** 格子现在看的那一天：列表里标「当前」，点它等于回到今天。 */
  today: string
  onOpen: (date: string) => void
  onBack: () => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const entries = useSelector(host.briefs.store, (state) => state.entries)
  const checks = useSelector(host.briefs.store, (state) => state.checks)
  const loaded = useSelector(host.briefs.store, (state) => state.ready)
  const days = useMemo(
    () => (module === 'nextDay' ? nextDayHistory(entries, checks) : briefHistory(entries, module)),
    [module, entries, checks],
  )
  const STATE: Record<DayState, string> = { draft: t`草稿`, accepted: t`已接受`, rejected: t`已退回` }
  // 这一列在复盘、早报是接受过几版，在明日验证是那天留下几条条件（跟版本无关，写全「条件」免得当成版数）；没有就写「—」。
  const countText = (day: BriefDay) =>
    day.count === 0 ? '—' : module === 'nextDay' ? t`${day.count} 条条件` : t`${day.count} 版`
  const back = (
    <Button size="sm" onClick={onBack}>
      {t`回到今天`}
    </Button>
  )
  if (!loaded) return null
  if (days.length === 0)
    return (
      <PanelState title={t`还没有存过的稿`} actions={back}>
        <p>
          {module === 'nextDay'
            ? t`写下的明日验证会按写条件的交易日列在这里，草稿、接受、退回的都留着。`
            : t`Agent 交的稿放进看板以后按交易日列在这里，草稿、接受、退回的都留着；改了关注方向重写是新的一版，旧版不丢。`}
        </p>
      </PanelState>
    )
  return (
    <section className="kc-brief-history" aria-label={t`历史`}>
      <div className="kc-brief-bar">
        <h3 className="kc-an-text is-title">{t`历史 · ${days.length} 个交易日`}</h3>
        {back}
      </div>
      <ol className="kc-brief-days">
        {days.map((day) => {
          const count = countText(day)
          const current = day.date === today
          return (
            <li key={day.date}>
              <button
                type="button"
                className="kc-brief-day"
                aria-current={current ? 'date' : undefined}
                onClick={() => (current ? onBack() : onOpen(day.date))}
              >
                <span className="kc-brief-day-date">{day.date}</span>
                <span className="kc-brief-day-state">
                  {/* 退回是熄灭的灯：加 bare 画一圈 secondary 文字色的环，深底上也看得见（Graphite / Console 都是）。 */}
                  <Led state={LED[day.state]} bare={day.state === 'rejected'} label={STATE[day.state]} />
                  {STATE[day.state]}
                </span>
                {/* 几版、当前两格一直在（空的也占位），几行的方向才对得齐。 */}
                <span className="kc-brief-day-count">{count}</span>
                <span className="kc-brief-day-today">{current ? t`当前` : null}</span>
                <span className={`kc-brief-day-focus${day.focus ? '' : ' is-none'}`} title={day.focus ?? undefined}>
                  {day.focus ?? t`未填关注方向`}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
