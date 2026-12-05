// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import {
  backfillLeft,
  bullColumnsFor,
  bullFiltered,
  bullMeta,
  bullMonths,
  bullRows,
  spanText,
  type BullColumnKey,
  type BullParams,
  type BullRow,
} from '../bull-model'
import { formatValue, plainText } from '../format'
import type { SymbolRowActions } from '../functions'
import type { TableColumn, TableData, TableRow } from '../table-rows'
import { SelectView } from '../views/SelectView'
import { BullMonths } from './BullMonths'
import { BULL_PATH_WIDTH, BullPath } from './BullPath'
import { DataTable } from './DataTable'

// 近一年牛股的一格（#2724，复盘吧 Z63 / Z102）：顶上分段切 10 / 20 / 60 日与北交所开关，下面一条月份条（点月份筛），再下面主表。
// 主表：排名、名称、区间涨幅、起止（点它把同组翻到起涨那天）、涨停天数与最长连板、窗口路径（逐日累计涨幅，涨停日标点）、见顶日、距顶回撤、上涨原因；
// 点一行联动品种。窄格按 bull-model.ts 的次序收列，表下写明收了哪几列；存档没攒满写差几天。表格是目录同一份 DataTable（行菜单、键盘、密度同表格组件）。
// 涨跌色全走全局设置（数列的涨跌由 formatValue 给语义色调，路径与点用 --pnl-up / --pnl-down），不写死红绿。

const PERCENT = { digits: 1, signed: true } as const

export function BullBoardView({
  data,
  params,
  onWindow,
  onMonth,
  onBse,
  onLink,
  onDate,
  actions,
}: {
  data: TableData
  params: BullParams
  onWindow?: (value: string) => void
  onMonth?: (value: string) => void
  onBse?: (value: string) => void
  onLink: (symbol: string) => void
  /** 把同组的交易日翻到这一天（起涨日）。 */
  onDate: (date: string) => void
  actions?: SymbolRowActions
}) {
  const { t } = useLingui()
  const root = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    const element = root.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry?.contentRect.width ?? 0)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const rows = useMemo(() => bullRows(data.rows), [data.rows])
  const meta = useMemo(() => bullMeta(data.rows), [data.rows])
  const months = useMemo(() => bullMonths(rows, meta), [rows, meta])
  // 选的月份不在这份表的月份里（换了窗口、回放到更早）就当没选：不留一个看不见的筛选。
  const month = params.month !== 'all' && months.some((item) => item.month === params.month) ? params.month : 'all'
  const shown = bullFiltered(rows, month)
  const { kept, dropped } = bullColumnsFor(width)
  const left = backfillLeft(meta)
  const percent = (value: number | null) => formatValue(value, 'percent', PERCENT).text

  // 没有原因的格子只画淡色「—」，为什么写在悬停里：早于存档几乎每行都是，写出字来整列重复成噪声（#2727 评审）；
  // 原因存档从哪天起写在汇总行一次。
  const reasonWhy = (row: TableRow): string | undefined => {
    const state = plainText(row.reasonState)
    if (state === 'early')
      return meta.reasonFrom ? t`涨停日早于涨停原因存档（${meta.reasonFrom} 起）` : t`还没有涨停原因存档`
    if (state === 'missing') return t`涨停原因存档里没记到这只票`
    if (state === 'none') return t`窗口里没有涨停`
    return undefined
  }
  const reasonText = (row: TableRow) => (plainText(row.reasonState) === 'found' ? plainText(row.reason) : '—')
  const labels: Record<BullColumnKey, string> = {
    rank: '#',
    name: t`名称`,
    changePercent: t`区间涨幅`,
    span: t`起止`,
    limitUpDays: t`涨停`,
    maxStreak: t`最长连板`,
    path: t`窗口路径`,
    peakDate: t`见顶日`,
    drawdownPercent: t`距顶回撤`,
    reason: t`上涨原因`,
  }
  const columnOf: Record<BullColumnKey, TableColumn> = {
    rank: { key: 'rank', label: labels.rank, format: 'number', digits: 0, signed: false },
    name: { key: 'name', label: labels.name, item: 'symbol', maxWidth: 130 },
    changePercent: { key: 'changePercent', label: labels.changePercent, format: 'percent', ...PERCENT },
    span: {
      key: 'span',
      label: labels.span,
      draw: {
        width: 132,
        text: (row) => spanText(plainText(row.startDate), plainText(row.endDate)),
        render: (row) => {
          const start = plainText(row.startDate)
          return (
            <button
              type="button"
              className="kc-an-cell-link kc-an-bull-span"
              aria-label={t`把同组翻到起涨日 ${start}`}
              title={t`把同组翻到起涨日 ${start}（这张表也回放到那天）`}
              onClick={(event) => {
                event.stopPropagation()
                onDate(start)
              }}
              onKeyDown={(event) => event.stopPropagation()}
            >
              {spanText(start, plainText(row.endDate))}
            </button>
          )
        },
      },
    },
    limitUpDays: { key: 'limitUpDays', label: labels.limitUpDays, format: 'number', digits: 0, signed: false },
    maxStreak: { key: 'maxStreak', label: labels.maxStreak, format: 'number', digits: 0, signed: false },
    path: {
      key: 'path',
      label: labels.path,
      draw: {
        width: BULL_PATH_WIDTH,
        text: (row) => (row as BullRow).path.join(' '),
        render: (row) => {
          const item = row as BullRow
          return (
            <BullPath
              values={item.path}
              limits={item.limits}
              label={t`${item.name} 窗口里逐日的累计涨幅，${item.limits.filter(Boolean).length} 个涨停日标点`}
            />
          )
        },
      },
    },
    peakDate: {
      key: 'peakDate',
      label: labels.peakDate,
      draw: {
        width: 58,
        text: (row) => plainText(row.peakDate).slice(2) || '—',
        render: (row) => (
          <span
            className="kc-an-bull-date"
            title={plainText(row.gapDate) ? t`${plainText(row.gapDate)} 整天没存档，见顶接不上` : undefined}
          >
            {plainText(row.peakDate).slice(2) || '—'}
          </span>
        ),
      },
    },
    drawdownPercent: { key: 'drawdownPercent', label: labels.drawdownPercent, format: 'percent', ...PERCENT },
    reason: {
      key: 'reasonText',
      label: labels.reason,
      draw: {
        width: 146,
        text: (row) => plainText(row.reasonText),
        // 没有原因（早于存档、没记到、窗口里没涨停）用淡一档的字：说明，不是数据。
        render: (row) => (
          <span
            className={`kc-an-bull-reason${plainText(row.reasonState) === 'found' ? '' : ' is-muted'}`}
            title={reasonWhy(row) ?? plainText(row.reasonText)}
            aria-label={reasonWhy(row)}
          >
            {plainText(row.reasonText)}
          </span>
        ),
      },
    },
  }
  const columns = kept.map((key) => columnOf[key])
  const tableRows = shown.map((row) => ({ ...row, reasonText: reasonText(row) }))

  const windowOptions: (readonly [string, string])[] = [
    ['10', t`10 日`],
    ['20', t`20 日`],
    ['60', t`60 日`],
  ]
  return (
    <div className="kc-an-bull" ref={root}>
      <div className="kc-an-bull-head">
        {onWindow && (
          <Segmented size="sm" label={t`窗口`} value={params.window} options={windowOptions} onValue={onWindow} />
        )}
        {onBse && (
          <SelectView
            label={t`北交所`}
            value={params.bse}
            options={[
              ['exclude', t`排除`],
              ['include', t`算上`],
            ]}
            onValue={onBse}
          />
        )}
        <span className="kc-an-bull-archive">
          {meta.archiveFrom &&
            t`存档只回到 ${meta.archiveFrom.slice(0, 7)}（${meta.archiveFrom} 起 ${meta.archiveDays ?? '—'} 个交易日）`}
          {left !== null && <em className="is-warn">{t`还差 ${left} 天攒满`}</em>}
        </span>
      </div>
      {data.rows.length === 0 && data.reason ? (
        <p className="kc-an-table-reason is-unavailable">
          <ReasonText reason={data.reason} />
        </p>
      ) : (
        <>
          {months.length > 0 && (
            <BullMonths
              months={months}
              selected={month}
              onSelect={(value) => onMonth?.(value)}
              total={rows.length}
              format={percent}
            />
          )}
          <p className="kc-an-bull-sum">
            {month === 'all'
              ? t`${params.window} 日最大涨幅前 ${rows.length} 只 · 按起涨月份归档`
              : t`${month} 起涨的 ${shown.length} 只（共 ${rows.length} 只）`}
            <span className="kc-an-bull-reason-from">
              {meta.reasonFrom ? t`上涨原因取自 ${meta.reasonFrom} 起的涨停原因存档` : t`还没有涨停原因存档`}
            </span>
            {dropped.length > 0 && (
              <span className="kc-an-bull-dropped">
                {t`格子窄，收起了：${dropped.map((key) => labels[key]).join('、')}`}
              </span>
            )}
          </p>
          <DataTable
            columns={columns}
            sections={[{ key: 'all', rows: tableRows }]}
            reason={data.reason}
            stale={data.stale}
            exchangeZone={data.exchangeZone}
            cn={data.cn}
            empty={
              month === 'all'
                ? t`存档里还没有完整的 ${params.window} 日窗口（缺日的窗口不算）`
                : t`这个月没有起涨入榜的票`
            }
            onRow={(row) => onLink(String(row.symbol))}
            rowLabel={(row) => t`联动到 ${String(row.name)}`}
            symbolOf={(row) => (typeof row.symbol === 'string' ? row.symbol : undefined)}
            actions={actions}
          />
        </>
      )}
    </div>
  )
}
