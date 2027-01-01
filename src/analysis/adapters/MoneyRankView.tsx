// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton, Cluster, EmphasisProvider, Stack } from '@katana-ui/react'
import { cnLabelsZh, RangeScrubber } from '@katana-ui/react/cn'
import { ChangeText, TwoWayRank, type TwoWayRankItem } from '@katana-ui/react/quant'
import { isLabelBoard } from '@katanaview/market/cn-label-boards'
import { useLingui } from '@lingui/react/macro'
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { cnAmountText, formatValue } from '../format'
import {
  flowMoves,
  flowSides,
  measured,
  minutesSeen,
  SPAN_DEFAULT,
  spanFrom,
  spanOf,
  type FlowBoard,
  type FlowNode,
  type FlowStock,
  type Span,
} from '../money-shift-model'
import { useBoardStock } from './board-focus'
import { clockOfMinute, clockOfPull, minuteOfClock } from './day-tape'
import { fill } from './fill'
import { StockLogo } from './StockLogo'

// 「资金轮动」（#3124）的画法：组件库的 TwoWayRank（左流出、右流入，同一个刻度）加 RangeScrubber（框哪一段）。
// 取数、口径、联动在 money-shift-model.ts 与 money-shift-catalog.tsx。

export type MoneyShiftProps = {
  boardType: 'industry' | 'concept'
  onBoardType?: (type: string) => void
  boards: readonly FlowBoard[]
  asOf: number | null
  /** 没有数据时的说明。 */
  empty: ReactNode
  /** 快照缺了哪几分钟：时间轴的悬停里写。 */
  incomplete?: string
  /** 点中的板块名；空是没点。 */
  picked: string
  onPick?: (name: string, side: 'inflow' | 'outflow') => void
  /** 点中的板块里谁在吸钱（放钱）；还没取到是 undefined，取不到是原因。 */
  stocks: readonly FlowStock[] | undefined
  stocksReason?: ReactNode
  onStock?: (symbol: string) => void
}

/** 一边最多几行，放不下在格子里滚。依据：复盘吧 Z103 各看前 10，再加「其他」与差额。 */
const ROWS = 12
/** 点中的板块列几只，其余写只数。依据：430px 宽的格子一行放得下，榜单不被挤。 */
const STOCKS = 3
/** 个股那一行的高：跟小号按钮一样。 */
const STOCK_ROW: CSSProperties = { flex: 'none', flexWrap: 'nowrap', height: 26, minWidth: 0 }
const STOCK_LINE: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 'var(--space-2)',
  height: 26,
  minWidth: 0,
  // 留出焦点框的位置。
  overflow: 'clip',
  overflowClipMargin: 3,
}
const CUT: CSSProperties = { overflow: 'hidden', minWidth: 0, textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

const points = (value: number) => formatValue(value / 100, 'percent', { signed: true, digits: 2 }).text

export function MoneyRankView(props: MoneyShiftProps) {
  const { t } = useLingui()
  // 时间窗口和「只看题材」这里没有开关：固定用默认，不读布局里存着的 minutes、labels。
  const { picked, boardType } = props
  const whole = boardType === 'industry'
  /** 拖出来的一段；没拖是近 30 分钟。 */
  const [pulled, setPulled] = useState<Span | null>(null)
  const boards = useMemo(
    () => (whole ? props.boards : props.boards.filter((board) => !isLabelBoard(board.name))),
    [props.boards, whole],
  )
  const seen = useMemo(() => minutesSeen(boards), [boards])
  const end = seen.at(-1) ?? 0
  const span = pulled ?? { len: SPAN_DEFAULT, to: null }
  const [from, to] = spanOf(span, end)
  const real = measured(seen, [from, to])
  const moves = real ? flowMoves(boards, seen, real) : []
  const sides = flowSides(moves, ROWS, whole)

  // 框的两头落在没取到的分钟里时，实际算的不是框的那一段：读数写实际的。
  const measuredSpan =
    real === null
      ? t`这段时间没取到数据`
      : real[0] !== from || real[1] !== to
        ? t`实际算 ${clockOfMinute(real[0])}–${clockOfPull(real[1])}`
        : null
  // 右端拖到最新（to 是 null）就接着跟最新走。
  const pull = ([low, high]: readonly [string, string]) => {
    const next = spanFrom(minuteOfClock(low), minuteOfClock(high), end)
    setPulled(next.to === null && next.len === SPAN_DEFAULT ? null : next)
  }

  const item = (node: FlowNode, left: boolean): TwoWayRankItem => ({
    id: node.id,
    name:
      node.kind === 'board'
        ? node.name
        : node.kind === 'rest'
          ? t`其他 ${node.count} 个`
          : left
            ? t`其他来源`
            : t`其他去向`,
    value: node.value,
    note:
      node.change === null
        ? undefined
        : { text: points(node.change), tone: node.change > 0 ? 'up' : node.change < 0 ? 'down' : undefined },
    rest: node.kind !== 'board',
  })
  const net = moves.reduce((total, row) => total + row.value, 0)
  const netText = net >= 0 ? t`净流入 ${cnAmountText(net)}` : t`净流出 ${cnAmountText(-net)}`

  return (
    <Stack
      gap="space-1"
      className="kc-an-fill"
      style={fill(150)}
      data-testid="money-shift"
      data-pulled={pulled !== null || undefined}
    >
      {/* 类型和时间轴排一行：省下的高给名次表和底下的个股行。 */}
      <Cluster gap="space-2" style={{ flexWrap: 'nowrap' }}>
        <Segmented
          size="sm"
          label={t`板块类型`}
          value={boardType}
          options={[
            ['industry', t`行业`],
            ['concept', t`概念`],
          ]}
          onValue={(value) => props.onBoardType?.(value)}
        />
        {boards.length > 0 && (
          <div style={{ flex: '1 1 0', minWidth: 0 }} title={props.incomplete}>
            <EmphasisProvider value="compact">
              <RangeScrubber
                value={[clockOfMinute(from), clockOfMinute(to)]}
                now={clockOfMinute(end)}
                labels={{ ...cnLabelsZh.rangeScrubber, span: (low, high) => measuredSpan ?? `${low}–${high}` }}
                onValueChange={pull}
              />
            </EmphasisProvider>
          </div>
        )}
      </Cluster>
      {boards.length === 0 ? (
        <div>{props.empty}</div>
      ) : (
        <>
          <TwoWayRank
            label={t`板块资金`}
            left={{
              title: t`流出`,
              tone: 'down',
              items: sides.out.map((node) => item(node, true)),
              empty: t`没有流出`,
            }}
            right={{
              title: whole && moves.length > 0 ? t`流入，合计${netText}` : t`流入`,
              tone: 'up',
              items: sides.into.map((node) => item(node, false)),
              empty: t`没有流入`,
            }}
            formatValue={(value) => cnAmountText(value)}
            selected={moves.find((row) => row.name === picked)?.code ?? null}
            onSelect={(row, side) =>
              props.onPick?.(row.name === picked ? '' : row.name, side === 'left' ? 'outflow' : 'inflow')
            }
          />
          {/* 这一行一直留着、高度固定：点板块前后名次表不动。 */}
          <Cluster gap="space-2" data-testid="money-stocks" style={STOCK_ROW}>
            {picked === '' ? (
              <span style={CUT}>{t`点一个板块看个股`}</span>
            ) : (
              <>
                <b style={{ whiteSpace: 'nowrap' }}>{picked}</b>
                {props.stocksReason ? (
                  <span style={CUT}>{props.stocksReason}</span>
                ) : props.stocks === undefined ? (
                  <span style={CUT}>
                    <Skeleton shape="inline" label={t`正在读取个股`} />
                  </span>
                ) : props.stocks.length === 0 ? (
                  <span style={CUT}>{t`没有上榜个股`}</span>
                ) : (
                  <StockLine stocks={props.stocks} onStock={props.onStock} />
                )}
              </>
            )}
          </Cluster>
        </>
      )}
    </Stack>
  )
}

/** 点开板块的个股：只占一行。折到第二行的被行高裁掉、不给点也不进 Tab，算进「另有 N 只」。 */
function StockLine({
  stocks,
  onStock,
}: {
  stocks: NonNullable<MoneyShiftProps['stocks']>
  onStock?: (symbol: string) => void
}) {
  const { t } = useLingui()
  const selected = useBoardStock()
  const line = useRef<HTMLDivElement>(null)
  const shown = stocks.slice(0, STOCKS)
  const [fit, setFit] = useState(shown.length)
  useLayoutEffect(() => {
    const box = line.current
    if (!box) return
    const look = () => {
      const items = [...box.children] as HTMLElement[]
      const hidden = items.map((item) => item.offsetTop > items[0]!.offsetTop)
      items.forEach((item, at) => item.toggleAttribute('inert', hidden[at]))
      setFit(hidden.filter((wrapped) => !wrapped).length)
    }
    look()
    const observer = new ResizeObserver(look)
    observer.observe(box)
    return () => observer.disconnect()
  })
  const rest = stocks.length - Math.min(fit, shown.length)
  return (
    <>
      <div ref={line} style={STOCK_LINE}>
        {shown.map((stock) => (
          <Button
            key={stock.symbol}
            variant={stock.symbol === selected ? undefined : 'ghost'}
            aria-pressed={stock.symbol === selected}
            size="sm"
            onClick={() => onStock?.(stock.symbol)}
          >
            <StockLogo symbol={stock.symbol} />
            {stock.name} {stock.change !== null && <ChangeText value={stock.change * 100} />}
            {stock.sealed && t`涨停`}
          </Button>
        ))}
      </div>
      {rest > 0 && <span style={{ whiteSpace: 'nowrap' }}>{t`另有 ${rest} 只`}</span>}
    </>
  )
}
