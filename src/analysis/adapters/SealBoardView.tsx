// SPDX-License-Identifier: AGPL-3.0-only
import { Cluster, Scrubber, Sparkline, Stack, Tag } from '@katana-ui/react'
import { DataGrid, type GridColumn, type GridColumnLayout, type SortSpec } from '@katana-ui/react/blocks'
import { StreakBadge } from '@katana-ui/react/cn'
import { tradingMinute } from '@katanaview/market/cn-board-intraday'
import { CN_TIME_ZONE } from '@katanaview/market/wire/cn/datasets'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import { cnAmountText, formatValue } from '../format'
import { blockReason, type SealRowView } from '../seal-book-model'
import { holdAnswer, holdRow, holdTrack, sortHold, THIN_MAX, THIN_MIN, type HoldRow } from '../seal-hold-model'
import { useBoardStock, useRelated } from './board-focus'
import { clockOfMinute, clockOfPull, DAY } from './day-tape'
import { fill, REST } from './fill'
import { StockLogo } from './StockLogo'

// 「封板盘口」的画法：组件库的 DataGrid（一只一行，走势列是 Sparkline）加两条 Scrubber（几成算不稳、看哪一刻）。
// 拖任一条，答案、排序和走势的基准线一起变。口径在 seal-hold-model.ts。

export type SealBookProps = {
  rows: readonly SealRowView[]
  /** 「封得牢吗」的门槛（成）。 */
  thin: number
  onThin?: (tenths: number) => void
  reason?: string | Problem | null
  /** 表的 asOf：最后一轮取盘口的时刻。 */
  asOf: number | null
  incomplete?: string
  side: 'up' | 'down'
  onSide?: (side: 'up' | 'down') => void
  onPick?: (symbol: string) => void
}

const clock = (time: number | null) => (time === null ? '—' : formatValue(time, 'clock', { zone: CN_TIME_ZONE }).text)

export function SealBoardView(props: SealBookProps) {
  const { t } = useLingui()
  const { side, asOf } = props
  const related = useRelated()
  const selected = useBoardStock()
  // 拖着的时候先在这里走，换到另一侧时一起清掉。
  const [draft, setDraft] = useState<number | null>(null)
  const [pulled, setPulled] = useState<number | null>(null)
  const [sort, setSort] = useState<SortSpec | null>(null)
  const thin = draft ?? props.thin
  const up = side === 'up'
  const ofSide = useMemo(() => props.rows.filter((row) => row.side === side), [props.rows, side])
  const upCount = props.rows.filter((row) => row.side === 'up').length
  const block = blockReason(ofSide)
  const end = asOf === null ? DAY : Math.min(DAY, Math.max(0, Math.floor(tradingMinute(asOf))))
  const at = pulled !== null && pulled < end ? pulled : null
  const tracks = useMemo(() => ofSide.map(holdTrack), [ofSide])
  const rows = useMemo(() => {
    const held = tracks.flatMap((track) => holdRow(track, at, thin / 10) ?? [])
    // 一只都没有盘口时比不出稳不稳：按涨停池给的封单额从大到小。
    return block
      ? [...held].sort((a, b) => (b.track.row.poolSealAmount ?? -1) - (a.track.row.poolSealAmount ?? -1))
      : sortHold(held)
  }, [tracks, at, thin, block])
  const answer = useMemo(() => holdAnswer(rows, at, thin / 10), [rows, at, thin])
  const commit = () => {
    if (draft !== null && draft !== props.thin) props.onThin?.(draft)
  }
  const opened = up ? t`炸板` : t`翘板`

  const status = (item: HoldRow): [string, 'up' | 'down' | 'warn' | 'neutral'] => {
    if (item.later) return [up ? t`后来炸` : t`后来翘`, 'warn']
    if (item.group === 'shaky') return [t`不稳`, 'warn']
    if (item.group === 'firm') return [t`稳`, side]
    if (item.group === 'unknown') return [item.track.row.reason === 'suspended' ? t`停牌` : t`没取到`, 'neutral']
    return item.opens > 0 ? [opened, 'warn'] : [item.track.row.status === 'fake' ? t`假封` : t`没封`, 'neutral']
  }
  const event = (row: SealRowView) => {
    const kind = { drop: t`骤减`, open: opened, reseal: t`回封`, seal: t`首封` }
    return row.lastEvent === null ? '—' : `${kind[row.lastEvent]} ${clock(row.lastEventAt)}`
  }
  const amount = (value: number | null) => (value === null ? '—' : cnAmountText(value))

  const columns: GridColumn<HoldRow>[] = [
    {
      id: 'name',
      type: 'custom',
      priority: 1,
      compact: true,
      rowHeader: true,
      text: ({ track }) => track.row.name,
      title: ({ track }) => [track.row.name, track.row.symbol, track.row.industry].filter(Boolean).join(' '),
      cell: ({ track: { row } }) => (
        <Cluster gap="space-1" style={{ flexWrap: 'nowrap' }}>
          <StockLogo symbol={row.symbol} />
          <span>{row.name}</span>
          {up && row.streak !== null && row.streak > 1 && <StreakBadge streak={row.streak} />}
        </Cluster>
      ),
    },
    block
      ? {
          id: 'pool',
          type: 'custom',
          priority: 2,
          text: ({ track }) => amount(track.row.poolSealAmount),
          sort: ({ track }) => track.row.poolSealAmount ?? undefined,
          cell: ({ track }) => amount(track.row.poolSealAmount),
        }
      : {
          id: 'amount',
          type: 'custom',
          priority: 2,
          text: (item) => amount(item.amount),
          sort: (item) => item.amount ?? undefined,
          cell: (item) => amount(item.amount),
        },
    ...(block
      ? []
      : ([
          {
            id: 'left',
            type: 'custom',
            priority: 3,
            text: (item) => leftText(item.left, t`满`, (n) => t`${n} 成`),
            sort: (item) => item.left ?? undefined,
            cell: (item) => leftText(item.left, t`满`, (n) => t`${n} 成`),
          },
          {
            id: 'trail',
            type: 'custom',
            priority: 4,
            text: () => '',
            cell: ({ track }) => {
              const values = dayValues(track.points, at ?? end)
              return values.some((value) => value !== null) ? (
                <Sparkline
                  label={t`${track.row.name} 封单还剩几成`}
                  values={values}
                  variant="baseline"
                  baseline={thin / 10}
                  width={120}
                  height={18}
                  showLast={false}
                />
              ) : (
                '—'
              )
            },
          },
          {
            id: 'status',
            type: 'custom',
            priority: 5,
            text: (item) => status(item)[0],
            cell: (item) => {
              const [text, tone] = status(item)
              return <Tag tone={tone}>{text}</Tag>
            },
          },
          {
            id: 'event',
            type: 'custom',
            priority: 6,
            text: ({ track }) => event(track.row),
            sort: ({ track }) => track.row.lastEventAt ?? undefined,
            cell: ({ track }) => event(track.row),
          },
        ] satisfies GridColumn<HoldRow>[])),
    // 跌停池不给首封时刻，那一列只在涨停侧有。
    ...(block
      ? ([
          {
            id: 'first',
            type: 'custom',
            priority: 3,
            text: ({ track }) => clock(track.row.firstSealedAt),
            sort: ({ track }) => track.row.firstSealedAt ?? undefined,
            cell: ({ track }) => clock(track.row.firstSealedAt),
          },
          {
            id: 'industry',
            type: 'custom',
            priority: 4,
            text: ({ track }) => track.row.industry ?? '—',
            cell: ({ track }) => track.row.industry ?? '—',
          },
        ] satisfies GridColumn<HoldRow>[])
      : []),
    {
      id: 'opens',
      type: 'number',
      priority: 7,
      value: (item) => item.opens,
      format: { digits: 0 },
    },
  ]
  const names: Record<string, [label: string, width: number, right?: true]> = {
    name: [t`名称`, 132],
    pool: [t`涨停池封单`, 96, true],
    amount: [t`封单额`, 84, true],
    left: [t`剩`, 56, true],
    trail: [t`走势`, 128],
    status: [t`状态`, 64],
    event: [t`最近`, 92],
    first: [t`首封`, 80, true],
    industry: [t`行业`, 96],
    opens: [t`开板`, 48, true],
  }
  const layout: GridColumnLayout[] = columns.map(({ id }, index) => ({
    id,
    label: names[id]![0],
    width: names[id]![1],
    align: names[id]![2] ? 'end' : 'start',
    visible: id !== 'first' || up,
    fixed: index === 0,
  }))
  const blockText = {
    no_depth: t`没有五档盘口，看不出封得牢不牢；在「连接 › A 股数据源」里指定五档的源`,
    historical: t`往日的盘口没有存，只有涨停池的封单额`,
    not_fetched: t`今天还没取到五档，先按涨停池的封单额排`,
  }
  const rate = (total: number, count: number) =>
    total === 0 ? '—' : formatValue(count / total, 'percent', { digits: 0, signed: false }).text

  return (
    <Stack gap="space-1" className="kc-an-fill" style={fill(240)} data-testid="seal-book" data-side={side}>
      <Cluster gap="space-2" justify="between">
        <Segmented
          size="sm"
          label={t`池子`}
          value={side}
          options={[
            // 这张表连炸板、翘板的也列，比别处的「涨停 77」多：写「触及」，免得像两个数对不上。
            ['up', t`触及涨停 ${upCount}`],
            ['down', t`触及跌停 ${props.rows.length - upCount}`],
          ]}
          onValue={(value) => {
            setPulled(null)
            props.onSide?.(value === 'down' ? 'down' : 'up')
          }}
        />
        {!block && <span title={t`最后一次取到盘口的时刻（北京时间）`}>{t`盘口 ${clock(asOf)}`}</span>}
      </Cluster>
      {props.reason ? (
        <div data-testid="seal-block">
          <ReasonText reason={props.reason} />
        </div>
      ) : block ? (
        <div data-testid="seal-block" data-reason={block} title={props.incomplete}>
          {blockText[block]}
        </div>
      ) : (
        ofSide.length > 0 && (
          <Stack gap="space-1" data-testid="seal-hold">
            {/* 拖完、按完键才存：每一步都存会跟着写一次布局。 */}
            <div onPointerUp={commit} onKeyUp={commit}>
              <Scrubber
                label={t`封单剩不到几成算不稳`}
                value={thin}
                min={THIN_MIN}
                max={THIN_MAX}
                step={0.5}
                ticks={0}
                format={(value) => t`${value} 成`}
                onValueChange={setDraft}
              />
            </div>
            <Scrubber
              label={t`看哪一刻的封单`}
              value={at ?? end}
              min={0}
              max={Math.max(1, end)}
              step={1}
              ticks={0}
              format={(value) => (value >= end ? t`${clockOfMinute(end)} 最新` : clockOfPull(value))}
              onValueChange={(value) => setPulled(value >= end ? null : value)}
            />
            <Cluster gap="space-3">
              <b data-testid="seal-hold-shaky">{t`${answer.shaky} 只不稳`}</b>
              <span title={at === null ? t`封单薄到过这条线以下的，按回数算` : t`那一刻不稳的，按只数算`}>
                {t`薄过的 ${answer.thin.total} 里${opened} ${rate(answer.thin.total, answer.thin.opened)}`}
              </span>
              <span>{t`没薄过的 ${answer.thick.total} 里${opened} ${rate(answer.thick.total, answer.thick.opened)}`}</span>
            </Cluster>
          </Stack>
        )
      )}
      {ofSide.length === 0 && !props.reason ? (
        <div>{up ? t`这一天没有涨停` : t`这一天没有跌停`}</div>
      ) : (
        <div style={REST}>
          <DataGrid
            columns={columns}
            layout={layout}
            rows={related.first<HoldRow>(rows, (item) => item.track.row.symbol)}
            rowId={(item) => item.track.row.symbol}
            label={t`封板盘口`}
            sort={sort}
            onSortChange={setSort}
            onOpen={(item) => props.onPick?.(item.track.row.symbol)}
            rowProps={(item) => related.mark(item.track.row.symbol)}
            rowState={{ isOpened: (item) => item.track.row.symbol === selected }}
            density="compact"
            stretch
          />
        </div>
      )}
    </Stack>
  )
}

/** 接近满的写「满」；往下取到一位小数，跟门槛比大小时看着不矛盾（5.7 成在六成的门槛下不稳，不写成 6 成）。 */
const leftText = (left: number | null, full: string, tenths: (n: string) => string) =>
  left === null ? '—' : left > 0.955 ? full : tenths(Math.max(0.1, Math.floor(left * 100 + 1e-9) / 10).toFixed(1))

/** 一天 240 分钟、每分钟一格：没取到的、没封死的、时刻以后的都空着，各行横轴一样长。 */
function dayValues(points: readonly { m: number; amount: number; left: number }[], until: number): (number | null)[] {
  const values: (number | null)[] = Array.from({ length: DAY + 1 }, () => null)
  for (const point of points)
    if (point.amount > 0 && point.m <= until) values[Math.min(DAY, Math.floor(point.m))] = point.left
  return values
}
