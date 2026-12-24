// SPDX-License-Identifier: AGPL-3.0-only
import { recapClosed, recapIndexRows, recapTableDate, type IndexRecap } from '@katanaview/market/cn-recap-periods'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { Button, Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { InfoIcon } from 'lucide-react'
import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { PeriodStrip, type PeriodCell } from '../../ui/PeriodStrip'
import { Segmented } from '../../ui/Segmented'
import { now } from '../../connections/clock'
import { reasonText } from '../kit/table/use-cn-columns'
import { RecapPeriodDetail } from './RecapPeriodDetail'
import {
  hasReading,
  intradayStillMoving,
  percentText,
  periodWindow,
  RECAP_INDICES,
  shareText,
} from './recap-periods-model'
import { dayPhrase, periodName, periodWord } from './recap-periods-text'
import '../../styles/recap-periods.css'

// 复盘总结格顶上的四段条（#2977，复盘吧 Z40）：上证、深成、创业板指三条分时各切成开盘 / 上午 / 下午 / 尾盘四段，每段一格
// （迷你走势、段涨跌、形态词、成交占比），点一格展开这一段的分钟明细。数由市场包 cn-recap-periods.ts 从 cn.intraday 算，跟有没有 Agent 无关。
// 一次看一条（上面切指数，格子大、带迷你走势）或三条并排（看分化，格子只写涨跌与形态）；选哪个只是这次会话的界面状态，不存。
// cn.intraday 只给最近一个有分时的交易日：跟复盘的日子对不上（盘中看昨天的复盘、选了往日）就照实写，不拿别的日子顶。
// 取不到写一行原因，不挡下面的稿；没收盘时按数据集的刷新周期重取，收了盘不再取。

type Query = (dataset: string, params: Record<string, unknown>, signal: AbortSignal) => Promise<DatasetTable>
type Load = { ok: true; table: DatasetTable } | { ok: false; reason: string }

const DATASET = 'cn.intraday'
const ALL = 'all'
/** 取不到时多久再试：同自选热榜、cn 列的 30 秒（use-cn-columns.ts 的 RETRY_MS）。 */
const RETRY_MS = 30_000

export function RecapPeriodsStrip({
  date,
  time,
  query,
  source,
  seconds,
}: {
  date: string
  time: number
  /** 提供 cn.intraday 的连接的取数；没有连接提供是 null。 */
  query: Query | null
  /** 提供它的连接（换了重取）。 */
  source: string | null
  /** 数据集声明的刷新周期（秒）；不是定时刷新的是 null。 */
  seconds: number | null
}) {
  const { t } = useLingui()
  const [load, setLoad] = useState<Load | null>(null)
  const [view, setView] = useState<string>(RECAP_INDICES[0])
  const [open, setOpen] = useState<{ symbol: string; period: string } | null>(null)
  const currentQuery = useEffectEvent(() => query)

  useEffect(() => {
    if (!source) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const fetchOnce = () => {
      const run = currentQuery()
      if (!run) return
      run(DATASET, {}, controller.signal)
        .then((table) => {
          if (controller.signal.aborted) return
          setLoad({ ok: true, table })
          // 按取到的这张分时是哪一天、那天收没收盘定（不按复盘格的日子）：收了盘不会再变，不再取；没收盘按刷新周期重取。
          if (intradayStillMoving(table.rows, now()) && seconds !== null) timer = setTimeout(fetchOnce, seconds * 1000)
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          // 重取失败时留着上一次取到的数（决策记录 0037 的停住口径），没取到过才写原因。
          setLoad((current) => (current?.ok ? current : { ok: false, reason: reasonText(error) }))
          timer = setTimeout(fetchOnce, Math.max((seconds ?? 0) * 1000, RETRY_MS))
        })
    }
    fetchOnce()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
    // 复盘格换了日子（15:05 从昨天切到今天、选了往日）也从头取：手里那张可能是换日子之前取的。
  }, [source, seconds, date])

  // 手里这张分时的那一天收没收盘（跨过 15:00 要重算四段的状态，平时只跟着表变）。
  const loadedDay = load?.ok ? recapTableDate(load.table.rows) : null
  const loadedClosed = loadedDay !== null && recapClosed(loadedDay, time)
  const indices = useMemo<IndexRecap[]>(
    () => (load?.ok ? recapIndexRows(load.table.rows, RECAP_INDICES, () => loadedClosed) : []),
    [load, loadedClosed],
  )

  const names: Record<string, string> = {
    '000001.XSHG': t`上证指数`,
    '399001.XSHE': t`深证成指`,
    '399006.XSHE': t`创业板指`,
  }
  const shortNames: Record<string, string> = {
    '000001.XSHG': t`上证`,
    '399001.XSHE': t`深成`,
    '399006.XSHE': t`创业板`,
  }

  if (!query) return <p className="kc-rp-note">{t`四段解读要指数分时（分时数据），现在的连接不提供。`}</p>
  if (!load) return <p className="kc-rp-note">{t`四段解读：取指数分时…`}</p>
  if (!load.ok) return <p className="kc-rp-note">{t`四段解读取不到：${load.reason}`}</p>
  if (indices.length === 0) return <p className="kc-rp-note">{t`四段解读：分时里没有这三个指数。`}</p>
  const day = indices[0].date
  if (day !== date)
    return <p className="kc-rp-note">{t`四段解读：分时只给最近一个交易日（${day}），${date} 的取不到。`}</p>

  const cellsOf = (item: IndexRecap, compact: boolean): PeriodCell[] =>
    item.recap.periods.map((period) => {
      const change = percentText(period.change)
      const share = shareText(period.share)
      const window = periodWindow(item.points, period.id)
      const word = periodWord(period)
      const readable = hasReading(period)
      const gaps = period.gaps.reduce((sum, gap) => sum + gap.count, 0)
      return {
        id: period.id,
        label: periodName(period.id),
        range: `${period.from}–${period.to}`,
        values: compact ? [] : window.values,
        baseline: period.start?.changePercent ?? null,
        value: readable ? change.text : '—',
        tone: readable ? change.tone : 'flat',
        word,
        foot: !readable
          ? ''
          : share
            ? item.recap.closed
              ? t`成交 ${share}`
              : t`至今 ${share}`
            : gaps > 0
              ? t`缺 ${gaps} 分钟`
              : period.amount === null
                ? t`段界缺分钟`
                : t`全天成交缺`,
        muted: !readable,
        description: readable
          ? t`${names[item.symbol]} ${periodName(period.id)} ${period.from} 到 ${period.to}：${change.text}，${word}${share ? t`，成交占 ${share}` : ''}${gaps > 0 ? t`，缺 ${gaps} 分钟` : ''}`
          : t`${names[item.symbol]} ${periodName(period.id)} ${period.from} 到 ${period.to}：${word}`,
      }
    })

  const summary = (item: IndexRecap) => {
    const phrase = dayPhrase(item.recap)
    const close = percentText(item.recap.close?.changePercent ?? null)
    return (
      <span className="kc-rp-summary">
        <span className="kc-rp-phrase">{phrase ?? t`走势不全`}</span>
        {!item.recap.closed && <span className="kc-rp-live">{t`盘中，到 ${item.recap.close?.clock ?? '—'}`}</span>}
        <span className={`kc-rp-num is-${close.tone}`}>
          {item.recap.closed ? t`收 ${close.text}` : t`现 ${close.text}`}
        </span>
        <span className="kc-rp-amp">{t`振幅 ${percentText(item.recap.amplitude, false).text}`}</span>
      </span>
    )
  }

  const selectedItem = open ? indices.find((item) => item.symbol === open.symbol) : undefined
  const selectedPeriod = selectedItem?.recap.periods.find((period) => period.id === open?.period)
  const detail = selectedItem && selectedPeriod && hasReading(selectedPeriod) && (
    <RecapPeriodDetail
      name={names[selectedItem.symbol]}
      period={selectedPeriod}
      window={periodWindow(selectedItem.points, selectedPeriod.id)}
      onClose={() => setOpen(null)}
    />
  )
  const single = view === ALL ? null : (indices.find((item) => item.symbol === view) ?? indices[0])

  return (
    <section className="kc-rp" aria-label={t`四个时段`}>
      <div className="kc-rp-head">
        {single ? (
          <span className="kc-rp-title">
            <span className="kc-rp-name">{names[single.symbol]}</span>
            {summary(single)}
          </span>
        ) : (
          <span className="kc-rp-title">
            <span className="kc-rp-name">{t`三大指数`}</span>
          </span>
        )}
        <span className="kc-rp-tools">
          <Segmented
            size="sm"
            label={t`看哪个指数`}
            value={view}
            options={[
              ...indices.map((item) => [item.symbol, shortNames[item.symbol]] as const),
              [ALL, t`并排`] as const,
            ]}
            onValue={(next) => {
              setView(next)
              setOpen(null)
            }}
          />
          <Popover>
            <PopoverTrigger asChild>
              <Button size="icon" variant="ghost" className="kc-rp-info" aria-label={t`口径`}>
                <InfoIcon aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="kc-rp-rule">
              {t`按指数分时（cn.intraday）算：开盘 09:30–10:00 从开盘价起，上午 10:00–11:30，下午从 11:30 接 13:00–14:30（午休不算），尾盘 14:30–15:00。段涨跌是段尾减段首（相对昨收），振幅是段内最高减最低，成交占比是这一段的成交额占全天。形态：振幅很小（不到 0.1 个百分点，或不到这段时长按全天振幅该有的一半）是窄幅震荡；净涨跌不少于振幅一半是单边；否则上影长是冲高回落、下影长是探底回升。缺的分钟不插值。形态的门槛还在校准。`}
            </PopoverContent>
          </Popover>
        </span>
      </div>
      {single ? (
        <PeriodStrip
          label={t`${names[single.symbol]} 四个时段`}
          cells={cellsOf(single, false)}
          selected={open?.symbol === single.symbol ? open.period : null}
          onSelect={(period) => setOpen(period ? { symbol: single.symbol, period } : null)}
        />
      ) : (
        <div className="kc-rp-matrix">
          <div className="kc-rp-matrix-head" aria-hidden="true">
            <span />
            <div className="kc-period-strip">
              {indices[0].recap.periods.map((period) => (
                <span key={period.id}>{periodName(period.id)}</span>
              ))}
            </div>
          </div>
          {indices.map((item) => {
            const close = percentText(item.recap.close?.changePercent ?? null)
            return (
              <div key={item.symbol} className="kc-rp-row">
                <span className="kc-rp-row-name">
                  <span>{shortNames[item.symbol]}</span>
                  <span className={`kc-rp-num is-${close.tone}`}>{close.text}</span>
                  <span className="kc-rp-row-phrase">{dayPhrase(item.recap) ?? '—'}</span>
                </span>
                <PeriodStrip
                  label={t`${names[item.symbol]} 四个时段`}
                  cells={cellsOf(item, true)}
                  selected={open?.symbol === item.symbol ? open.period : null}
                  onSelect={(period) => setOpen(period ? { symbol: item.symbol, period } : null)}
                  compact
                />
              </div>
            )
          })}
        </div>
      )}
      {detail}
    </section>
  )
}
