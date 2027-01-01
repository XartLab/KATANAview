// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { BoardMark } from '@katana-ui/react/cn'
import { DataGrid, DataGridHostProvider, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Problem } from '../../i18n/problem'
import { Loading } from '../../ui/Loading'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { useGridCountTexts } from '../../ui/grid-texts'
import {
  BULL_TAGS,
  coverageOf,
  filterBull,
  monthsOf,
  pathWindow,
  peersOf,
  themeCounts,
  unfitWindows,
  yearsOf,
  type BullParams,
  type BullPeer,
  type BullRow,
  type BullTag,
  type PathPoint,
} from '../bull-history-model'
import { BullPathChart } from './BullPathChart'
import { cnLabelsFor } from './cn-labels'
import { useTableDensity } from './density'
import '../../styles/bull-history.css'
import { scrollFocus } from '../../ui/scroll-focus'

// 「历史牛股」件的画法（复盘吧 Z63「历史牛股」、Z102「历史牛股图鉴」，#2990）：
// 上面一行是窗口（10 / 20 / 60 日）、见顶年份、月份、题材、板块标签（点了筛掉）；下一行写回看范围（日线存档的起止与天数）与筛出几只。
// 左边排行（KatanaUI 的 DataGrid）：名次、名称代码与标签、涨幅、启动 / 见顶日、天数、涨停数、最高连板、题材、见顶后 5 日回撤；
// 右边（窄格在下面）是选中那只的走势小图（启动点、见顶点、涨停日打点）、几条读数和同期对照（区间重叠 ≥ 50% 的前 10）。
// 没选时右边写题材分布（点了按题材筛）。点一行：选中并联动品种；点同期对照的一只换选中；点题材筛题材。
// 涨跌色只用 --pnl-up / --pnl-down（跟用户设置的红涨绿跌或绿涨红跌走），数字等宽右对齐。复盘吧没有公开源码，只照它的思路做。

export type BullHistoryViewProps = {
  rows: readonly BullRow[]
  pending: boolean
  reason: string | Problem | null
  /** 表来源写的不全（存档还在回补、中间缺日）。 */
  incomplete: string | null
  params: BullParams
  onParams: (patch: Partial<Record<keyof BullParams, string>>) => void
  path: { points: readonly PathPoint[]; pending: boolean; reason: string | Problem | null }
  onLink: (symbol: string) => void
}

const pct = (ratio: number, digits = 2) =>
  `${ratio > 0 ? '+' : ratio < 0 ? '−' : ''}${Math.abs(ratio * 100).toFixed(digits)}%`
const price = (value: number | null) => (value === null ? '—' : value.toFixed(2))
/** 板块 → KatanaUI 板块标记的写法（创业板 gem、北交所 bj）。 */
const MARK = { main: 'main', chinext: 'gem', star: 'star', bse: 'bj' } as const

/** 下拉里「全部」的值：Radix 的选项值不能是空串，存进 params 时换回空串。 */
const ALL = '*'

const code = (symbol: string) => symbol.split('.')[0] ?? symbol

type GridRow = {
  row: BullRow
  /** 按界面语言算好的字（列定义是模块级常量，拿不到 t）。 */
  streakText: string
  themeText: string
  afterText: string
  afterTitle: string
  boardLabels: ReturnType<typeof cnLabelsFor>['board']
}

const COLUMNS: readonly GridColumn<GridRow>[] = [
  { id: 'rank', type: 'number', value: (item) => item.row.rank, priority: 3 },
  {
    id: 'name',
    type: 'custom',
    rowHeader: true,
    text: (item) => `${item.row.name} ${code(item.row.symbol)}`,
    sort: (item) => item.row.symbol,
    cell: (item) => (
      <span className="kc-bull-stock">
        <span className="kc-bull-stock-name" title={item.row.name}>
          {item.row.name}
        </span>
        <span className="kc-bull-stock-code">{code(item.row.symbol)}</span>
      </span>
    ),
    priority: 1,
  },
  {
    id: 'tags',
    type: 'custom',
    text: (item) =>
      [item.row.board ? item.boardLabels.kind[MARK[item.row.board]] : '', item.row.st ? 'ST' : '']
        .filter(Boolean)
        .join(' '),
    sort: (item) => `${item.row.board ?? ''}${item.row.st ? 'st' : ''}`,
    cell: (item) => (
      <span className="kc-bull-marks">
        {item.row.board && item.row.board !== 'main' && (
          <BoardMark kind={MARK[item.row.board]} labels={item.boardLabels} />
        )}
        {item.row.st && <BoardMark kind="st" labels={item.boardLabels} />}
      </span>
    ),
    priority: 6,
  },
  { id: 'gain', type: 'change', value: (item) => item.row.gain * 100, priority: 2 },
  { id: 'start', type: 'text', value: (item) => item.row.startDate, priority: 7 },
  { id: 'top', type: 'text', value: (item) => item.row.topDate, priority: 5 },
  { id: 'days', type: 'number', value: (item) => item.row.days, priority: 6 },
  { id: 'limitUps', type: 'number', value: (item) => item.row.limitUps, priority: 8 },
  {
    id: 'streak',
    type: 'custom',
    text: (item) => item.streakText,
    sort: (item) => item.row.maxStreak,
    cell: (item) => (
      <span className={`kc-bull-num${item.row.maxStreak === 0 ? ' is-muted' : ''}`}>{item.streakText}</span>
    ),
    priority: 9,
  },
  {
    id: 'theme',
    type: 'custom',
    text: (item) => item.themeText,
    sort: (item) => item.row.theme ?? '\uffff',
    cell: (item) => (
      <span className={`kc-bull-theme${item.row.theme ? '' : ' is-muted'}`} title={item.themeText}>
        {item.themeText}
      </span>
    ),
    priority: 4,
  },
  {
    id: 'drawdown',
    type: 'custom',
    text: (item) => (item.row.drawdown === null ? item.afterText : pct(item.row.drawdown)),
    sort: (item) => item.row.drawdown ?? undefined,
    cell: (item) =>
      item.row.drawdown === null ? (
        <span className="kc-bull-num is-muted" title={item.afterTitle}>
          {item.afterText}
        </span>
      ) : (
        <span className={`kc-bull-num${item.row.drawdown < 0 ? ' is-down' : ''}`}>{pct(item.row.drawdown)}</span>
      ),
    priority: 10,
  },
]

const layoutOf = (labels: Readonly<Record<string, string>>): GridColumnLayout[] =>
  (
    [
      ['rank', 42, 'end'],
      ['name', 128],
      ['tags', 46],
      ['gain', 84],
      ['start', 82],
      ['top', 82],
      ['days', 36],
      ['limitUps', 40],
      ['streak', 44, 'end'],
      ['theme', 96],
      ['drawdown', 70, 'end'],
    ] as const
  ).map(([id, width, align]) => ({ id, label: labels[id] ?? id, width, visible: true, ...(align ? { align } : {}) }))

/** 表格那一块的高：量出来的（ResizeObserver），没量到时（服务端渲染）按 320。用回调 ref：表那一块在取数期间不在，出来时再挂上观察。 */
function useHeight() {
  const [height, setHeight] = useState<number | null>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const ref = useCallback((element: HTMLDivElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!element || typeof ResizeObserver === 'undefined') return
    observer.current = new ResizeObserver(([entry]) => setHeight(Math.round(entry?.contentRect.height ?? 0)))
    observer.current.observe(element)
  }, [])
  useEffect(() => () => observer.current?.disconnect(), [])
  return { ref, height }
}

export function BullHistoryView(props: BullHistoryViewProps) {
  const { t, i18n } = useLingui()
  const density = useTableDensity()
  const gridHost = { texts: useGridCountTexts() }
  const labels = cnLabelsFor(i18n.locale)
  const { params, rows } = props
  const table = useHeight()

  const tagText: Readonly<Record<BullTag, string>> = {
    main: t`主板`,
    chinext: t`创业板`,
    star: t`科创板`,
    bse: t`北交所`,
    st: 'ST',
  }
  const noteText = (row: BullRow) =>
    row.theme ?? (row.themeNote === 'noReason' ? t`区间内无涨停原因` : t`无涨停原因存档`)
  const afterText = () => t`不足 5 日`

  const shown = useMemo(() => filterBull(rows, params), [rows, params])
  const years = useMemo(() => yearsOf(rows), [rows])
  const months = useMemo(() => monthsOf(rows, params.year), [rows, params.year])
  const themes = useMemo(() => themeCounts(filterBull(rows, { ...params, theme: '' })), [rows, params])
  const cover = coverageOf(rows)
  // 要的 N 存档不够时服务给了小一档（#2993）：行里的 window 是实际的；够不着的档在分段里灰着，悬停写原因。
  const actual = rows[0]?.window ?? null
  const fellBack = actual !== null && actual !== Number(params.days)
  const unfit = cover ? unfitWindows(cover.days) : []
  const unfitReasons: Record<string, string> = Object.fromEntries(
    unfit.map((n) => [String(n), t`存档覆盖 ${cover!.days} 天，不足 ${n} 日`]),
  )
  const selected = rows.find((row) => row.symbol === params.pick) ?? null
  const peers = useMemo(
    () => (selected ? peersOf(rows, selected, params.exclude) : []),
    [rows, selected, params.exclude],
  )

  const pick = (symbol: string) => {
    props.onParams({ pick: symbol })
    props.onLink(symbol)
  }
  const toggleTag = (tag: BullTag) => {
    const next = params.exclude.includes(tag) ? params.exclude.filter((item) => item !== tag) : [...params.exclude, tag]
    props.onParams({ exclude: next.join(',') })
  }

  const bar = (
    <div className="kc-bull-bar">
      <Segmented
        size="sm"
        label={t`窗口`}
        value={params.days}
        options={[
          ['10', t`10 日`],
          ['20', t`20 日`],
          ['60', t`60 日`],
        ]}
        onValue={(days) => props.onParams({ days, pick: '' })}
        disabled={unfitReasons}
      />
      <Select
        label={t`见顶年份`}
        value={params.year || ALL}
        width={104}
        options={[[ALL, t`全部年份`], ...years.map((year) => [year, t`${year} 年`] as const)]}
        onValue={(year) => props.onParams({ year: year === ALL ? '' : year, month: '' })}
      />
      <Select
        label={t`见顶月份`}
        value={params.month || ALL}
        width={96}
        options={[[ALL, t`全部月份`], ...months.map((month) => [String(month), t`${month} 月`] as const)]}
        onValue={(month) => props.onParams({ month: month === ALL ? '' : month })}
      />
      <Select
        label={t`题材`}
        value={params.theme || ALL}
        width={140}
        options={[
          [ALL, t`全部题材`],
          ...themes.slice(0, 40).map(({ theme, count }) => [theme, `${theme} · ${count}`] as const),
          ...(params.theme && !themes.some((item) => item.theme === params.theme)
            ? [[params.theme, params.theme] as const]
            : []),
        ]}
        onValue={(theme) => props.onParams({ theme: theme === ALL ? '' : theme })}
      />
      <span className="kc-bull-tags" role="group" aria-label={t`板块标签：点了筛掉`}>
        {BULL_TAGS.map((tag) => {
          const off = params.exclude.includes(tag)
          return (
            <Button
              variant="ghost"
              size="sm"
              key={tag}
              className={`kc-bull-tag${off ? ' is-off' : ''}`}
              aria-pressed={!off}
              title={off ? t`已筛掉${tagText[tag]}，点了放回` : t`点了筛掉${tagText[tag]}`}
              onClick={() => toggleTag(tag)}
            >
              {tagText[tag]}
            </Button>
          )
        })}
      </span>
    </div>
  )

  const frame = (body: ReactNode) => (
    <div className="kc-bull" data-testid="bull-history">
      {bar}
      {body}
    </div>
  )

  if (rows.length === 0 && props.reason)
    return frame(
      <div className="kc-bull-empty is-reason" data-testid="bull-reason">
        <ReasonText reason={props.reason} />
        <p>{t`回看范围就是本机日线存档覆盖的交易日；存档回补够了这里自动出表，不拿别的日子顶。`}</p>
      </div>,
    )
  if (rows.length === 0 && props.pending)
    return frame(
      <div className="kc-bull-empty">
        <Loading pending label={t`正在算历史牛股`}>
          {null}
        </Loading>
      </div>,
    )

  const gridRows: GridRow[] = shown.map((row) => ({
    row,
    streakText: row.maxStreak > 0 ? t`${row.maxStreak} 板` : '—',
    themeText: noteText(row),
    afterText: afterText(),
    afterTitle: t`见顶后只有 ${row.afterDays} 个交易日`,
    boardLabels: labels.board,
  }))
  const tableHeight = Math.max(140, (table.height ?? 320) - 2)

  return frame(
    <>
      <p className="kc-bull-scope" data-testid="bull-scope">
        {cover ? (
          <span>{t`回看范围 ${cover.from} 至 ${cover.to}（日线存档 ${cover.days} 个交易日），前复权收盘`}</span>
        ) : null}
        <span className="kc-bull-count">
          {shown.length === rows.length ? t`${rows.length} 只` : t`筛出 ${shown.length} / ${rows.length} 只`}
        </span>
        {props.incomplete && (
          <span className="kc-bull-warn" title={props.incomplete}>
            {t`存档不全`}
          </span>
        )}
      </p>
      {fellBack && cover && (
        <p className="kc-bull-fallback" data-testid="bull-fallback" role="status">
          <span>{t`存档只覆盖 ${cover.days} 个交易日，不足 ${params.days} 日；下面是能算的最长窗口 ${actual} 日`}</span>
          <Button
            variant="link"
            className="kc-bull-link"
            onClick={() => props.onParams({ days: String(actual), pick: '' })}
          >
            {t`改选 ${actual} 日`}
          </Button>
        </p>
      )}
      <div className={`kc-bull-body${selected ? ' has-pick' : ''}`}>
        <div className="kc-bull-table" ref={table.ref}>
          {shown.length === 0 ? (
            <p className="kc-bull-empty">{t`这几个筛选下没有票：换个年份、月份、题材，或放回筛掉的板块标签`}</p>
          ) : (
            <DataGridHostProvider value={gridHost}>
              <DataGrid<GridRow>
                columns={COLUMNS}
                layout={layoutOf({
                  rank: '#',
                  name: t`名称`,
                  tags: t`板块`,
                  gain: t`涨幅`,
                  start: t`启动`,
                  top: t`见顶`,
                  days: t({ message: '天', context: '历史牛股的列头：区间交易日数' }),
                  limitUps: t`涨停`,
                  streak: t`连板`,
                  theme: t`题材`,
                  drawdown: t`顶后5日`,
                })}
                rows={gridRows}
                rowId={(item) => item.row.symbol}
                label={t`${params.days} 日最大涨幅排行`}
                presorted
                fit
                stretch
                density={density}
                interactive
                maxHeight={tableHeight}
                onOpen={(item) => pick(item.row.symbol)}
                rowState={{ isOpened: (item) => item.row.symbol === selected?.symbol }}
                rowProps={(item) => ({ 'data-symbol': item.row.symbol })}
              />
            </DataGridHostProvider>
          )}
        </div>
        <aside className="kc-bull-detail" data-testid="bull-detail" ref={scrollFocus}>
          {selected ? (
            <Detail
              row={selected}
              path={props.path}
              peers={peers}
              onPick={pick}
              onTheme={(theme) => props.onParams({ theme })}
              onBack={() => props.onParams({ pick: '' })}
              themeText={noteText(selected)}
            />
          ) : (
            <Overview themes={themes} onTheme={(theme) => props.onParams({ theme })} active={params.theme} />
          )}
        </aside>
      </div>
    </>,
  )
}

/** 没选时：这一页筛出来的题材分布（前 8 个），点了按题材筛。 */
function Overview({
  themes,
  onTheme,
  active,
}: {
  themes: readonly { theme: string; count: number }[]
  onTheme: (theme: string) => void
  active: string
}) {
  const { t } = useLingui()
  const top = themes.slice(0, 8)
  const max = top[0]?.count ?? 1
  return (
    <div className="kc-bull-overview">
      <p className="kc-bull-hint">{t`点一行看走势、涨停路径与同期对照`}</p>
      <h4>{t`题材分布`}</h4>
      {top.length === 0 ? (
        <p className="kc-bull-muted">{t`这些票的区间里都没有涨停原因存档`}</p>
      ) : (
        <ul className="kc-bull-themes">
          {top.map(({ theme, count }) => (
            <li key={theme}>
              <Button
                variant="ghost"
                className={`kc-bull-theme-bar${theme === active ? ' is-active' : ''}`}
                onClick={() => onTheme(theme === active ? '' : theme)}
              >
                <span className="kc-bull-theme-name">{theme}</span>
                <span className="kc-bull-theme-meter" aria-hidden="true">
                  <i style={{ width: `${(count / max) * 100}%` }} />
                </span>
                <span className="kc-bull-num">{count}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Detail({
  row,
  path,
  peers,
  onPick,
  onTheme,
  onBack,
  themeText,
}: {
  onBack: () => void
  row: BullRow
  path: BullHistoryViewProps['path']
  peers: readonly BullPeer[]
  onPick: (symbol: string) => void
  onTheme: (theme: string) => void
  themeText: string
}) {
  const { t } = useLingui()
  const view = pathWindow(path.points, row)
  const gain = pct(row.gain)
  const name = row.name
  return (
    <div className="kc-bull-pick" data-symbol={row.symbol}>
      <header className="kc-bull-pick-head">
        <Button variant="icon" size="icon" className="kc-bull-back" onClick={onBack} aria-label={t`返回排行`}>
          ←
        </Button>
        <span className="kc-bull-pick-name">{name}</span>
        <span className="kc-bull-stock-code">{code(row.symbol)}</span>
        <span className="kc-bull-pick-gain">{gain}</span>
      </header>
      <p className="kc-bull-pick-span">
        <span>{t`启动 ${row.startDate} · ${price(row.startClose)}`}</span>
        <span>{t`见顶 ${row.topDate} · ${price(row.topClose)}`}</span>
        <span>{t`${row.days} 个交易日`}</span>
      </p>
      <div className="kc-bull-chart-box">
        {view ? (
          <BullPathChart
            points={view.points}
            start={view.start}
            top={view.top}
            startText={t({ message: '启', context: '历史牛股小图：启动点' })}
            topText={t({ message: '顶', context: '历史牛股小图：见顶点' })}
            label={t`${name} 从 ${row.startDate} 到 ${row.topDate} 涨 ${gain}，前复权收盘，涨停日打点`}
          />
        ) : path.reason ? (
          <p className="kc-bull-muted">
            <ReasonText reason={path.reason} />
          </p>
        ) : (
          <Loading pending={path.pending} label={t`正在取走势`}>
            {null}
          </Loading>
        )}
      </div>
      <dl className="kc-bull-facts">
        <div>
          <dt>{t`涨停`}</dt>
          <dd className="kc-bull-num">{t`${row.limitUps} 次`}</dd>
        </div>
        <div>
          <dt>{t`最高连板`}</dt>
          <dd className="kc-bull-num">{row.maxStreak > 0 ? t`${row.maxStreak} 板` : '—'}</dd>
        </div>
        <div>
          <dt>{t`见顶后 5 日`}</dt>
          <dd
            className={`kc-bull-num${row.drawdown === null ? ' is-muted' : row.drawdown < 0 ? ' is-down' : ''}`}
            title={
              row.drawdown === null
                ? t`见顶后只有 ${row.afterDays} 个交易日`
                : t`见顶后 5 个交易日里最低收盘相对见顶收盘`
            }
          >
            {row.drawdown === null ? t`不足 5 日` : pct(row.drawdown)}
          </dd>
        </div>
        <div className="kc-bull-fact-theme">
          <dt>{row.themeDays > 0 ? t`题材 · ${row.themeDays} 天有存档` : t`题材`}</dt>
          <dd>
            {row.theme ? (
              <Button variant="link" className="kc-bull-link" onClick={() => onTheme(row.theme!)}>
                {row.theme}
              </Button>
            ) : (
              <span className="kc-bull-muted">{themeText}</span>
            )}
          </dd>
        </div>
      </dl>
      <section className="kc-bull-peers" data-testid="bull-peers">
        <h4>{t`同期对照 · 区间重叠 ≥ 50%`}</h4>
        {peers.length === 0 ? (
          <p className="kc-bull-muted">{t`同一个窗口里没有区间跟它重叠一半以上的票`}</p>
        ) : (
          <ol>
            {peers.map((peer) => (
              <li key={peer.symbol}>
                <Button
                  variant="ghost"
                  className="kc-bull-peer"
                  data-symbol={peer.symbol}
                  onClick={() => onPick(peer.symbol)}
                >
                  <span className="kc-bull-peer-name">{peer.name}</span>
                  <span className="kc-bull-num is-up">{pct(peer.gain, 1)}</span>
                  <span className="kc-bull-num kc-bull-peer-span">
                    {peer.startDate.slice(5)}→{peer.topDate.slice(5)}
                  </span>
                  <span className="kc-bull-num kc-bull-peer-overlap" title={t`重叠占选中区间的比例`}>
                    {Math.round(peer.overlap * 100)}%
                  </span>
                </Button>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}
