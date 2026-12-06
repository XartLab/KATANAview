// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import {
  BUILTIN_SIGNALS,
  beijingClock,
  signalSide,
  type BuiltinSignal,
  type MinuteSignal,
} from '@katanaview/market/cn-minute-signals'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Instrument } from '@katanaview/market/instruments'
import type { DataSource } from '../../connections/source-types'
import { Button } from '../../ui/Button'
import { Toggle } from '../../ui/Toggle'
import { formatValue } from '../format'
import type { SymbolRowActions } from '../functions'
import {
  ASHARE_SYMBOL,
  COOLDOWNS,
  HORIZON_KEYS,
  maxSymbols,
  PARALLEL_FETCHES,
  REPLAY_DAYS,
  SURGE_MULTIPLES,
  inParallel,
  loadMinuteBars,
  replayOne,
  signalOf,
  sortRows,
  summarize,
  timeOfDay,
  type LoadedBars,
  type ReplayParams,
  type ReplayRow,
} from '../minute-signal-replay'
import { rpsSheet, sheetCsv, type RpsSheetColumn } from '../rps-model'
import type { TableColumn, TableRow } from '../table-rows'
import { SelectView } from '../views/SelectView'
import { DataTable } from './DataTable'
import '../../styles/minute-signals.css'

// 盘中信号回放（TSP G04，#2760）：选信号、区间、范围，用历史 1 分钟 K 重放，列出每次触发（时刻、价、当时的涨跌幅 / 离均价 / 放量比、之后 5 / 15 / 30 分钟与到收盘），
// 汇总每档的平均、中位数、胜率，加一条「一天里什么时候触发」的分布；点一行把联动组的图表摆到那一刻并标出。
// TSP 的回放只有接口（只回日期、时刻、代码），没有页面；这里是我们的做法。表格是目录同一份 DataTable（列、窄格收列、行菜单、涨跌上色都同表格组件）。
// 取到的分钟 K 按「品种 + 区间」留在件里：换信号、冷却、放量参数只重算，不重取。

/** 表上最多画几行：多的写「另有 N 次」，导出含全部（不变量：不悄悄截断）。依据：同 RPS 的 SHOWN_ROWS（待定，测量票 #1969）。 */
const SHOWN_ROWS = 200
/** 分布条一格几分钟：240 个交易分钟分成 48 格，一格约是窄格里的 6px（380px 宽减内距）。推导。 */
const BIN_MINUTES = 5

type Loaded = { key: string; bars: Map<string, LoadedBars>; failed: Map<string, string>; done: number }

export function MinuteSignalReplayView({
  params,
  onParams,
  symbol,
  watchlist,
  source,
  instruments,
  onShow,
  onMarks,
  actions,
}: {
  params: ReplayParams
  onParams: (next: ReplayParams) => void
  /** 联动组的品种（范围是「联动品种」时回放它）。 */
  symbol: string | null
  /** 面板的自选列表（范围是「自选列表」时回放其中的 A 股）；宿主没给就没有这个范围。 */
  watchlist?: { name: string; symbols: readonly string[] }
  source: (symbol: string) => DataSource | null
  /** 品种的目录条目（简称、板块、ST 标记；数据源的品种目录）：名字没有写代码，规则没有不标涨跌停。 */
  instruments: ReadonlyMap<string, Instrument>
  /** 在联动组的图上看这一次触发；没进联动组回原因。 */
  onShow?: (symbol: string, time: number) => { ok: true } | { ok: false; message: string }
  /** 把信号登给联动组的图（all：画全部触发点，图在 1 分钟周期时；关着只画点过的那一次）；null 摘掉。 */
  onMarks?: (marks: { id: BuiltinSignal; signal: MinuteSignal; label: string; all: boolean } | null) => void
  actions?: SymbolRowActions
}) {
  const { t } = useLingui()
  const names = useMemo(
    () => new Map([...instruments].flatMap(([ref, item]) => (item.name ? [[ref, item.name] as const] : []))),
    [instruments],
  )
  const signalNames: Record<BuiltinSignal, string> = {
    avgCrossUp: t`价上穿分时均价`,
    avgCrossDown: t`价下穿分时均价`,
    turnUp: t`翻红（上穿昨收）`,
    turnDown: t`翻绿（下穿昨收）`,
    open30Break: t`突破 30 分钟高点`,
    open30Breakdown: t`跌破 30 分钟低点`,
    dayHigh: t`收在日内新高`,
    dayLow: t`收在日内新低`,
    volumeSurge: t`放量`,
  }
  const signalNotes: Record<BuiltinSignal, string> = {
    avgCrossUp: t`上一根收盘不高于分时均价、这一根高于`,
    avgCrossDown: t`上一根收盘不低于分时均价、这一根低于`,
    turnUp: t`相对昨收的涨跌幅由不高于 0 变成高于 0`,
    turnDown: t`相对昨收的涨跌幅由不低于 0 变成低于 0`,
    open30Break: t`收盘由不高于变成高于开盘 30 分钟（09:30–09:59）的最高价`,
    open30Breakdown: t`收盘由不低于变成低于开盘 30 分钟（09:30–09:59）的最低价`,
    dayHigh: t`收盘等于当日到这一根为止的最高价`,
    dayLow: t`收盘等于当日到这一根为止的最低价`,
    volumeSurge: t`最近 ${params.window} 分钟的量是再往前 ${params.window} 分钟的 ${params.multiple} 倍及以上（同一时段里比）`,
  }
  const set = (patch: Partial<ReplayParams>) => onParams({ ...params, ...patch })

  // 范围：联动品种，或自选列表里的 A 股（一次最多 maxSymbols(区间) 只）。
  const scoped = params.scope === 'watchlist' && watchlist ? [...watchlist.symbols] : symbol === null ? [] : [symbol]
  const ashare = scoped.filter((ref) => ASHARE_SYMBOL.test(ref))
  const limit = maxSymbols(params.days)
  const targets = ashare.slice(0, limit)
  const skipped = { other: scoped.length - ashare.length, over: ashare.length - targets.length }
  const fetchKey = `${params.days}|${targets.join(',')}`

  const [loaded, setLoaded] = useState<Loaded | null>(null)
  // 取数：品种或区间变了才重取；换信号只重算。中止上一轮（参数又变了、件卸了）。
  const sourceRef = useRef(source)
  useEffect(() => {
    sourceRef.current = source
  })
  useEffect(() => {
    if (targets.length === 0) return
    const abort = new AbortController()
    const bars = new Map<string, LoadedBars>()
    const failed = new Map<string, string>()
    let done = 0
    const publish = () => setLoaded({ key: fetchKey, bars: new Map(bars), failed: new Map(failed), done })
    publish()
    void inParallel(
      targets,
      PARALLEL_FETCHES,
      async (ref) => {
        const feedSource = sourceRef.current(ref)
        try {
          if (!feedSource) failed.set(ref, t`没有连接提供这只票的行情`)
          else bars.set(ref, await loadMinuteBars(feedSource.feed(), ref, params.days, feedSource.now(), abort.signal))
        } catch (error) {
          if (abort.signal.aborted) return
          failed.set(ref, error instanceof Error && error.message ? error.message : t`取数失败，服务没有说原因`)
        }
        done += 1
        if (!abort.signal.aborted) publish()
      },
      abort.signal,
    )
    return () => abort.abort()
    // targets 由 fetchKey 表达（同一组品种、同一区间不重取）；t 只用来写原因。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchKey])

  const current = loaded?.key === fetchKey ? loaded : null
  const signal = useMemo(() => signalOf(params), [params])
  const rows = useMemo(() => {
    if (!current) return []
    const out: ReplayRow[] = []
    for (const [ref, bars] of current.bars)
      out.push(...replayOne(ref, names.get(ref) ?? ref, bars, signal, params.window, instruments.get(ref)))
    return sortRows(out)
  }, [current, signal, names, instruments, params.window])
  const summary = useMemo(() => summarize(rows), [rows])
  const bins = useMemo(() => timeOfDay(rows, BIN_MINUTES), [rows])
  const loading = targets.length > 0 && (!current || current.done < targets.length)
  const covered = useMemo(() => {
    const days = new Set<string>()
    let bars = 0
    for (const item of current?.bars.values() ?? []) {
      for (const day of item.days) days.add(day)
      // 只数区间里的柱（多取的前一天只为昨收，不算进「共多少根」）
      const inRange = new Set(item.days)
      bars += item.bars.filter((bar) => inRange.has(beijingClock(bar.time).day)).length
    }
    return { days: [...days].sort(), bars }
  }, [current])
  const shortOf = current
    ? [...current.bars].filter(([, item]) => item.days.length < params.days).map(([ref]) => ref)
    : []
  // 数据窗口最早那天只有后半段（缺上午）的票：那天只预热、不回放，按天归在一起写出来。
  const partialOf = new Map<string, string[]>()
  for (const [ref, item] of current?.bars ?? [])
    if (item.partial) partialOf.set(item.partial, [...(partialOf.get(item.partial) ?? []), ref])

  // 图上的标记：开着时把当前信号交给联动组的图（图在 1 分钟周期时按自己的 K 线算出全部触发点）。
  const [marking, setMarking] = useState(true)
  const label = signalNames[params.signal]
  useEffect(() => {
    onMarks?.({ id: params.signal, signal, label, all: marking })
  }, [onMarks, marking, signal, params.signal, label])
  useEffect(() => () => onMarks?.(null), [onMarks])

  const [notice, setNotice] = useState<string | null>(null)
  const show = (row: TableRow) => {
    const result = onShow?.(String(row.symbol), Number(row.time))
    setNotice(result && !result.ok ? result.message : null)
  }

  const single = params.scope === 'symbol'
  // A 股股票的最小价位 0.01，基金（沪 5 字头、深 1 字头）0.001：价按最小价位写足位数，不写成 22.4 与 22.31 混着。
  const priceDigits = targets.some((ref) => /^(5|1)/.test(ref)) ? 3 : 2
  const horizonLabel = (key: string) => (key === 'close' ? t`到收盘` : t`之后 ${Number(key.slice(1))} 分钟`)
  const volumeLabel = t`${params.window} 分钟放量比`
  const columns: TableColumn[] = [
    ...(single ? [] : [{ key: 'name', label: t`名称`, item: 'symbol', nameKey: 'name', maxWidth: 140 } as TableColumn]),
    { key: 'time', label: t`时刻`, format: 'datetime' },
    { key: 'price', label: t`价`, format: 'number', digits: priceDigits, signed: false },
    // 收在涨跌停价上的触发标出来（封板时价不动、均价靠过来，穿越类信号在板上来回触发）；一次都没有就不占一列。
    ...(rows.some((row) => row.limit !== '')
      ? [
          {
            key: 'limit',
            label: t`板`,
            item: 'badge',
            map: { up: t`涨停`, down: t`跌停` },
            tones: { up: 'up', down: 'down' },
          } as TableColumn,
        ]
      : []),
    { key: 'change', label: t`涨跌幅`, format: 'percent', digits: 2 },
    { key: 'vwapGap', label: t`离均价`, format: 'percent', digits: 2 },
    { key: 'volRatio', label: volumeLabel, format: 'number', digits: 2, signed: false },
    ...HORIZON_KEYS.map((key): TableColumn => ({
      key,
      label: horizonLabel(key),
      format: 'percent',
      digits: 2,
      pin: key === 'm5' || key === 'close',
    })),
  ]

  const sheet: RpsSheetColumn<ReplayRow>[] = [
    { label: t`代码`, value: (row) => row.symbol },
    { label: t`名称`, value: (row) => row.name },
    { label: t`交易日`, value: (row) => row.day },
    { label: t`时刻（北京，柱的开盘）`, value: (row) => clock(row.time) },
    { label: t`价`, value: (row) => row.price },
    { label: t`涨跌停`, value: (row) => (row.limit === 'up' ? t`涨停` : row.limit === 'down' ? t`跌停` : '') },
    { label: t`涨跌幅（%）`, value: (row) => pct(row.change) },
    { label: t`离均价（%）`, value: (row) => pct(row.vwapGap) },
    { label: volumeLabel, value: (row) => row.volRatio },
    ...HORIZON_KEYS.map((key) => ({ label: t`${horizonLabel(key)}（%）`, value: (row: ReplayRow) => pct(row[key]) })),
  ]
  const save = () => {
    const text = sheetCsv(rpsSheet(sheet, rows))
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `minute-signal-${params.signal}-${covered.days.at(-1) ?? ''}.csv`
    link.click()
    URL.revokeObjectURL(url)
    setNotice(t`已导出 ${rows.length} 次触发`)
  }

  const signalOptions = BUILTIN_SIGNALS.map((id) => [id, signalNames[id]] as const)
  const scopeOptions: (readonly [string, string])[] = [
    ['symbol', t`联动品种`],
    ...(watchlist ? [['watchlist', t`自选列表`] as const] : []),
  ]
  const side = signalSide(params.signal)
  const name = symbol ? (names.get(symbol) ?? symbol) : ''

  return (
    <div className="kc-msr">
      <div className="kc-msr-controls">
        <SelectView
          label={t`信号`}
          value={params.signal}
          options={signalOptions}
          onValue={(id) => set({ signal: id as BuiltinSignal })}
        />
        {params.signal === 'volumeSurge' && (
          <>
            <SelectView
              label={t`放量窗口`}
              value={String(params.window)}
              options={[
                ['1', t`1 分钟`],
                ['3', t`3 分钟`],
                ['5', t`5 分钟`],
              ]}
              onValue={(value) => set({ window: Number(value) as ReplayParams['window'] })}
            />
            <SelectView
              label={t`倍数`}
              value={String(params.multiple)}
              options={SURGE_MULTIPLES.map((value) => [String(value), t`≥ ${value} 倍`] as const)}
              onValue={(value) => set({ multiple: Number(value) })}
            />
          </>
        )}
        <SelectView
          label={t`区间`}
          value={String(params.days)}
          options={REPLAY_DAYS.map(
            (days) => [String(days), days === 1 ? t`最近一个交易日` : t`近 ${days} 个交易日`] as const,
          )}
          onValue={(value) => set({ days: Number(value) })}
        />
        <SelectView
          label={t`范围`}
          value={params.scope}
          options={scopeOptions}
          onValue={(value) => set({ scope: value === 'watchlist' ? 'watchlist' : 'symbol' })}
        />
        <SelectView
          label={t`冷却`}
          value={String(params.cooldown)}
          options={COOLDOWNS.map(
            (minutes) => [String(minutes), minutes === 0 ? t`不冷却` : t`${minutes} 分钟`] as const,
          )}
          onValue={(value) => set({ cooldown: Number(value) })}
        />
      </div>
      <p className="kc-msr-rule">
        <span className={`kc-msr-side is-${side}`} aria-hidden="true" />
        {signalNotes[params.signal]}
        {t`；条件由不成立变成立的那一根才算一次，一直成立不重复算；只用走完的 1 分钟 K。`}
      </p>

      {targets.length === 0 ? (
        <p className="kc-msr-empty" role="status">
          {scoped.length === 0
            ? params.scope === 'watchlist'
              ? t`自选列表是空的`
              : t`联动组还没有品种：在自选或图表里选一只 A 股`
            : t`范围里没有 A 股品种（盘中信号只认沪深北的股票）`}
        </p>
      ) : (
        <>
          <div className="kc-msr-head">
            <span className="kc-msr-sum" role="status">
              {loading ? (
                t`正在取 1 分钟 K（${current?.done ?? 0} / ${targets.length} 只）…`
              ) : (
                <>
                  <b className="kc-msr-name">{single ? name : t`自选「${watchlist?.name ?? ''}」`}</b>
                  {covered.bars === 0 ? (
                    t`没有取到分钟 K`
                  ) : (
                    <>
                      {t`触发`} <b>{rows.length}</b> {t`次`}
                      {single ? null : (
                        <>
                          {' · '}
                          <b>{new Set(rows.map((row) => row.symbol)).size}</b> / {targets.length} {t`只`}
                        </>
                      )}
                      {' · '}
                      <span className="kc-msr-range" title={`${covered.days[0]} – ${covered.days.at(-1)}`}>
                        {covered.days.length === 1
                          ? t`1 个交易日（${monthDay(covered.days[0])}）`
                          : t`${covered.days.length} 个交易日（${monthDay(covered.days[0])} 至 ${monthDay(covered.days.at(-1)!)}）`}
                      </span>
                    </>
                  )}
                </>
              )}
            </span>
            {onMarks && (
              <label className="kc-msr-mark">
                <Toggle checked={marking} onChange={setMarking} label={t`在联动的图上标出`} />
                <span>{t`图上标出`}</span>
              </label>
            )}
            <Button size="sm" onClick={save} disabled={rows.length === 0}>
              {t`导出 CSV`}
            </Button>
          </div>

          {!loading && rows.length > 0 && (
            <div className="kc-msr-stats">
              <table className="kc-msr-grid" aria-label={t`触发之后的表现（事后统计）`}>
                <thead>
                  <tr>
                    <th scope="col" />
                    {HORIZON_KEYS.map((key) => (
                      <th key={key} scope="col">
                        {horizonLabel(key)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">{t`平均`}</th>
                    {HORIZON_KEYS.map((key) => (
                      <Pct key={key} value={summary.horizons[key].mean} />
                    ))}
                  </tr>
                  <tr>
                    <th scope="row">{t`中位数`}</th>
                    {HORIZON_KEYS.map((key) => (
                      <Pct key={key} value={summary.horizons[key].median} />
                    ))}
                  </tr>
                  <tr>
                    <th scope="row">{t`上涨占比`}</th>
                    {HORIZON_KEYS.map((key) => {
                      const stats = summary.horizons[key]
                      return (
                        <td key={key} title={t`有值的 ${stats.n} 次里之后上涨的占比`}>
                          {stats.winRate === null
                            ? '—'
                            : formatValue(stats.winRate, 'percent', { digits: 0, signed: false }).text}
                        </td>
                      )
                    })}
                  </tr>
                  <tr className="kc-msr-n">
                    <th scope="row">{t`有值的次数`}</th>
                    {HORIZON_KEYS.map((key) => (
                      <td key={key}>{summary.horizons[key].n}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
              <TimeOfDay bins={bins} label={t`一天里什么时候触发（每格 ${BIN_MINUTES} 分钟）`} />
              <p className="kc-msr-caveat">
                {t`事后统计，不是预测。之后 N 分钟按根数往后数（午休不算时间），当天不够 N 根的不计入；还没收盘的那天「到收盘」空着；上涨占比的分母是有值的次数。`}
              </p>
            </div>
          )}

          {notice && (
            <p className="kc-msr-notice" role="status">
              {notice}
            </p>
          )}
          {!loading && rows.length === 0 ? (
            <p className="kc-msr-empty" role="status">
              {covered.bars === 0
                ? t`一根分钟 K 都没取到，原因见下面。`
                : t`这段时间里「${label}」一次也没触发（共 ${covered.bars} 根 1 分钟 K）。放宽条件（倍数、冷却）或拉长区间试试。`}
            </p>
          ) : (
            <DataTable
              columns={columns}
              sections={[{ key: 'all', rows: rows.slice(0, SHOWN_ROWS) as unknown as TableRow[] }]}
              exchangeZone="Asia/Shanghai"
              cn
              empty={t`正在取数`}
              onRow={show}
              rowLabel={(row) => t`在图上看 ${String(row.name)} ${clock(Number(row.time))} 这一次`}
              symbolOf={(row) => String(row.symbol)}
              actions={actions}
            />
          )}
          {rows.length > SHOWN_ROWS && (
            <p className="kc-msr-foot">{t`另有 ${rows.length - SHOWN_ROWS} 次没显示；导出 CSV 含全部`}</p>
          )}
          <Coverage
            failed={current?.failed}
            short={loading ? [] : shortOf}
            partial={loading ? new Map() : partialOf}
            days={params.days}
            skipped={skipped}
            limit={limit}
            names={names}
          />
        </>
      )}
    </div>
  )
}

const monthDay = (day: string) => day.slice(5)
const pct = (value: unknown) => (typeof value === 'number' ? Math.round(value * 1_000_000) / 10_000 : null)
const clock = (time: number) => new Date(time + 8 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ')

/** 汇总里的一个百分数：先按显示的两位小数取整再定正负，不写「−0.00%」、不给四舍五入成 0 的数上色。 */
function Pct({ value }: { value: number | null }) {
  if (value === null) return <td>—</td>
  const shown = Math.round(value * 10_000) / 10_000
  const tone = shown > 0 ? 'is-up' : shown < 0 ? 'is-down' : ''
  return <td className={tone}>{formatValue(shown, 'percent', { digits: 2, signed: shown !== 0 }).text}</td>
}

/** 一天里的触发分布：240 个交易分钟一格 BIN_MINUTES 分钟，柱高按最多的那格；午休在中间画一条缝。 */
function TimeOfDay({ bins, label }: { bins: readonly number[]; label: string }) {
  const max = Math.max(1, ...bins)
  const half = bins.length / 2
  return (
    <figure className="kc-msr-tod" aria-label={label}>
      <figcaption>{label}</figcaption>
      <div className="kc-msr-tod-bars">
        {bins.map((count, i) => (
          <span
            key={i}
            className={`kc-msr-tod-bar${i === half ? ' is-pm' : ''}`}
            style={{ height: `${count === 0 ? 0 : Math.max(8, (count / max) * 100)}%` }}
            title={String(count)}
          />
        ))}
      </div>
      <div className="kc-msr-tod-axis" aria-hidden="true">
        <span>09:30</span>
        <span>10:30</span>
        <span>11:30 / 13:00</span>
        <span>14:00</span>
        <span>15:00</span>
      </div>
    </figure>
  )
}

/** 取数的实情：没取到的票与原因、天数不够的票、跳过的品种；都没有就不画。 */
function Coverage({
  failed,
  short,
  partial,
  days,
  skipped,
  limit,
  names,
}: {
  failed: ReadonlyMap<string, string> | undefined
  short: readonly string[]
  /** 交易日 → 那天只有后半段数据、没回放的票。 */
  partial: ReadonlyMap<string, readonly string[]>
  days: number
  skipped: { other: number; over: number }
  limit: number
  names: ReadonlyMap<string, string>
}) {
  const { t } = useLingui()
  const lines: string[] = []
  for (const [ref, reason] of failed ?? []) lines.push(t`${names.get(ref) ?? ref}：${reason}`)
  if (short.length > 0)
    lines.push(
      t`${short.length} 只不满 ${days} 个交易日（${short
        .map((ref) => names.get(ref) ?? ref)
        .slice(0, 5)
        .join(
          '、',
        )}${short.length > 5 ? '…' : ''}）：数据源只给了这么多（公开数据源的 1 分钟线只有最近约 320 根，约一天半；本地通达信与模拟行情更长）`,
    )
  for (const [day, refs] of partial) {
    const who = refs.map((ref) => names.get(ref) ?? ref)
    lines.push(
      t`${day.slice(5)} 缺上午数据（数据源只给到这一天的后半段），只用来算后一天的昨收，没算进回放：${who.slice(0, 5).join('、')}${who.length > 5 ? '…' : ''}`,
    )
  }
  if (skipped.other > 0) lines.push(t`跳过 ${skipped.other} 个不是 A 股的品种`)
  if (skipped.over > 0)
    lines.push(t`近 ${days} 个交易日一次最多回放 ${limit} 只，另有 ${skipped.over} 只没回放（区间短一些能多回放）`)
  if (lines.length === 0) return null
  return (
    <ul className="kc-msr-coverage">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  )
}
