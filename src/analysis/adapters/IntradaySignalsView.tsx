// SPDX-License-Identifier: AGPL-3.0-only
import { Alert, AlertDescription, ChipGroup, Cluster, Stack } from '@katana-ui/react'
import { MoveFeed } from '@katana-ui/react/cn'
import { CN_SIGNALS, type CnSignal } from '@katanaview/market/cn-intraday-signals'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import type { SymbolRowActions } from '../functions'
import { countText, filterSignalRows, moveFeedOf, signalCounts } from '../intraday-model'
import type { BadgeTone, TableColumn, TableData, TableRow } from '../table-rows'
import { cnLabelsFor } from './cn-labels'
import { DataTable } from './DataTable'
import { RuleInfo } from './RuleInfo'

// 盘中异动（#2689，对齐表 TSP A03）：两种看法，顶上切。
// - 信号聚合（默认）：一只票一行，命中的信号用小徽标并排，按优先级排（涨停 > 炸板 > 翘板 > 跌停 > 新高 > 新低 > 放量，同级 |涨跌幅| 大的在前）；
//   上面一排信号芯片带全市场的命中数，可多选（命中其中任何一种就列），点一行联动。比 TSP 好的地方：盘中随快照刷新、点得动、表头能排。
// - 时间流：原来的盘口异动（cn.changes），画法是 KatanaUI 的 MoveFeed（类型胶囊按涨 / 跌 / 量 / 板着色、类型多选筛带条数、新来的行淡入、点行联动）。
// 视觉与交互全来自组件库（用户 2026-12-06：分析视图用 KatanaUI 搭）：芯片是 ChipGroup、时间流是 MoveFeed、表是 DataGrid、信号徽标是 A 股件包的胶囊，这里不写样式；
// 只有「撑满一格」这一句排布写在行内（Stack 不带 flex 伸缩）。表只画看得见的行（DataTable 的 fill），放量一类盘中常有几百只也不卡。

/** 撑满一格的排布：.kc-an 是有高度的 flex 列，件跟着伸缩、能缩到比内容矮（里面的表与时间流自己滚）。 */
export const FILL: CSSProperties = { flex: '1 1 auto', minHeight: 0, minWidth: 0 }

/** 时间流最多列几条：200，同原来的盘中异动（上游一个交易日几千条，新的在上，超过的写在说明里），也是 MoveFeed 的默认。 */
const FEED_LIMIT = 200
/** 时间流的列表至少多高：120px。依据：推导，MoveFeed 一行 24px（cn-move.css），格子再矮也露得出五行。 */
const FEED_MIN_PX = 120

/**
 * MoveFeed 外框（内距 space-3 两边、边线两条、芯片与列表的间距 space-2）占的高：12 × 2 + 1 × 2 + 8 = 34px。
 * 依据：推导，KatanaUI v0.6.0 theme/cn-move.css 的 .k-move（padding: var(--space-3)、border: var(--hairline)、gap: var(--space-2)）。
 */
const FEED_CHROME_PX = 34

/**
 * 时间流列表该多高（像素）：MoveFeed 的列表高要给数，跟着格子高走——格子里放得下的高减去顶上那排类型芯片与外框。
 * 格子或芯片那排的高变了都重算（芯片换行时多减）；切到时间流时才量（active）。量不了（服务端渲染、单测）是 undefined，用件的默认。
 */
function useFeedHeight<T extends HTMLElement>(active: boolean): [RefObject<T | null>, number | undefined] {
  const ref = useRef<T>(null)
  const [height, setHeight] = useState<number | undefined>(undefined)
  useEffect(() => {
    const element = ref.current
    if (!active || !element || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const head = element.querySelector('.k-move-head')?.getBoundingClientRect().height ?? 20
      setHeight(Math.max(FEED_MIN_PX, Math.round(element.clientHeight - head - FEED_CHROME_PX)))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    const head = element.querySelector('.k-move-head')
    if (head) observer.observe(head)
    return () => observer.disconnect()
  }, [active])
  return [ref, height]
}

export function IntradaySignalsView({
  data,
  feed,
  view,
  picks,
  types,
  incomplete,
  footnote,
  onView,
  onPicks,
  onTypes,
  onLink,
  actions,
}: {
  data: TableData
  /** 时间流的行（cn.changes 加 kind、typeName 两列）；还在取是 null。 */
  feed: TableData | null
  view: 'signals' | 'feed'
  picks: readonly CnSignal[]
  /** 时间流里选中的异动类型（上游编号）；空是全部。 */
  types: readonly string[]
  /** 这张表不全时写为什么（日线存档没好时新高新低没判）。 */
  incomplete: string | null
  /** 口径与出处：收进右上角 ⓘ 的弹层，格里不写。 */
  footnote?: string
  onView?: (view: string) => void
  onPicks?: (picks: string) => void
  onTypes?: (types: string) => void
  onLink: (symbol: string) => void
  actions?: SymbolRowActions
}) {
  const { t } = useLingui()
  const [sort, setSort] = useState<{ id: string; desc: boolean } | null>(null)
  const names: Record<CnSignal, string> = {
    limitUp: t`涨停`,
    broken: t`炸板`,
    recovery: t`翘板`,
    limitDown: t`跌停`,
    newHigh: t`60日新高`,
    newLow: t`60日新低`,
    volumeSurge: t`放量`,
  }
  const tones: Record<CnSignal, BadgeTone> = {
    limitUp: 'up',
    broken: 'warn',
    recovery: 'up',
    limitDown: 'down',
    newHigh: 'up',
    newLow: 'down',
    volumeSurge: 'neutral',
  }
  const counts = useMemo(() => signalCounts(data.rows), [data.rows])
  const shown = useMemo(() => filterSignalRows(data.rows, picks), [data.rows, picks])
  const columns: TableColumn[] = [
    { key: 'name', label: t`名称`, item: 'symbol', maxWidth: 150 },
    // 信号列是主列（lead）：窄格收列时跟名称一起留到最后，这一格就是为它开的。
    { key: 'signals', label: t`信号`, item: 'signals', map: names, tones, lead: true },
    { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
    { key: 'last', label: t`最新`, format: 'price', digits: 2 },
    { key: 'volumeRatio', label: t`量比`, format: 'number', digits: 2, signed: false },
    { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
    { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false },
  ]
  const moves = useMemo(() => moveFeedOf(feed?.rows ?? []), [feed?.rows])
  const { i18n } = useLingui()
  const [box, listHeight] = useFeedHeight<HTMLDivElement>(view === 'feed')

  return (
    <Stack gap="space-2" style={FILL}>
      <Cluster gap="space-2" justify="between" align="center">
        {onView && (
          <Segmented
            size="sm"
            label={t`看法`}
            value={view}
            options={[
              ['signals', t`信号聚合`],
              ['feed', t`时间流`],
            ]}
            onValue={onView}
          />
        )}
        <Cluster gap="space-2" align="center">
          {view === 'signals' && (
            <span className="kc-an-text is-note" role="status" data-slot="intraday-summary">
              {picks.length > 0
                ? t`${countText(shown.length)} / ${countText(data.rows.length)} 只`
                : t`命中 ${countText(data.rows.length)} 只`}
            </span>
          )}
          {footnote && <RuleInfo text={footnote} />}
        </Cluster>
      </Cluster>
      {view === 'signals' ? (
        <>
          <ChipGroup
            label={t`按信号筛`}
            // 此刻没有票命中的信号芯片淡掉、点不了（选着的照样能取消）：扫一眼就知道哪几类有票。
            items={CN_SIGNALS.map((signal) => ({
              value: signal,
              label: names[signal],
              count: counts[signal],
              disabled: counts[signal] === 0 && !picks.includes(signal),
            }))}
            value={picks}
            onValueChange={(value) => onPicks?.(value.join(','))}
            labels={{ clear: t`清除筛选` }}
          />
          {incomplete && (
            <Alert tone="warn" role="note">
              <AlertDescription>{incomplete}</AlertDescription>
            </Alert>
          )}
          <DataTable
            fill
            columns={columns}
            sections={[{ key: 'all', rows: shown }]}
            reason={data.reason}
            stale={data.stale}
            exchangeZone={data.exchangeZone}
            cn
            empty={picks.length > 0 ? t`选的信号此刻没有票命中` : t`此刻没有票命中七种信号（盘前与停牌的票不判）`}
            sort={sort}
            onSortChange={(next) => setSort(next && next.id !== sort?.id ? { id: next.id, desc: true } : next)}
            onRow={(row: TableRow) => onLink(String(row.symbol))}
            rowLabel={(row) => t`联动到 ${String(row.name)}`}
            symbolOf={(row) => (typeof row.symbol === 'string' ? row.symbol : undefined)}
            actions={actions}
          />
        </>
      ) : (
        // 量高要一个能挂 ref 的盒子（Stack 不收 ref）：只带撑满的排布，MoveFeed 的高按它算。
        <div ref={box} style={FILL}>
          {feed && feed.reason && feed.rows.length === 0 ? (
            <p className="kc-an-table-reason is-unavailable">
              <ReasonText reason={feed.reason} />
            </p>
          ) : (
            <MoveFeed
              items={moves.items}
              types={moves.types}
              selectedTypes={types}
              onSelectedTypesChange={(next) => onTypes?.(next.join(','))}
              onSelect={(item) => item.symbol && onLink(item.symbol)}
              limit={FEED_LIMIT}
              height={listHeight}
              labels={cnLabelsFor(i18n.locale).moveFeed}
            />
          )}
        </div>
      )}
    </Stack>
  )
}
