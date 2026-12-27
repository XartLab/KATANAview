// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connect/connection'
import { useLingui, Trans } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { Account, Playbook, Tag, Trade, Trip } from '@katanaview/ledger'
import { useDirectory } from '../../connections/sources/data-sources'
import { DataTable } from '../kit/table/DataTable'
import { parseSort } from '../kit/table/data-table-model'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { readSpecs } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { TRIPS_SORT, tripsColumnSpecsFor } from '../ledger-tables/journal-columns'
import { cachedExcursionState } from './trip-excursion-view'
import { showTripOnChart } from './trip-focus'
import { peekTripPrices, tripEnv, tripPriceLoader } from './use-trip-prices'
import { tripsColumns, tripTreeColumns } from './trips-columns'
import { focusedTripId, groupByOrder, sortTrips, tripTreeRows, type OrderGroup, type TripTreeRow } from './trip-tree'
import { tripFills, type TripRow } from './trips-view'

// 交易页（#575，#390）：一笔交易一行，一笔 = 一个账户 × 品种从空仓开始回到空仓的一个来回（trips.ts 派生，不存）。
// 和日志页的区别：日志一行是一次平仓配一次开仓，加仓减仓的来回会拆成好几行；这里合成一笔，复盘（笔记、剧本、错误类型）按「一笔」挂。
// 点一行展开它的委托，再点一张委托展开逐笔成交（笔 → 委托 → 成交，trip-tree.ts）；右键「打开复盘页」进单笔复盘页（TripReviewPage，#576），从那一页返回时焦点放回这一行。

export function TripsPage({
  ctx,
  rows,
  trips,
  trades,
  total,
  accounts,
  playbooks,
  tags,
  onOpen,
  restoreRow,
  onRestored,
}: {
  ctx: PanelContext
  rows: readonly TripRow[]
  /** 台账里的全部交易（行是它们派生出来的；最大浮盈 / 浮亏要用 steps 算）。 */
  trips: readonly Trip[]
  /** 台账里的全部成交（展开一笔要列它的委托与逐笔成交）。 */
  trades: readonly Trade[]
  /** 过滤之前有几笔（空态里说清是没有交易，还是被过滤筛掉了）。 */
  total: number
  accounts: readonly Account[]
  playbooks: readonly Playbook[]
  tags: readonly Tag[]
  /** 打开这一笔的单笔页。 */
  onOpen: (tripId: string) => void
  /** 从这一笔的单笔页返回：把键盘所在的行与焦点放回它。 */
  restoreRow: string | null
  /** 焦点放回去了（父级把 restoreRow 清掉，免得以后切回这一页又抢焦点）。 */
  onRestored: () => void
}) {
  const names = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts])
  const places = useInstrumentPlaces()
  const host = usePanelHost()
  const specs = useLedgerRead(readSpecs)
  const tripById = useMemo(() => new Map(trips.map((trip) => [trip.id, trip])), [trips])
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  // 最大浮盈 / 最大浮亏：每个格子挂上来才取行情（ExcursionCell）；这里只在缓存里落进新结果时重建列，让复制、导出和排序看到它
  const fetched = useSyncExternalStore(tripPriceLoader.subscribeAny, tripPriceLoader.version, tripPriceLoader.version)
  // 列里的字在取值时翻（core 的 t），所以语言一换列要重建，表才重画
  const { t, i18n } = useLingui()
  const columns = useMemo(
    () =>
      tripsColumns({
        accountName: (id) => names.get(id) ?? '—',
        playbooks,
        tags,
        places,
        excursion: {
          trips: tripById,
          specs,
          peek: (trip, spec) => {
            const prices = peekTripPrices(trip, tripEnv(connections, directory, trip.instrument))
            return prices === undefined ? undefined : cachedExcursionState(trip, spec, prices)
          },
        },
      }),
    // oxlint-disable-next-line react/exhaustive-deps
    [names, playbooks, tags, places, i18n.locale, tripById, specs, connections, directory, fetched],
  )
  useEffect(() => {
    if (restoreRow !== null) onRestored()
    // 只在挂上来时认一次
    // oxlint-disable-next-line react/exhaustive-deps
  }, [])
  const tripOf = (tripId: string) => {
    const trip = tripById.get(tripId)
    return { instrument: trip?.instrument ?? '', direction: trip?.direction ?? 'long' }
  }
  const treeColumns = useMemo(
    () => tripTreeColumns(columns, places, tripOf),
    // oxlint-disable-next-line react/exhaustive-deps
    [columns, places, tripById],
  )
  const focusId = focusedTripId(ctx.settings.focus, rows, trades)
  const [openTrips, setOpenTrips] = useState<ReadonlySet<string>>(() => new Set(focusId ? [focusId] : []))
  // 成交比表晚到（刚打开、刚连上服务）：落到的那一笔第一次认出来时展开它，之后展开收起归人
  const [landed, setLanded] = useState(focusId)
  if (landed === null && focusId !== null) {
    setLanded(focusId)
    setOpenTrips((set) => new Set(set).add(focusId))
  }
  // 从单笔复盘页返回时回到刚才那一行（restoreRow），不去落到的那一笔
  const [returning] = useState(restoreRow !== null)
  const [openOrders, setOpenOrders] = useState<ReadonlySet<string>>(new Set())
  const ordersOf = (tripId: string): OrderGroup[] => {
    const trip = tripById.get(tripId)
    return trip ? groupByOrder(tripFills(trip, trades).map((part) => part.trade)) : []
  }
  const known = useMemo(() => treeColumns.map((column) => column.id), [treeColumns])
  const sort = parseSort(ctx.settings.sortTrips, known) ?? parseSort(TRIPS_SORT, known)
  const sorted = useMemo(
    () =>
      sortTrips(
        rows,
        columns.find((column) => column.id === sort?.id),
        sort,
      ),
    // oxlint-disable-next-line react/exhaustive-deps
    [rows, columns, sort?.id, sort?.desc],
  )
  const treeRows = useMemo(
    () => tripTreeRows(sorted, openTrips, openOrders, ordersOf),
    // oxlint-disable-next-line react/exhaustive-deps
    [sorted, openTrips, openOrders, tripById, trades],
  )
  const toggle = (set: ReadonlySet<string>, id: string): Set<string> => {
    const next = new Set(set)
    if (!next.delete(id)) next.add(id)
    return next
  }
  const onRow = (row: TripTreeRow) => {
    if (row.kind === 'trip') setOpenTrips((set) => toggle(set, row.id))
    else if (row.kind === 'order') setOpenOrders((set) => toggle(set, row.id))
  }
  if (rows.length === 0)
    return (
      <PanelState title={total === 0 ? t`还没有交易` : t`没有符合过滤条件的交易`}>
        <p>
          {total === 0 ? (
            <Trans>
              一笔交易是从空仓开仓、到回到空仓的一个来回（加仓减仓都算在这一笔里）。台账里有了成交就会列在这里；到「成交」页看已有的成交。
            </Trans>
          ) : (
            <Trans>台账里一共有 {total} 笔交易，被时段、账户、品种、来源或剧本筛掉了。</Trans>
          )}
        </p>
      </PanelState>
    )
  return (
    <DataTable
      ctx={ctx}
      columns={treeColumns}
      columnSpecs={tripsColumnSpecsFor(accounts.length)}
      sortKey="sortTrips"
      rows={treeRows}
      rowId={(row) => row.id}
      onOpen={onRow}
      restoreRow={restoreRow}
      revealRow={returning ? null : focusId}
      isOpened={(row) => row.kind === 'trip' && row.id === focusId}
      presorted
      rowTree={(row) =>
        row.kind === 'trip'
          ? { level: 1, expanded: row.expanded }
          : row.kind === 'order'
            ? { level: 2, expanded: row.expanded }
            : { level: 3 }
      }
      label={t`交易表`}
      foot={t`点一笔展开它的委托，再点一张委托看逐笔成交；右键「打开复盘页」写复盘。`}
      exportName="trips"
      defaultSort={TRIPS_SORT}
      menu={(picked) => {
        const only = picked.length === 1 && picked[0].kind === 'trip' ? picked[0] : null
        return [
          {
            type: 'item',
            label: t`打开复盘页`,
            disabled: only === null,
            onSelect: () => only && onOpen(only.id),
          },
          {
            type: 'item',
            label: t`在图上打开`,
            hint: ctx.instance.group === null ? t`先联动` : undefined,
            disabled: only === null || !tripById.has(only.id),
            onSelect: () => {
              const trip = only && tripById.get(only.id)
              if (trip) showTripOnChart(ctx, trip, Date.now())
            },
          },
        ]
      }}
      rowClass={(row) =>
        row.kind === 'order'
          ? 'is-detail is-order'
          : row.kind === 'fill'
            ? 'is-detail is-fill'
            : row.row.missingOpen
              ? 'is-missing'
              : undefined
      }
    />
  )
}
