// SPDX-License-Identifier: AGPL-3.0-only
import { inferPrecision } from '@katanaview/chart'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { BacktestResult, BacktestTrade } from '../../connections/sources/research'
import { hotkeyText, matchHotkey } from '../../hotkeys/match'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { PanelContext } from '../kit/types'
import { showTradeOnChart } from './show-trade'
import { TradeKline, type PlotMarker, type TradeKlinePlot } from './TradeKline'
import { useSignalText } from './use-signal-text'
import {
  ashareMarks,
  excursionFor,
  exitSignalIndex,
  showsClock,
  tradeNav,
  tradeReturn,
  tradeShowRange,
  tradeSpan,
  tradeTimeText,
  tradeWindow,
  type AshareMarks,
  type Excursion,
  type TradeSpan,
} from './trade-kline-model'

// 回测交易列表点一笔看 K 线（#2852，TSP 对齐表 B10）：头部一行写方向、开平价、持有根数 / 交易日数、收益、MFE / MAE；
// A 股开着约束时多一行标注（T+1 买入当天不能卖、涨停日买入、跌停日卖出、持有期间被挡下的卖出）；下面是这笔的 K 线（TradeKline）。
// ← → 键与底栏按钮切上一笔 / 下一笔，顺序就是交易列表现在的排序，到头停住并提示（不循环）；Esc 关（对话框自己的约定），
// 关上后焦点回到交易列表。「在图表里打开」让联动组里的图换到这笔交易的那一段（show-trade.ts，只经 ctx.dispatch）。
// 弹层从点的那一行轻升（transform-origin 对着那一行，动效本身是 KatanaUI 对话框的入场，曲线与时长是 motion token）。

const percentText = (value: number | null) =>
  value === null || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : ''}${(value * 100).toFixed(2)}%`
const moneyText = (value: number) => (Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toFixed(2)}` : '—')
const toneOf = (value: number | null) => (value === null || value === 0 ? undefined : value > 0 ? 'up' : 'down')

/** 打开的那一刻点的是哪：弹层从那里升起（视口坐标，CSS 像素）。 */
export type DialogOrigin = { x: number; y: number } | null

export function TradeKlineDialog({
  open,
  ctx,
  run,
  result,
  order,
  current,
  origin,
  onNavigate,
  onClose,
  finalFocus,
}: {
  open: boolean
  ctx: Pick<PanelContext, 'instance' | 'dispatch'>
  run: StrategyRun
  result: BacktestResult
  /** 交易列表现在的顺序（交易序号）。 */
  order: readonly number[]
  current: number
  origin: DialogOrigin
  onNavigate: (id: number) => void
  onClose: () => void
  finalFocus: () => HTMLElement | null
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [note, setNote] = useState<{ text: string; tone: 'edge' | 'error' } | null>(null)
  const trade = result.trades.find((item) => item.id === current) ?? null
  const nav = tradeNav(order, current)
  const go = (direction: 'prev' | 'next') => {
    const target = direction === 'prev' ? nav.prev : nav.next
    if (target === null) {
      setNote({ text: direction === 'prev' ? t`已经是第一笔` : t`已经是最后一笔`, tone: 'edge' })
      return
    }
    setNote(null)
    onNavigate(target)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const action = matchHotkey(event, ['tradeKline'])
    if (action !== 'tradeKline.prev' && action !== 'tradeKline.next') return
    event.preventDefault()
    go(action === 'tradeKline.prev' ? 'prev' : 'next')
  }
  const bars = run.bars ?? null
  const span = trade && bars ? tradeSpan(trade, bars, run.cadence) : null
  const openInChart = () => {
    if (!span || !bars) return
    const done = showTradeOnChart(ctx, { symbol: run.symbol, ...tradeShowRange(span, bars) })
    // 摆好了就关上弹层，让人看图；没摆成（没联动、换品种失败）留着弹层，底栏写原因。
    if (done.ok) onClose()
    else setNote({ text: done.message, tone: 'error' })
  }
  const title = t`第 ${(trade?.id ?? current) + 1} 笔交易`
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      meta={nav.index >= 0 ? `${nav.index + 1} / ${nav.total}` : undefined}
      plain
      description={t`这笔交易的 K 线：买卖点、持有区间与成交价线。← → 切上一笔、下一笔（跟交易列表的排序一致），Esc 关闭。`}
      width={880}
      // 高度定死（矮的视口里收到视口高）：切上一笔 / 下一笔时 A 股标注、「前面只有 N 根」这几行有的有、有的没有，
      // 高度跟着变的话对话框会上下跳、底栏的按钮跟着挪（重接 #2853 第 1 轮截图看到的）；多出、少掉的高度都由 K 线那块吸收。
      // 600 是起步值：第 1 轮截图里内容最多的一笔（有标注、有提示）对话框约 580 高、K 线 340 高，留一点余量。
      height={600}
      className="kc-trade-kline"
      finalFocus={() => finalFocus() ?? true}
      footer={
        <>
          <Button
            size="sm"
            aria-disabled={nav.prev === null}
            title={t`上一笔（${hotkeyText('tradeKline.prev')}）`}
            onClick={() => go('prev')}
          >
            <ChevronLeft aria-hidden />
            {t`上一笔`}
          </Button>
          <Button
            size="sm"
            aria-disabled={nav.next === null}
            title={t`下一笔（${hotkeyText('tradeKline.next')}）`}
            onClick={() => go('next')}
          >
            {t`下一笔`}
            <ChevronRight aria-hidden />
          </Button>
          <span className="kc-trade-kline-note" role="status" data-tone={note?.tone}>
            {note?.text}
          </span>
          <Button size="sm" disabled={!span} onClick={openInChart}>
            {t`在图表里打开`}
          </Button>
        </>
      }
    >
      <Body
        key={current}
        run={run}
        result={result}
        trade={trade}
        span={span}
        zone={zone}
        origin={origin}
        onKeyDown={onKeyDown}
      />
    </ConsoleDialog>
  )
}

function Body({
  run,
  result,
  trade,
  span,
  zone,
  origin,
  onKeyDown,
}: {
  run: StrategyRun
  result: BacktestResult
  trade: BacktestTrade | null
  span: TradeSpan | null
  zone: ReturnType<typeof useDisplayZone>
  origin: DialogOrigin
  onKeyDown: (event: KeyboardEvent) => void
}) {
  const { t } = useLingui()
  const signalText = useSignalText(run)
  const box = useRef<HTMLDivElement>(null)
  // ← → 在整个弹层里都算（焦点多半在底栏的按钮上，不在这一块里）：挂在对话框本体上。
  const onKey = useEffectEvent((event: KeyboardEvent) => onKeyDown(event))
  useEffect(() => {
    const content = box.current?.closest<HTMLElement>('[data-slot="dialog-content"]')
    if (!content) return
    content.addEventListener('keydown', onKey)
    return () => content.removeEventListener('keydown', onKey)
  }, [])
  // 从点的那一行升起：对话框靠 translate 居中（视口正中），尺寸不受入场的 scale 影响，所以按 offset 尺寸算它的左上角。
  useLayoutEffect(() => {
    const content = box.current?.closest<HTMLElement>('[data-slot="dialog-content"]')
    if (!content || !origin) return
    const left = (window.innerWidth - content.offsetWidth) / 2
    const top = (window.innerHeight - content.offsetHeight) / 2
    content.style.transformOrigin = `${Math.round(origin.x - left)}px ${Math.round(origin.y - top)}px`
    // 切交易时 Body 重挂（key）会再定一次：那时已经开着，入场动画早放完了，改了也看不出。
    // oxlint-disable-next-line react/exhaustive-deps
  }, [])
  const bars = run.bars ?? null
  const precision = useMemo(() => (bars && bars.length > 0 ? inferPrecision(bars) : 2), [bars])
  const price = (value: number) => value.toFixed(precision)
  const ex: Pick<Excursion, 'mfe' | 'mae'> | null =
    trade && span && bars ? excursionFor(run.origin, trade, span, bars) : null
  const ashare: AshareMarks | null =
    trade && span && bars ? ashareMarks(trade, span, bars, run.constraints, run.tickSize, result.blocks) : null
  const plot = useMemo<TradeKlinePlot | null>(() => {
    if (!trade || !span || !bars) return null
    const range = tradeWindow(span, bars.length)
    const shift = (index: number) => index - range.from
    const long = trade.side === 'long'
    const buy = t`买`
    const sell = t`卖`
    const markers: PlotMarker[] = [
      {
        id: 'entry',
        time: bars[span.entry]!.time,
        position: long ? 'belowBar' : 'aboveBar',
        shape: long ? 'arrowUp' : 'arrowDown',
        tone: long ? 'up' : 'down',
        // 箭头上只写买卖（涨停日加一句）：价在价格轴的标签上，写在箭头旁边会压到相邻的 K 线和成交价线（第 2 轮截图看到的）。
        text: ashare?.limitUpEntry ? t`${buy} · 涨停日` : long ? buy : sell,
        tooltip: `${long ? buy : sell} ${price(trade.entryPrice)}`,
      },
    ]
    if (!span.open && trade.exitPrice !== null)
      markers.push({
        id: 'exit',
        time: bars[span.exit]!.time,
        position: long ? 'aboveBar' : 'belowBar',
        shape: long ? 'arrowDown' : 'arrowUp',
        tone: long ? 'down' : 'up',
        text: ashare?.limitDownExit ? t`${sell} · 跌停日` : long ? sell : buy,
        tooltip: `${long ? sell : buy} ${price(trade.exitPrice)}`,
      })
    for (const [index, block] of (ashare?.blocked ?? []).entries())
      markers.push({
        id: `block-${index}`,
        time: bars[block.bar]!.time,
        position: 'aboveBar',
        shape: 'circle',
        size: 0.6,
        tone: 'muted',
        text: block.reason === 't1' ? 'T+1' : t`跌停`,
        tooltip:
          block.reason === 't1' ? t`T+1：当天买入的不能卖，这一根没卖成` : t`跌停卖不出：这一根没卖成，顺延到下一根`,
      })
    return {
      bars: bars.slice(range.from, range.to + 1),
      side: trade.side,
      markers,
      marks: {
        entry: shift(span.entry),
        exit: shift(span.exit),
        entryPrice: trade.entryPrice,
        exitPrice: span.open ? null : trade.exitPrice,
        profit: trade.pnl >= 0,
        t1: ashare?.t1 ? { from: shift(ashare.t1.from), to: shift(ashare.t1.to) } : null,
        texts: { t1: t`T+1 当天不能卖`, entry: long ? buy : sell, exit: long ? sell : buy },
      },
    }
    // ex、ashare、price 都由 trade、span、bars 推出来
    // oxlint-disable-next-line react/exhaustive-deps
  }, [trade, span, bars, precision, t])

  if (!trade)
    return (
      <div ref={box} className="kc-trade-kline-body">
        <p className="kc-trade-kline-empty">{t`这笔交易不在了：回测重跑过，交易列表已经换了一份。`}</p>
      </div>
    )
  if (!span || !bars || !plot || !ex)
    return (
      <div ref={box} className="kc-trade-kline-body">
        <p className="kc-trade-kline-empty">
          {t`这笔交易的 K 线对不上：图上的 K 线在回测之后变了（换了周期或品种），等图上的策略重跑完再看。`}
        </p>
      </div>
    )
  const long = trade.side === 'long'
  const ret = tradeReturn(trade)
  const range = tradeWindow(span, bars.length)
  // 根数、交易日数用复数写法（英文 1 bar / 2 bars）。
  // 周线、月线没有交易日数（tradeSpan 的 days 为 null），只写根数。
  const count = span.bars === 0 ? t`不足 1 根` : plural(span.bars, { other: '# 根' })
  const held = span.days === null ? count : t`${count} · ${plural(span.days, { other: '# 个交易日' })}`
  // 交易日（北京时间）的月-日；进出场时刻日线只写交易日、日内写到分（tradeTimeText）。
  const day = (time: number) => tradeTimeText(time, false, () => '').slice(5, 10)
  const when = (time: number) =>
    tradeTimeText(time, showsClock(run.cadence), (at) => formatDateTime(at, zone).slice(0, 16))
  // 信号名：内置示例写译名，用户起的原样加引号（#3028 评审，原来中文界面里写着 Limit-up）
  const entrySignal = signalText(trade.signal)
  const exitIndex = exitSignalIndex(trade)
  const exitSignal = exitIndex === null ? null : signalText(exitIndex)
  const blockedLimit = ashare?.blocked.filter((block) => block.reason === 'limit-down').length ?? 0
  const blockedT1 = ashare?.blocked.filter((block) => block.reason === 't1').length ?? 0
  return (
    <div ref={box} className="kc-trade-kline-body">
      <dl className="kc-trade-kline-head" aria-label={t`这笔交易`}>
        <div data-item="side">
          <dt>{t`方向`}</dt>
          <dd data-tone={long ? 'up' : 'down'}>{long ? t`多` : t`空`}</dd>
        </div>
        <div data-item="prices">
          <dt>{t`开 → 平`}</dt>
          <dd>
            {price(trade.entryPrice)} → {span.open || trade.exitPrice === null ? t`未平` : price(trade.exitPrice)}
          </dd>
        </div>
        <div data-item="held">
          <dt>{span.open ? t`持有（未平）` : t`持有`}</dt>
          <dd>{held}</dd>
        </div>
        <div data-item="return">
          <dt>{span.open ? t`浮动收益` : t`收益`}</dt>
          <dd data-tone={toneOf(trade.pnl)}>
            {moneyText(trade.pnl)} <small>{percentText(ret)}</small>
          </dd>
        </div>
        <div data-item="mfe">
          <dt title={t`持仓期间最有利时离进场价多远（最大有利偏移）`}>MFE</dt>
          <dd data-tone={toneOf(ex.mfe)}>{percentText(ex.mfe)}</dd>
        </div>
        <div data-item="mae">
          <dt title={t`持仓期间最不利时离进场价多远（最大不利偏移）`}>MAE</dt>
          <dd data-tone={toneOf(ex.mae)}>{percentText(ex.mae)}</dd>
        </div>
      </dl>
      <p className="kc-trade-kline-when">
        {t`进场 ${when(trade.entryTime)}（信号：${entrySignal}）`}
        {' → '}
        {span.open || trade.exitTime === null
          ? t`未平，按最后一根收盘计`
          : exitSignal === null
            ? t`出场 ${when(trade.exitTime)}`
            : t`出场 ${when(trade.exitTime)}（信号：${exitSignal}）`}
      </p>
      {ashare && (
        <ul className="kc-trade-kline-tags" aria-label={t`A 股标注`}>
          {ashare.t1 && <li data-tag="t1">{t`T+1：${day(trade.entryTime)} 买入的当天不能卖`}</li>}
          {ashare.limitUpEntry && (
            <li data-tag="limit-up" data-tone="up">
              {t`涨停日买入：买入那天收在涨停价`}
            </li>
          )}
          {ashare.limitDownExit && (
            <li data-tag="limit-down" data-tone="down">
              {t`跌停日卖出：卖出那天收在跌停价`}
            </li>
          )}
          {blockedLimit > 0 && <li data-tag="blocked-limit">{t`跌停卖不出，顺延 ${blockedLimit} 根`}</li>}
          {blockedT1 > 0 && <li data-tag="blocked-t1">{t`T+1 挡住卖出 ${blockedT1} 次`}</li>}
          {run.constraints?.kind === 'applied' && run.constraints.adjusted && (
            <li data-tag="adjusted">{t`图上是复权价，涨跌停判定会偏`}</li>
          )}
        </ul>
      )}
      <TradeKline plot={plot} zone={zone} label={t`第 ${trade.id + 1} 笔交易的 K 线`} />
      {(range.clipped.before || (range.clipped.after && !span.open)) && (
        <p className="kc-trade-kline-clip">
          {range.clipped.before && t`这笔在回测开头附近进场，前面只有 ${span.entry - range.from} 根。`}
          {range.clipped.after && !span.open && t`这笔在回测末尾附近出场，后面只有 ${range.to - span.exit} 根。`}
        </p>
      )}
    </div>
  )
}
