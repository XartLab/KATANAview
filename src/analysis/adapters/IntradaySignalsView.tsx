// SPDX-License-Identifier: AGPL-3.0-only
import { ChipGroup } from '@katana-ui/react'
import { MoveFeed } from '@katana-ui/react/cn'
import { CN_SIGNALS, type CnSignal } from '@katanaview/market/cn-intraday-signals'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useRef, useState, type CSSProperties } from 'react'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import type { SymbolRowActions } from '../functions'
import {
  clockMinute,
  countText,
  filterSignalRows,
  keptOnly,
  MOVE_KINDS,
  moveFeedOf,
  signalCounts,
  type MoveKind,
} from '../intraday-model'
import type { BadgeTone, TableColumn, TableData } from '../table-rows'
import { cnLabelsFor } from './cn-labels'
import { useLibraryView } from './board-cell'
import { useRelated, useRelatedMarks } from './board-focus'
import { DataTable } from './DataTable'
import { useRowSequence } from './row-sequence'
import { RuleInfo } from './RuleInfo'
import '../../styles/intraday.css'

// 盘中异动（#2689，对齐表 TSP A03）：信号聚合（默认）一只票一行，芯片多选筛、点行联动；另一种看法是盘口异动的时间流（cn.changes）。

/** 时间流最多画几条：200，MoveFeed 的默认；上游一个交易日几千条，顶上写画了几条、一共几条。 */
const FEED_LIMIT = 200

/** 计数那句当按钮时：看着就是文字。 */
const TEXT_BUTTON: CSSProperties = {
  padding: 0,
  border: 0,
  background: 'none',
  color: 'inherit',
  font: 'inherit',
  cursor: 'pointer',
}

export function IntradaySignalsView({
  data,
  feed,
  view,
  picks,
  kinds,
  asOf,
  incomplete,
  onView,
  onPicks,
  onKinds,
  onLink,
  actions,
}: {
  data: TableData
  /** 时间流的行（cn.changes 加 kind、typeName 两列）；还在取是 null。 */
  feed: TableData | null
  view: 'signals' | 'feed'
  picks: readonly CnSignal[]
  /** 时间流里选中的几组；空是全部。 */
  kinds: readonly MoveKind[]
  /** 快照的时刻。 */
  asOf: number | null
  /** 这张表不全时写为什么（日线存档没好时新高新低没判）。 */
  incomplete: string | null
  onView?: (view: string) => void
  onPicks?: (picks: string) => void
  onKinds?: (kinds: string) => void
  onLink: (symbol: string) => void
  actions?: SymbolRowActions
}) {
  const { t, i18n } = useLingui()
  // 看盘「盘中」没有筛选芯片：只有「全部」和「只看某一类」，点行里的信号标签进、点同类标签或那句话出。
  // 布局里存着的 picks、kinds 这里不读，免得卡在旧筛选上。
  const library = useLibraryView()
  const [only, setOnly] = useState<CnSignal | null>(null)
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
  // 表里写短名：前面那排芯片已经写明是 60 日。
  const badges = { ...names, newHigh: t`新高`, newLow: t`新低` }
  const kindNames: Record<MoveKind, string> = {
    limit: t`涨跌停`,
    up: t`拉升与新高`,
    down: t`跳水与新低`,
    volume: t`大单`,
  }
  const counts = useMemo(() => signalCounts(data.rows), [data.rows])
  // 选中的那类一只都没有了，回到全部。
  if (keptOnly(only, counts) !== only) setOnly(null)
  const chosen = useMemo<readonly CnSignal[]>(
    () => (!library ? picks : only === null ? [] : [only]),
    [library, picks, only],
  )
  const shown = useMemo(() => filterSignalRows(data.rows, chosen), [data.rows, chosen])
  const moves = useMemo(() => moveFeedOf(feed?.rows ?? [], library ? [] : kinds), [feed?.rows, kinds, library])
  const tags = useMemo(
    () =>
      library ? { pressed: only, press: (id: string) => setOnly(only === id ? null : (id as CnSignal)) } : undefined,
    [library, only],
  )
  // 时间流也报顺序给品种详情的上一只 / 下一只；信号表由 DataTable 自己报。MoveFeed 不标当前行，所以选择器找不到行、不滚。
  const scope = useRef<HTMLDivElement>(null)
  // 整屏选中题材（#3124）：无关的变暗。MoveFeed 自己按时刻重排，有关的提前靠 intraday.css 的 order，报顺序这里照同样的次序。
  const related = useRelated()
  const symbols = new Map(moves.items.map((item) => [item.id, item.symbol]))
  useRelatedMarks(scope, '[data-slot="move-row"]', (row) => symbols.get(row.dataset.id ?? ''))
  const { touch } = useRowSequence(
    view === 'feed'
      ? related.first(
          moves.items.slice(0, FEED_LIMIT).flatMap((item) => item.symbol ?? []),
          (symbol) => symbol,
        )
      : null,
    scope,
    '[aria-current]',
  )
  const columns: TableColumn[] = [
    { key: 'name', label: t`名称`, item: 'symbol', ...(library ? { maxWidth: 102 } : { mark: false, maxWidth: 75 }) },
    // 看盘「盘中」画圆标，列宽和保底都要算上它，四个字才写得全。
    // 信号是主列：窄格收列时跟名称一起留到最后。名称不画圆标、起步 75px（四个汉字有余），330px 的格子里才放得下三枚信号加涨跌幅。
    { key: 'signals', label: t`信号`, item: 'signals', map: badges, tones, lead: true },
    { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
    { key: 'last', label: t`最新`, format: 'price', digits: 2 },
    { key: 'volumeRatio', label: t`量比`, format: 'number', digits: 2, signed: false },
    { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
    { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false },
  ]
  const drawn = Math.min(moves.items.length, FEED_LIMIT)

  return (
    <div className="kc-im" data-testid="intraday-signals" ref={scope}>
      <div className="kc-im-head">
        <Segmented
          size="sm"
          label={t`看法`}
          value={view}
          options={[
            ['signals', t`信号`],
            ['feed', t`时间流`],
          ]}
          onValue={(next) => onView?.(next)}
        />
        <span className="kc-im-count" role="status">
          {view === 'feed' ? (
            drawn < moves.total ? (
              t`${countText(drawn)} / ${countText(moves.total)} 条`
            ) : (
              t`${countText(moves.total)} 条`
            )
          ) : library && only !== null ? (
            // 这句话本身可点取消：长得像文字的按钮。
            <button /* motion-ok: 长得像文字的取消钮，不给按下态 */
              type="button"
              style={TEXT_BUTTON}
              title={t`看全部`}
              onClick={() => setOnly(null)}
            >
              {t`只看${badges[only]} ${countText(shown.length)} 只`}
            </button>
          ) : picks.length > 0 && !library ? (
            t`${countText(shown.length)} / ${countText(data.rows.length)} 只`
          ) : (
            t`${countText(data.rows.length)} 只`
          )}
        </span>
        {asOf !== null && view === 'signals' && <span className="kc-im-asof">{t`${clockMinute(asOf)} 更新`}</span>}
        <RuleInfo
          text={
            view === 'feed'
              ? t`最近一个交易日的盘口异动，新的在上；右边的数是那一刻的涨跌幅`
              : t`涨跌停价按板块与 ST 规则；翘板是摸过跌停后收在开盘价之上；新高新低比前 59 个交易日的复权收盘；放量是量比不低于 2。停牌与不设涨跌幅的新股不判涨跌停。`
          }
        />
      </div>
      {view === 'signals' ? (
        <>
          {!library && (
            <ChipGroup
              label={t`按信号筛`}
              // 没有票命中的芯片淡掉；选着的照样能取消。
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
          )}
          {incomplete && (
            <p className="kc-im-note" role="note" title={incomplete}>
              {t`日线存档还没备齐，60 日新高新低暂缺`}
            </p>
          )}
          <DataTable
            fill
            columns={columns}
            sections={[{ key: 'all', rows: shown }]}
            reason={data.reason}
            stale={data.stale}
            exchangeZone={data.exchangeZone}
            cn
            empty={chosen.length > 0 ? t`没有票命中选的信号` : t`此刻没有异动`}
            tags={tags}
            sort={sort}
            onSortChange={(next) => setSort(next && next.id !== sort?.id ? { id: next.id, desc: true } : next)}
            onRow={(row) => onLink(String(row.symbol))}
            rowLabel={(row) => t`联动到 ${String(row.name)}`}
            symbolOf={(row) => (typeof row.symbol === 'string' ? row.symbol : undefined)}
            actions={actions}
          />
        </>
      ) : (
        <>
          {!library && (
            <ChipGroup
              label={t`按类筛`}
              items={MOVE_KINDS.map((kind) => ({
                value: kind,
                label: kindNames[kind],
                count: moves.counts[kind],
                disabled: moves.counts[kind] === 0 && !kinds.includes(kind),
              }))}
              value={kinds}
              onValueChange={(value) => onKinds?.(value.join(','))}
              labels={{ clear: t`清除筛选` }}
            />
          )}
          {feed?.reason && feed.rows.length === 0 ? (
            <p className="kc-an-table-reason is-unavailable">
              <ReasonText reason={feed.reason} />
            </p>
          ) : (
            <MoveFeed
              items={moves.items}
              types={moves.types}
              onSelect={(item) => {
                if (!item.symbol) return
                touch()
                onLink(item.symbol)
              }}
              limit={FEED_LIMIT}
              // 高由 intraday.css 按格子给，这里只是不让件自己封顶。
              height={Number.MAX_SAFE_INTEGER}
              labels={cnLabelsFor(i18n.locale).moveFeed}
            />
          )}
        </>
      )}
    </div>
  )
}
