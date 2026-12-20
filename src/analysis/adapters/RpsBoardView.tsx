// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from 'react'
import { Button } from '../../ui/Button'
import { ReasonText } from '../../ui/ReasonText'
import type { DataSource } from '../../connections/sources/source-types'
import type { SymbolRowActions } from '../functions'
import type { TableColumn, TableData, TableRow } from '../table-rows'
import {
  rpsAllRows,
  rpsMoodRows,
  rpsSheet,
  rpsStockRows,
  sheetCsv,
  sheetTsv,
  type RpsMoodRow,
  type RpsParams,
  type RpsSheetColumn,
  type RpsStockRow,
} from '../rps-model'
import { SelectView } from '../views/SelectView'
import { DataTable } from './DataTable'
import { RpsHoverCard, type CardAnchor } from './RpsHoverCard'
import { RpsTrend } from './RpsTrend'

// RPS 强度的一格（#2674，复盘吧 Z62 / Z96）：个股视图是在池的票加池回溯（逐日小格、连续与近 N 日在池天数），停住一行出日 K 与分时卡；
// 情绪视图是逐日三线 / 双线 / 一线红家数与新入池、出池，加一条在池家数的趋势线。表格是目录同一份 DataTable（列、行菜单、联动都同表格组件）。
// 复制写当前视图筛完的全部行（不受显示行数影响），导出 CSV 是全量：个股是全部票、情绪是池回溯的全部天（不变量：显示方式只管怎么画）。

/** 显示几行：待定（测量票 #1969），同 history-tools.ts 原来的 ROWS.rps，按一屏放得下估；多的写「另有 N 只」，复制与导出含全部。 */
const SHOWN_ROWS = 100
/**
 * 悬停多久出卡：250ms。依据：待定（起始值，没实测，测量挂 #2674）——比题材卡的 HoverLayer（400ms）短，因为这张表就是为了扫着看；
 * 不超过派活定的 300ms 上限；Emil Kowalski 的 tooltip 原则（先等一下防误触，卡已经开着时移到别的行立刻换、不再等）。
 */
const HOVER_DELAY_MS = 250
/**
 * 名称列最宽多少像素：评审定「约 9–10 个汉字宽」（#2678）；数据字号下一个汉字约 13px，10 个 130 加圆标 24 与内距，取 160。超出省略号，悬停看全名。
 */
const NAME_MAX_PX = 160
/**
 * 格子比这窄时池回溯小格只画近 10 日（选的天数不变，近 N 日在池、复制、导出照旧按选的算）。依据：推导——名称 160、RPS 三列约 165、红线数约 50、
 * 30 日小格 180、连续在池约 60、加内距约 700，再留一点余量取 760；看板原尺寸的 RPS 格约 560 宽（2026-12-05 截图量），落在这一档。
 */
const WIDE_STRIP_PX = 760
const NARROW_STRIP_DAYS = 10

type Hover = { index: number; anchor: CardAnchor }

/** 行的 data-row 是「节:序号」（DataTable 一节 all），取回序号。 */
function rowIndex(element: Element | null): { index: number; element: HTMLElement } | null {
  const row = element?.closest?.('[data-row]') as HTMLElement | null
  const match = /^all:(\d+)$/.exec(row?.dataset.row ?? '')
  return row && match ? { index: Number(match[1]), element: row } : null
}

/** 写剪贴板；不在安全上下文里（没有 navigator.clipboard）或被拒回 false，如实说没复制上。 */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

export function RpsBoardView({
  data,
  params,
  source,
  onLink,
  actions,
  onShow,
  onPosition,
}: {
  data: TableData
  params: RpsParams
  /** 个股视图自己的两个筛选（显示、价格位置）写回参数：情绪视图不按它们筛，所以放在件里、只在个股视图出。 */
  onShow?: (value: string) => void
  onPosition?: (value: string) => void
  /** 这只票现在由哪个数据源供数（悬停卡取 K 线）。 */
  source: (symbol: string) => DataSource | null
  onLink: (symbol: string) => void
  actions?: SymbolRowActions
}) {
  const { t } = useLingui()
  // 复制、导出后的一句回执；记着是哪个视图的，换了视图就不再显示（不拿个股的回执挂在情绪表上）。
  const [notice, setNotice] = useState<{ view: RpsParams['view']; text: string } | null>(null)
  const [hover, setHover] = useState<Hover | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 正在等出卡的那一行（等的时候在同一行里挪指针不重新计时）。 */
  const pending = useRef<number | null>(null)
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])
  // 格子的宽：窄格里池回溯小格只画近 10 日，悬停卡放不放得到格子侧边也看它。
  const root = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    const element = root.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry?.contentRect.width ?? 0)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const all = useMemo(() => rpsAllRows(data.rows, params), [data.rows, params])
  const shown = useMemo(() => rpsStockRows(data.rows, params), [data.rows, params])
  const mood = useMemo(() => rpsMoodRows(data.rows, params), [data.rows, params])
  const counts = useMemo(
    () => ({
      pool: rpsStockRows(data.rows, { ...params, show: 'pool' }).length,
      enter: rpsStockRows(data.rows, { ...params, show: 'new' }).length,
      exit: rpsStockRows(data.rows, { ...params, show: 'out' }).length,
    }),
    [data.rows, params],
  )
  const stripDays = width !== null && width < WIDE_STRIP_PX ? Math.min(params.days, NARROW_STRIP_DAYS) : params.days
  const visible: RpsStockRow[] = shown
    .slice(0, SHOWN_ROWS)
    .map((row) => ({ ...row, stripShown: row.strip.slice(-stripDays) }))
  const endDate = data.rows.map((row) => row.endDate).find((date) => typeof date === 'string') ?? ''
  const days = params.days
  const listedMap = { yes: t`满一年`, no: t`不满一年`, unknown: t`不可判定` }
  const boardMap: Record<string, string> = { main: t`主板`, chinext: t`创业板`, star: t`科创板`, bse: t`北交所` }
  const stripText = (strip: string) =>
    Array.from(strip, (mark) => (mark === '1' ? '■' : mark === '0' ? '□' : '·')).join('')
  const stripMap = { '1': t`在池`, '0': t`不在池`, '-': t`缺数` }

  // 列序就是窄格收列的优先级（DataTable 的 columnPriorities：名称、第一个数列，再按声明顺序）：RPS 是这一格的主角，先于池回溯与连续在池（#2678 评审）。
  const stockColumns: TableColumn[] = [
    { key: 'name', label: t`名称`, item: 'symbol', maxWidth: NAME_MAX_PX },
    { key: 'rps50', label: t`RPS 50`, format: 'number', digits: 1, signed: false },
    { key: 'rps120', label: t`RPS 120`, format: 'number', digits: 1, signed: false },
    { key: 'rps250', label: t`RPS 250`, format: 'number', digits: 1, signed: false },
    { key: 'red', label: t`红线数`, format: 'number', digits: 0, signed: false },
    { key: 'stripShown', label: t`近 ${stripDays} 日池回溯`, item: 'dayStrip', map: stripMap },
    { key: 'streak', label: t`连续在池`, format: 'number', digits: 0, signed: false, unitKey: 'streakMark' },
    { key: 'daysIn', label: t`近 ${days} 日在池`, format: 'number', digits: 0, signed: false },
    { key: 'pricePosition', label: t`价格位置`, format: 'percent', digits: 1, signed: false },
    { key: 'last', label: t`最新`, format: 'number', digits: 2, signed: false },
    // 板块标（A 股件）：20cm、30cm、北交所、ST 各画一个标，主板不画；ST 按名称认。
    { key: 'code', label: t`板块`, item: 'board', nameKey: 'name' },
    { key: 'listed', label: t`上市满 365 日`, item: 'badge', map: listedMap, tones: { unknown: 'warn' } },
  ]
  const moodColumns: TableColumn[] = [
    { key: 'date', label: t`日期`, format: 'text' },
    { key: 'red3', label: t`三线红`, format: 'number', digits: 0, signed: false },
    { key: 'red2', label: t`双线红+`, format: 'number', digits: 0, signed: false },
    { key: 'red1', label: t`一线红+`, format: 'number', digits: 0, signed: false },
    { key: 'enter', label: t`新入池`, format: 'number', digits: 0, signed: false },
    { key: 'exit', label: t`出池`, format: 'number', digits: 0, signed: false },
    { key: 'known', label: t`有数的票`, format: 'number', digits: 0, signed: false },
    { key: 'missing', label: t`缺什么`, format: 'text', pin: true },
  ]
  const pools = mood.map((row) => row.pool).filter((value): value is number => value !== null)
  const poolRange =
    pools.length > 0 ? { max: Math.max(...pools), min: Math.min(...pools), last: mood[0]?.pool ?? '—' } : null
  const moodRows = mood.map((row) => ({ ...row, missing: row.known === null ? t`这一天没有存档` : '' }))

  // 复制与导出的列：写原值（RPS、价格位置写数，池回溯写那串字），表头写清单位。
  const pct = (value: unknown) => (typeof value === 'number' ? Math.round(value * 10_000) / 100 : null)
  const stockSheet: RpsSheetColumn<RpsStockRow>[] = [
    { label: t`代码`, value: (row) => row.symbol },
    { label: t`名称`, value: (row) => row.name },
    { label: t`板块`, value: (row) => boardMap[String(row.board)] ?? row.board },
    { label: t`RPS 50`, value: (row) => row.rps50 },
    { label: t`RPS 120`, value: (row) => row.rps120 },
    { label: t`RPS 250`, value: (row) => row.rps250 },
    { label: t`红线数`, value: (row) => row.red },
    { label: t`连续在池（天）`, value: (row) => `${row.streak}${row.streakMark}` },
    { label: t`近 ${days} 日在池（天）`, value: (row) => row.daysIn },
    // 池回溯写成 ■ □ ·，不写 1 0 -：一串 0 和 1 被表格软件当成数，前面的 0 会丢。
    { label: t`近 ${days} 日池回溯（■ 在池 □ 不在 · 缺数）`, value: (row) => stripText(row.strip) },
    { label: t`价格位置（%）`, value: (row) => pct(row.pricePosition) },
    { label: t`最新`, value: (row) => row.last },
    { label: t`上市满 365 日`, value: (row) => listedMap[row.listed] },
    { label: t`ST`, value: (row) => row.st === true },
  ]
  const exportSheet: RpsSheetColumn<RpsStockRow>[] = [
    ...stockSheet,
    { label: t`在池`, value: (row) => row.inPool },
    { label: t`前一个交易日在池`, value: (row) => row.wasIn },
    {
      label: t`逐日红线数（31 天，从早到晚，- 是缺数）`,
      value: (row) => Array.from(typeof row.redHistory === 'string' ? row.redHistory : '').join(' '),
    },
    { label: t`存档里头一天`, value: (row) => row.firstDate },
    { label: t`日期`, value: (row) => row.endDate },
  ]
  const moodSheet: RpsSheetColumn<RpsMoodRow>[] = [
    { label: t`日期`, value: (row) => row.date },
    { label: t`三线红`, value: (row) => row.red3 },
    { label: t`双线红及以上`, value: (row) => row.red2 },
    { label: t`一线红及以上`, value: (row) => row.red1 },
    { label: t`新入池`, value: (row) => row.enter },
    { label: t`出池`, value: (row) => row.exit },
    { label: t`有数的票`, value: (row) => row.known },
  ]

  const copy = async () => {
    const text = params.view === 'mood' ? sheetTsv(rpsSheet(moodSheet, mood)) : sheetTsv(rpsSheet(stockSheet, shown))
    const lines = params.view === 'mood' ? mood.length : shown.length
    const view = params.view
    setNotice({ view, text: (await writeClipboard(text)) ? t`已复制 ${lines} 行` : t`没复制上：浏览器不让写剪贴板` })
  }
  const save = () => {
    const sheet =
      params.view === 'mood'
        ? rpsSheet(moodSheet, rpsMoodRows(data.rows, { ...params, days: Number.MAX_SAFE_INTEGER }))
        : rpsSheet(exportSheet, all)
    download(sheetCsv(sheet), `RPS-${params.view === 'mood' ? 'mood' : 'stocks'}-${String(endDate)}.csv`)
    setNotice({ view: params.view, text: t`已导出 ${sheet.lines.length} 行` })
  }

  // 悬停卡：指针停在一行 250ms（卡已开着时立刻换），或键盘光标（表格的 aria-activedescendant）移到一行。
  const open = (hit: { index: number; element: HTMLElement }, x: number | null, now: boolean) => {
    const box = hit.element.getBoundingClientRect()
    const next = {
      index: hit.index,
      anchor: {
        left: x === null ? box.left + 24 : x + 12,
        top: box.top,
        bottom: box.bottom,
        ...(root.current ? { tile: root.current.getBoundingClientRect() } : {}),
      },
    }
    clear()
    if (now) setHover(next)
    else timer.current = setTimeout(() => setHover(next), HOVER_DELAY_MS)
  }
  const hide = () => {
    clear()
    setHover(null)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') return
    const hit = rowIndex(event.target as Element)
    if (!hit) return hide()
    if (hover?.index === hit.index || (timer.current !== null && hover === null && pending.current === hit.index))
      return
    pending.current = hit.index
    open(hit, event.clientX, hover !== null)
  }
  const fromKeyboard = (target: EventTarget) => {
    const id = (target as Element).getAttribute?.('aria-activedescendant')
    const hit = rowIndex(id ? document.getElementById(id) : null)
    if (hit && hit.index !== hover?.index) open(hit, null, hover !== null)
  }
  const hovered = hover ? visible[hover.index] : undefined

  if (data.rows.length === 0 && data.reason)
    return (
      <p className="kc-an-table-reason is-unavailable">
        <ReasonText reason={data.reason} />
      </p>
    )
  return (
    <div className="kc-an-rps" ref={root}>
      {params.view === 'stocks' && (onShow || onPosition) && (
        // 只管个股视图的两个筛选：放在件里，情绪视图里不出（情绪表不按它们筛，#2678 评审）。
        <div className="kc-an-rps-filters">
          {onShow && (
            <SelectView
              label={t`显示`}
              value={params.show}
              options={[
                ['pool', t`在池`],
                ['new', t`今日新入池`],
                ['out', t`今日出池`],
              ]}
              onValue={onShow}
            />
          )}
          {onPosition && (
            <SelectView
              label={t`价格位置`}
              value={String(params.position)}
              options={[
                ['0', t`不筛`],
                ['85', t`≥ 85%`],
              ]}
              onValue={onPosition}
            />
          )}
        </div>
      )}
      <div className="kc-an-rps-bar">
        <span className="kc-an-rps-sum">
          {params.view === 'mood' ? (
            t`近 ${mood.length} 个交易日的 RPS 情绪 · 「+」是及以上`
          ) : (
            <>
              {t`在池`} <b>{counts.pool}</b> · {t`今日新入`} <b>{counts.enter}</b> · {t`今日出池`} <b>{counts.exit}</b>
            </>
          )}
        </span>
        <span className="kc-an-rps-notice" role="status">
          {notice?.view === params.view ? notice.text : ''}
        </span>
        <Button size="sm" onClick={() => void copy()} disabled={params.view === 'mood' ? !mood.length : !shown.length}>
          {t`复制`}
        </Button>
        <Button size="sm" onClick={save} disabled={!data.rows.length}>
          {t`导出 CSV`}
        </Button>
      </div>
      {params.view === 'mood' ? (
        <>
          <div className="kc-an-rps-trend-box">
            <RpsTrend
              values={[...mood].reverse().map((row) => row.pool)}
              label={t`近 ${mood.length} 个交易日的在池家数，缺数的日子断开`}
            />
            {poolRange && (
              <span className="kc-an-rps-trend-caption">
                {t`在池家数（${params.need} 条线红及以上）：最高 ${poolRange.max} · 最低 ${poolRange.min} · 最近一天 ${poolRange.last}`}
              </span>
            )}
          </div>
          <DataTable
            columns={moodColumns}
            stretch={false}
            sections={[{ key: 'all', rows: moodRows as unknown as TableRow[] }]}
            stale={data.stale}
            exchangeZone={data.exchangeZone}
            cn={data.cn}
            empty={t`池回溯不够两天，排不出逐日的表`}
          />
        </>
      ) : (
        <div
          className="kc-an-rps-rows"
          onPointerMove={onPointerMove}
          onPointerLeave={hide}
          onFocus={(event: FocusEvent<HTMLDivElement>) => fromKeyboard(event.target)}
          onKeyUp={(event: KeyboardEvent<HTMLDivElement>) => {
            if (event.key === 'Escape') hide()
            else fromKeyboard(event.target)
          }}
          onBlur={hide}
        >
          <DataTable
            columns={stockColumns}
            sections={[{ key: 'all', rows: visible }]}
            reason={data.reason}
            stale={data.stale}
            exchangeZone={data.exchangeZone}
            cn={data.cn}
            empty={t`没有满足条件的票（换档位、范围或上市满一年的筛选试试；日线存档不够天数时那几条线是空的，不会入池）`}
            onRow={(row) => onLink(String(row.symbol))}
            rowLabel={(row) => t`联动到 ${String(row.name)}`}
            symbolOf={(row) => (typeof row.symbol === 'string' ? row.symbol : undefined)}
            actions={actions}
          />
          {shown.length > visible.length && (
            <p className="kc-an-rps-more">{t`另有 ${shown.length - visible.length} 只没显示；复制与导出含全部`}</p>
          )}
          {hovered && hover && (
            <RpsHoverCard
              source={source(String(hovered.symbol))}
              symbol={String(hovered.symbol)}
              name={String(hovered.name)}
              date={typeof hovered.endDate === 'string' ? hovered.endDate : null}
              anchor={hover.anchor}
            />
          )}
        </div>
      )}
    </div>
  )
}
