// SPDX-License-Identifier: AGPL-3.0-only
import { Cluster, EmphasisProvider, Stack, Toggle } from '@katana-ui/react'
import { cnLabelsZh, RangeScrubber } from '@katana-ui/react/cn'
import { ChangeText, TwoWayRank, type TwoWayRankItem } from '@katana-ui/react/quant'
import { isLabelBoard } from '@katanaview/market/cn-label-boards'
import { useLingui } from '@lingui/react/macro'
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { cnAmountText, formatValue } from '../format'
import {
  flowMoves,
  flowSides,
  measured,
  minutesSeen,
  SPAN_PRESETS,
  spanFrom,
  spanOf,
  type FlowNode,
  type Span,
} from '../money-shift-model'
import { useBoardStock } from './board-focus'
import { clockOfMinute, clockOfPull, DAY, minuteOfClock } from './day-tape'
import { fill } from './fill'
import type { MoneyShiftProps } from './MoneyShiftView'
import { ReplayButton } from './ReplayButton'
import { StockLogo } from './StockLogo'
import { useReplay } from './use-replay'

// 「资金轮动」在看盘「盘中」的画法：组件库的 TwoWayRank（左流出、右流入，同一个刻度）加 RangeScrubber（框哪一段）。
// 取数、口径、联动跟 MoneyShiftView 一样，都在 money-shift-model.ts 与 money-shift-catalog.tsx。

/** 一边最多几行，放不下在格子里滚。依据同 MoneyShiftView：复盘吧 Z103 各看前 10，再加「其他」与差额。 */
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
  const { picked, boardType, minutes } = props
  const whole = boardType === 'industry'
  /** 拖出来的一段；没拖是近 minutes 分钟。 */
  const [pulled, setPulled] = useState<Span | null>(null)
  const boards = useMemo(
    () => (whole || props.labels ? props.boards : props.boards.filter((board) => !isLabelBoard(board.name))),
    [props.boards, props.labels, whole],
  )
  const seen = useMemo(() => minutesSeen(boards), [boards])
  const end = seen.at(-1) ?? 0
  const span = pulled ?? { len: minutes, to: null }
  const [from, to] = spanOf(span, end)
  const real = measured(seen, [from, to])
  const moves = real ? flowMoves(boards, seen, real) : []
  const sides = flowSides(moves, ROWS, whole)

  // 重放：框一样长，从开盘走到最后一份快照。
  const [playing, setPlaying] = useReplay((ratio) => {
    const next = Math.round(span.len + (end - span.len) * ratio)
    if (next >= end) setPulled(span.len === minutes ? null : { len: span.len, to: null })
    else if (next !== span.to) setPulled({ len: span.len, to: next })
    return next >= end
  })
  // 框的两头落在没取到的分钟里时，实际算的不是框的那一段：读数写实际的。
  const measuredSpan =
    real === null
      ? t`这段时间没取到数据`
      : real[0] !== from || real[1] !== to
        ? t`实际算 ${clockOfMinute(real[0])}–${clockOfPull(real[1])}`
        : null
  const pull = ([low, high]: readonly [string, string]) => {
    setPlaying(false)
    const next = spanFrom(minuteOfClock(low), minuteOfClock(high), end)
    const preset = next.to === null ? SPAN_PRESETS.find((value) => Math.min(value, end) === next.len) : undefined
    setPulled(preset === undefined ? next : null)
    if (preset !== undefined && preset !== minutes) props.onMinutes?.(preset)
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
      <Cluster gap="space-1" justify="between">
        <Cluster gap="space-1">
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
          <Segmented
            size="sm"
            label={t`时间窗口`}
            value={pulled === null ? String(minutes) : ''}
            options={SPAN_PRESETS.map((value) => [String(value), value === DAY ? t`全天` : t`${value} 分`])}
            onValue={(value) => {
              setPlaying(false)
              setPulled(null)
              props.onMinutes?.(Number(value))
            }}
          />
          {!whole && (
            <Toggle
              size="sm"
              pressed={!props.labels}
              title={t`融资融券、专精特新和股权激励不算题材，一只个股往往带好几个`}
              onPressedChange={(only) => props.onLabels?.(!only)}
            >
              {t`只看题材`}
            </Toggle>
          )}
        </Cluster>
        {boards.length > 0 && (
          <ReplayButton
            playing={playing}
            disabled={end <= span.len}
            onClick={() => {
              if (!playing) setPulled({ len: span.len, to: span.len })
              setPlaying(!playing)
            }}
          />
        )}
      </Cluster>
      {boards.length === 0 ? (
        <div>{props.empty}</div>
      ) : (
        <>
          <EmphasisProvider value="compact">
            <RangeScrubber
              value={[clockOfMinute(from), clockOfMinute(to)]}
              now={clockOfMinute(end)}
              labels={{ ...cnLabelsZh.rangeScrubber, span: (low, high) => measuredSpan ?? `${low}–${high}` }}
              onValueChange={pull}
            />
          </EmphasisProvider>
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
                  <span style={CUT}>{t`正在读取个股`}</span>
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
