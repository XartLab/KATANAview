// SPDX-License-Identifier: AGPL-3.0-only
import { ChipGroup } from '@katana-ui/react'
import { CN_SIGNALS, type CnSignal } from '@katanaview/market/cn-intraday-signals'
import { CN_TIME_ZONE } from '@katanaview/market/wire/cn/datasets'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import type { SymbolRowActions } from '../functions'
import { countText, filterSignalRows, signalCounts } from '../intraday-model'
import type { BadgeTone, TableColumn, TableData, TableRow } from '../table-rows'
import { FeedView } from '../views/FeedView'
import { TextView } from '../views/TextView'
import { DataTable } from './DataTable'

// 盘中异动（#2689，对齐表 TSP A03）：两种看法，顶上切。
// - 信号聚合（默认）：一只票一行，命中的信号用小徽标并排，按优先级排（涨停 > 炸板 > 翘板 > 跌停 > 新高 > 新低 > 放量，同级 |涨跌幅| 大的在前）；
//   上面一排信号芯片带全市场的命中数，可多选（命中其中任何一种就列），点一行联动。比 TSP 好的地方：盘中随快照刷新、点得动、表头能排。
// - 时间流：原来的盘口异动（cn.changes），新的在上，按四组筛。
// 表撑满格子、只画看得见的行（DataTable 的 fill），放量一类盘中常有几百只也不卡。

/** 时间流最多列几条：200，同原来的盘中异动（上游一个交易日几千条，新的在上，超过的写在说明里）。 */
const FEED_LIMIT = 200

export type FeedKind = 'all' | 'limit' | 'up' | 'down' | 'volume'

export function IntradaySignalsView({
  data,
  feed,
  view,
  picks,
  kind,
  incomplete,
  footnote,
  onView,
  onPicks,
  onKind,
  onLink,
  actions,
}: {
  data: TableData
  /** 时间流的行（cn.changes 加 kind、typeName 两列）；还在取是 null。 */
  feed: TableData | null
  view: 'signals' | 'feed'
  picks: readonly CnSignal[]
  kind: FeedKind
  /** 这张表不全时写为什么（日线存档没好时新高新低没判）。 */
  incomplete: string | null
  /** 格子底下的说明与出处。 */
  footnote?: string
  onView?: (view: string) => void
  onPicks?: (picks: string) => void
  onKind?: (kind: string) => void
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
  const feedRows = (feed?.rows ?? []).filter((row) => kind === 'all' || row.kind === kind)

  return (
    <div className="kc-an-fill kc-an-intraday">
      <div className="kc-an-intraday-bar">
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
        <span className="kc-an-intraday-sum" role="status">
          {view === 'signals'
            ? picks.length > 0
              ? t`${countText(shown.length)} / ${countText(data.rows.length)} 只`
              : t`命中 ${countText(data.rows.length)} 只`
            : t`${Math.min(feedRows.length, FEED_LIMIT)} 条`}
        </span>
      </div>
      {view === 'signals' ? (
        <>
          <ChipGroup
            className="kc-an-intraday-chips"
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
          {incomplete && <p className="kc-an-intraday-note">{incomplete}</p>}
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
        <>
          {onKind && (
            <ChipGroup
              className="kc-an-intraday-chips"
              label={t`看哪一类`}
              selection="single"
              items={[
                { value: 'limit', label: t`涨跌停` },
                { value: 'up', label: t`拉升与新高` },
                { value: 'down', label: t`跳水与新低` },
                { value: 'volume', label: t`大单` },
              ]}
              value={kind === 'all' ? [] : [kind]}
              onValueChange={(value) => onKind(value[0] ?? 'all')}
            />
          )}
          {feed && feed.reason && feed.rows.length === 0 ? (
            <p className="kc-an-table-reason is-unavailable">
              <ReasonText reason={feed.reason} />
            </p>
          ) : (
            <div className="kc-an-intraday-feed">
              <FeedView
                rows={feedRows.slice(0, FEED_LIMIT)}
                fields={{ time: 'time', name: 'name', type: 'typeName', value: 'changePercent' }}
                format="percent"
                // 时间流是 transform 算出来的表（没有数据集名，exchangeZone 是空的）：钟点照 cn.changes 按北京时间写。
                exchangeZone={feed?.exchangeZone ?? CN_TIME_ZONE}
                onRow={(row) => onLink(String(row.symbol))}
                rowLabel={(row) => t`联动到 ${String(row.name)}`}
              />
            </div>
          )}
        </>
      )}
      {footnote && <TextView text={footnote} variant="note" />}
    </div>
  )
}
