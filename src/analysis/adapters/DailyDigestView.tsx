// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, DataGridHostProvider, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button } from '../../ui/Button'
import { ReasonText } from '../../ui/ReasonText'
import { useGridCountTexts } from '../../ui/grid-texts'
import { blkText, columnDomain, digestRows, themeMembers, type DigestRow } from '../digest-model'
import { formatValue } from '../format'
import { rpsSheet, sheetCsv, sheetTsv, type RpsSheetColumn } from '../rps-model'
import type { TableData } from '../table-rows'
import { TABLE_ROW_PX, useTableDensity } from './density'
import { download, writeClipboard } from './sheet-io'

// 每日数据汇总的一格（#2681，复盘吧 Z104「每日股票数据汇总」）：一个交易日一行，最新的在上；列头点了排序；数等宽右对齐，涨跌按 A 股涨红跌绿；
// 涨停、温度两列有同列强弱的淡底（KatanaUI DataGrid 的 heat，底色在 analysis.css 压淡到一半，不花）；带正负的列已经按涨跌着字色，不再铺底（2026-12-05 截图：赚钱效应整列都是负数时整列铺满跌色，太花）。
// 每行前三个题材是标签：点了在表下展开那天这个题材的涨停个股（点个股联动），可复制代码、导出通达信自定义板块 .blk。
// 列按组排（日期、指数、宽度、涨停生态、量能、温度、题材），组之间一条淡分隔线；窄格按 PRIORITY 收列（表头出「+N 列」），题材只画 1 个标签加「+N」。
// 复制、导出是全部行与全部列（不变量：显示方式只管怎么画）。

type Pick = { date: string; theme: string }

/**
 * 显示次序：日期 | 指数 | 宽度 | 涨停生态 | 量能 | 温度 | 热门题材（主会话评审 #2685：同类挨着，题材放最后）。GROUP_START 是每组的第一列，左边画一条淡分隔线。
 */
const ORDER = [
  'date',
  'shChange',
  'szChange',
  'cybChange',
  'breadth',
  'highLow',
  'limitUp',
  'limitDown',
  'maxStreak',
  'brokenRate',
  'prevLimitUpChange',
  'amount',
  'amountChange',
  'emotionScore',
  'themes',
] as const
/**
 * 窄格收列的优先级（1 最先留）：日期、涨停、跌停、涨 / 平 / 跌、温度是一眼看情绪的五项，窄格（约 520px）里留下；题材窄格里只画 1 个标签加「+N」，排第六；
 * 其余按「复盘时多常看」排。依据：主会话评审 #2685 定的窄格保留项；第六项以后是我们定的次序。
 */
const PRIORITY: Readonly<Record<(typeof ORDER)[number], number>> = {
  date: 1,
  limitUp: 2,
  limitDown: 3,
  breadth: 4,
  emotionScore: 5,
  themes: 6,
  brokenRate: 7,
  prevLimitUpChange: 8,
  amount: 9,
  maxStreak: 10,
  shChange: 11,
  amountChange: 12,
  highLow: 13,
  szChange: 14,
  cybChange: 15,
}
/** 格子比这窄时题材只画 1 个标签加「+N」。依据：推导——保留的五列约 340px，加三个标签约 200px 就超过 520px 的窄格，留余量取 640。 */
const NARROW_PX = 640

/** 列宽（像素）：按数据字号下最长的读数量（如「1.23万亿」约 56px、「+12.34%」约 52px）加 14px 内距取整；DataGrid 放得下时按比例摊开。依据：推导，2026-12-05 截图核对。 */
const WIDTH = {
  date: 70,
  count: 50,
  percent: 66,
  amount: 76,
  score: 50,
  themes: 196,
  themesNarrow: 104,
  pair: 96,
  breadth: 120,
} as const

/** 「12-04」加周几：日期是北京时间的交易日，按 UTC 取周几不会跨天。 */
function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

export function DailyDigestView({
  data,
  through,
  members,
  membersDate,
  pick: chosen,
  onPick,
  onLink,
}: {
  data: TableData
  /** 复盘往日选的交易日（PIT：只画那天及以前的行）；不选是 null。 */
  through: string | null
  /** 选中那天的涨停原因表（cn.limitUpReasons）；没选题材时是别的日子的表，不用。 */
  members: TableData | null
  /** members 那张表是哪一天的（取数的 asOf）；跟选中的日子对不上时当还在取。 */
  membersDate: string | null
  pick: Pick | null
  onPick: (next: Pick | null) => void
  onLink: (symbol: string) => void
}) {
  const { t } = useLingui()
  const density = useTableDensity()
  const texts = useGridCountTexts()
  const [notice, setNotice] = useState('')
  const [sort, setSort] = useState<{ id: string; desc: boolean } | null>({ id: 'date', desc: true })
  const rows = useMemo(() => digestRows(data.rows, through), [data.rows, through])
  // 选中的题材只在那天还在表里时算数：把交易日切到更早，选过的那天已在终点之后（不在行里），抽屉不能再画那天的个股（PIT，#2685 评审）。
  const pick = chosen && rows.some((row) => row.date === chosen.date) ? chosen : null
  const root = useRef<HTMLDivElement>(null)
  // 空态时没有这个根节点：有行之后再量（依赖它）。
  const hasRows = rows.length > 0
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    const element = root.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry?.contentRect.width ?? 0)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [hasRows])
  const narrow = width !== null && width < NARROW_PX
  // 星期几的单字带上下文：「日」「一」单独一个字在别处另有意思（日线、一手），译文分开。
  const weekdays = [
    t({ message: '日', context: '星期几的单字' }),
    t({ message: '一', context: '星期几的单字' }),
    t({ message: '二', context: '星期几的单字' }),
    t({ message: '三', context: '星期几的单字' }),
    t({ message: '四', context: '星期几的单字' }),
    t({ message: '五', context: '星期几的单字' }),
    t({ message: '六', context: '星期几的单字' }),
  ]

  const fmt = (value: number | null, format: 'percent' | 'cnAmount' | 'number', signed: boolean, digits?: number) =>
    formatValue(value, format, { signed, digits, cn: true })

  /* oxlint-disable react-hooks/exhaustive-deps -- 列只随行（强度范围）、选中的题材与语言变；t 与 weekdays 跟着语言 */
  const columns = useMemo((): GridColumn<DigestRow>[] => {
    const heat = (key: keyof DigestRow) => {
      const domain = columnDomain(rows, key)
      return domain ? { heat: { domain } } : {}
    }
    const number = (
      id: keyof DigestRow,
      format: 'percent' | 'cnAmount' | 'number',
      options: { signed?: boolean; digits?: number; priority: number; heat?: boolean; tone?: 'up' | 'down' },
    ): GridColumn<DigestRow> => ({
      id,
      type: 'number',
      priority: options.priority,
      value: (row) => row[id],
      text: (row) => fmt(row[id] as number | null, format, options.signed ?? false, options.digits).text,
      sort: (row) => (row[id] as number | null) ?? undefined,
      tone: (row) =>
        options.tone && typeof row[id] === 'number' && (row[id] as number) > 0
          ? options.tone
          : options.signed
            ? fmt(row[id] as number | null, format, true).tone
            : undefined,
      ...(options.heat ? heat(id) : {}),
    })
    const all: GridColumn<DigestRow>[] = [
      {
        id: 'date',
        type: 'text',
        priority: 1,
        compact: true,
        rowHeader: true,
        text: (row) => row.date.slice(5),
        sort: (row) => row.date,
        title: (row) => (row.missing ? t`${row.date} 缺：${row.missing}` : row.date),
        render: (row) => (
          <span className="kc-an-digest-date">
            {row.date.slice(5)}
            <span className="kc-an-digest-wd">{weekdays[weekdayOf(row.date)]}</span>
          </span>
        ),
      },
      {
        id: 'themes',
        type: 'custom',
        priority: 2,
        text: (row) => row.themes.map((theme) => `${theme.name} ${theme.count ?? '—'}`).join(' · '),
        sort: (row) => row.themes[0]?.count ?? undefined,
        cell: (row) =>
          row.limitUp === null && row.rising === null ? (
            <span className="kc-an-digest-gap" title={row.missing ?? undefined}>
              {t`这一天没有存档`}
            </span>
          ) : row.themes.length === 0 ? (
            <span className="kc-an-digest-none">—</span>
          ) : (
            <span className="kc-an-digest-tags">
              {(narrow ? row.themes.slice(0, 1) : row.themes).map((theme) => {
                const on = pick?.date === row.date && pick.theme === theme.name
                return (
                  <Button
                    variant="ghost"
                    key={theme.name}
                    className="kc-an-digest-tag"
                    aria-pressed={on}
                    title={t`看 ${row.date} 「${theme.name}」的涨停个股`}
                    onClick={(event) => {
                      event.stopPropagation()
                      onPick(on ? null : { date: row.date, theme: theme.name })
                    }}
                  >
                    <span className="kc-an-digest-tag-name">{theme.name}</span>
                    {theme.count !== null && <span className="kc-an-digest-tag-count">{theme.count}</span>}
                  </Button>
                )
              })}
              {narrow && row.themes.length > 1 && (
                <span
                  className="kc-an-digest-more"
                  title={row.themes
                    .slice(1)
                    .map((theme) => `${theme.name} ${theme.count ?? '—'}`)
                    .join(' · ')}
                >
                  +{row.themes.length - 1}
                </span>
              )}
            </span>
          ),
      },
      number('limitUp', 'number', { digits: 0, priority: 3, heat: true }),
      number('brokenRate', 'percent', { digits: 1, priority: 4 }),
      number('prevLimitUpChange', 'percent', { signed: true, priority: 5 }),
      number('amount', 'cnAmount', { priority: 6 }),
      number('emotionScore', 'number', { digits: 0, priority: 7, heat: true }),
      number('limitDown', 'number', { digits: 0, priority: 8 }),
      number('maxStreak', 'number', { digits: 0, priority: 9 }),
      number('shChange', 'percent', { signed: true, priority: 10 }),
      {
        id: 'breadth',
        type: 'custom',
        priority: 11,
        text: (row) =>
          [row.rising, row.unchanged, row.falling].map((value) => (value === null ? '—' : String(value))).join(' / '),
        sort: (row) => row.rising ?? undefined,
        cell: (row) => (
          <span className="kc-an-digest-pair">
            <span className={row.rising === null ? 'is-flat' : 'is-up'}>{row.rising ?? '—'}</span>
            <span className="kc-an-digest-sep">/</span>
            <span className={row.unchanged === null ? 'is-flat' : 'is-flat'}>{row.unchanged ?? '—'}</span>
            <span className="kc-an-digest-sep">/</span>
            <span className={row.falling === null ? 'is-flat' : 'is-down'}>{row.falling ?? '—'}</span>
          </span>
        ),
      },
      number('amountChange', 'percent', { signed: true, priority: 12, digits: 1 }),
      {
        id: 'highLow',
        type: 'custom',
        priority: 13,
        text: (row) => `${row.newHigh100 ?? '—'} / ${row.newLow100 ?? '—'}`,
        sort: (row) => row.newHigh100 ?? undefined,
        cell: (row) => (
          <span className="kc-an-digest-pair">
            <span className={row.newHigh100 === null ? 'is-flat' : 'is-up'}>{row.newHigh100 ?? '—'}</span>
            <span className="kc-an-digest-sep">/</span>
            <span className={row.newLow100 === null ? 'is-flat' : 'is-down'}>{row.newLow100 ?? '—'}</span>
          </span>
        ),
      },
      number('szChange', 'percent', { signed: true, priority: 14 }),
      number('cybChange', 'percent', { signed: true, priority: 15 }),
    ]
    // 显示次序按组（主会话评审 #2685）；收列优先级另由 PRIORITY 定，跟次序分开。
    const byId = new Map(all.map((column) => [column.id, column]))
    return ORDER.map((id) => ({ ...byId.get(id)!, priority: PRIORITY[id] }))
  }, [rows, pick, t, narrow])
  /* oxlint-enable react-hooks/exhaustive-deps */

  const label: Record<string, string> = {
    date: t`日期`,
    themes: t`热门题材`,
    limitUp: t`涨停`,
    brokenRate: t`炸板率`,
    prevLimitUpChange: t`赚钱效应`,
    amount: t`成交额`,
    emotionScore: t`温度`,
    limitDown: t`跌停`,
    maxStreak: t`连板`,
    shChange: t`上证`,
    breadth: t`涨 / 平 / 跌`,
    amountChange: t`量能较前日`,
    highLow: t`百日新高 / 低`,
    szChange: t`深成`,
    cybChange: t`创业板`,
  }
  const widthOf = (id: string) =>
    id === 'date'
      ? WIDTH.date
      : id === 'themes'
        ? narrow
          ? WIDTH.themesNarrow
          : WIDTH.themes
        : id === 'breadth'
          ? WIDTH.breadth
          : id === 'highLow'
            ? WIDTH.pair
            : id === 'amount'
              ? WIDTH.amount
              : ['limitUp', 'limitDown', 'maxStreak', 'emotionScore'].includes(id)
                ? WIDTH.count
                : WIDTH.percent
  const layout: GridColumnLayout[] = columns.map((column, at) => ({
    id: column.id,
    label: label[column.id] ?? column.id,
    width: widthOf(column.id),
    visible: true,
    fixed: at === 0,
    align: column.type === 'number' ? 'end' : 'start',
  }))

  // 复制与导出：全部行、全部列，写原值（百分比写成 % 数，金额写元），从早到晚。
  const pct = (value: number | null) => (value === null ? null : Math.round(value * 10_000) / 100)
  const sheet: RpsSheetColumn<DigestRow>[] = [
    { label: t`日期`, value: (row) => row.date },
    { label: t`上涨`, value: (row) => row.rising },
    { label: t`平盘`, value: (row) => row.unchanged },
    { label: t`下跌`, value: (row) => row.falling },
    { label: t`涨停`, value: (row) => row.limitUp },
    { label: t`跌停`, value: (row) => row.limitDown },
    { label: t`炸板`, value: (row) => row.broken },
    { label: t`炸板率（%）`, value: (row) => pct(row.brokenRate) },
    { label: t`封板率（%）`, value: (row) => pct(row.sealRate) },
    { label: t`连板高度`, value: (row) => row.maxStreak },
    { label: t`赚钱效应：昨日涨停今日平均涨幅（%）`, value: (row) => pct(row.prevLimitUpChange) },
    { label: t`两市成交额（元）`, value: (row) => row.amount },
    { label: t`成交额较前日（%）`, value: (row) => pct(row.amountChange) },
    { label: t`百日新高`, value: (row) => row.newHigh100 },
    { label: t`百日新低`, value: (row) => row.newLow100 },
    { label: t`上证指数（%）`, value: (row) => pct(row.shChange) },
    { label: t`深证成指（%）`, value: (row) => pct(row.szChange) },
    { label: t`创业板指（%）`, value: (row) => pct(row.cybChange) },
    { label: t`温度（0–100）`, value: (row) => row.emotionScore },
    { label: t`热门题材（涨停只数）`, value: (row) => row.themes.map((x) => `${x.name} ${x.count ?? ''}`).join(' · ') },
    { label: t`缺什么`, value: (row) => row.missing },
  ]
  const end = rows.at(-1)?.date ?? ''
  const copy = async () => {
    const ok = await writeClipboard(sheetTsv(rpsSheet(sheet, rows)))
    setNotice(ok ? t`已复制 ${rows.length} 行` : t`没复制上：浏览器不让写剪贴板`)
  }
  const save = () => {
    download(sheetCsv(rpsSheet(sheet, rows)), `daily-digest-${end}.csv`)
    setNotice(t`已导出 ${rows.length} 行`)
  }

  const gaps = rows.filter((row) => row.limitUp === null && row.rising === null).length
  if (rows.length === 0)
    return (
      <p className={`kc-an-table-reason${data.reason ? ' is-unavailable' : ''}`}>
        {data.reason ? <ReasonText reason={data.reason} /> : t`这段时间里还没有存下任何一天`}
      </p>
    )
  return (
    <div className="kc-an-digest" ref={root}>
      <div className="kc-an-rps-bar">
        <span className="kc-an-rps-sum">
          {t`近 ${rows.length} 个交易日，到 ${end}`}
          {gaps > 0 && <> · {t`${gaps} 天没有存档`}</>}
        </span>
        <span className="kc-an-rps-notice" role="status">
          {notice}
        </span>
        <Button size="sm" onClick={() => void copy()}>
          {t`复制`}
        </Button>
        <Button size="sm" onClick={save}>
          {t`导出 CSV`}
        </Button>
      </div>
      <DataGridHostProvider value={{ texts }}>
        <DataGrid<DigestRow>
          columns={columns}
          layout={layout}
          rows={rows}
          rowId={(row) => row.date}
          label={t`每日数据汇总`}
          sort={sort}
          onSortChange={setSort}
          density={density}
          fit
          stretch
          collapseColumns
          maxHeight={Math.max(120, rows.length * TABLE_ROW_PX[density] + 40)}
          classNames={{ root: 'kc-an-grid kc-an-digest-grid' }}
        />
      </DataGridHostProvider>
      {pick && (
        <ThemeDrawer
          pick={pick}
          count={rows.find((row) => row.date === pick.date)?.themes.find((x) => x.name === pick.theme)?.count ?? null}
          members={members && membersDate === pick.date ? members : null}
          onClose={() => onPick(null)}
          onLink={onLink}
        />
      )}
    </div>
  )
}

/** 选中题材的涨停个股：点一只联动；复制代码、导出通达信 .blk。 */
function ThemeDrawer({
  pick,
  count,
  members,
  onClose,
  onLink,
}: {
  pick: Pick
  count: number | null
  members: TableData | null
  onClose: () => void
  onLink: (symbol: string) => void
}) {
  const { t } = useLingui()
  const [notice, setNotice] = useState('')
  const list = members ? themeMembers(members.rows, pick.theme) : []
  const symbols = list.map((item) => item.symbol)
  const copyCodes = async () => {
    const ok = await writeClipboard(symbols.map((symbol) => symbol.slice(0, 6)).join('\n'))
    setNotice(ok ? t`已复制 ${symbols.length} 个代码` : t`没复制上：浏览器不让写剪贴板`)
  }
  const saveBlk = () => {
    const { text, skipped } = blkText(symbols)
    download(text, `${pick.date}-${pick.theme}.blk`, 'text/plain;charset=utf-8')
    setNotice(
      skipped.length > 0
        ? t`已导出 ${symbols.length - skipped.length} 只；${skipped.length} 只认不出交易所，没写进去`
        : t`已导出 ${symbols.length} 只，放进通达信的 T0002/blocknew 目录`,
    )
  }
  let body: ReactNode
  if (!members) body = <p className="kc-an-digest-hint">{t`在取 ${pick.date} 的涨停原因…`}</p>
  else if (members.reason && members.rows.length === 0)
    body = (
      <p className="kc-an-table-reason is-unavailable">
        <ReasonText reason={members.reason} />
      </p>
    )
  else if (list.length === 0) body = <p className="kc-an-digest-hint">{t`那天的涨停原因里找不到带这个题材的票`}</p>
  else
    body = (
      <ul className="kc-an-digest-members">
        {list.map((item) => (
          <li key={item.symbol}>
            <Button
              variant="ghost"
              className="kc-an-digest-member"
              title={t`联动到 ${item.name}（${item.symbol}）`}
              onClick={() => onLink(item.symbol)}
            >
              <span className="kc-an-digest-member-name">{item.name}</span>
              <span className="kc-an-digest-member-code">{item.symbol.slice(0, 6)}</span>
              {item.streak && <span className="kc-an-digest-member-streak">{item.streak}</span>}
            </Button>
          </li>
        ))}
      </ul>
    )
  return (
    <section className="kc-an-digest-drawer" aria-label={t`${pick.date} ${pick.theme} 的涨停个股`}>
      <div className="kc-an-rps-bar">
        <span className="kc-an-rps-sum">
          <b>{pick.theme}</b> · {pick.date.slice(5)} · {t`涨停 ${count ?? '—'} 只`}
        </span>
        <span className="kc-an-rps-notice" role="status">
          {notice}
        </span>
        <Button size="sm" onClick={() => void copyCodes()} disabled={symbols.length === 0}>
          {t`复制代码`}
        </Button>
        <Button size="sm" onClick={saveBlk} disabled={symbols.length === 0} title={t`通达信自定义板块文件（.blk）`}>
          {t`导出通达信板块`}
        </Button>
        <Button size="sm" variant="link" onClick={onClose} aria-label={t`收起`}>
          ×
        </Button>
      </div>
      {body}
    </section>
  )
}
