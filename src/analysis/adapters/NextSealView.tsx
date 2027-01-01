// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { Segmented } from '../../ui/Segmented'
import { placeLabels } from '../board-quadrant-model'
import { formatValue } from '../format'
import {
  chanceOf,
  COLUMNS,
  cornerAt,
  gainsOf,
  gainText,
  counted,
  inside,
  pastOf,
  rateOf,
  RATIOS,
  ROWS,
  spotOf,
  TIMES,
  type Gain,
  type NextStock,
  type SealPick,
} from '../next-seal-model'
import { useRelated } from './board-focus'
import { PulledNumber } from './PulledNumber'
import { StockMark } from './ThemeIcon'
import { useSize } from './use-size'
import { labelWidth } from './label-width'
import '../../styles/board-rotation.css'
import '../../styles/next-seal.css'
import { hoverProps } from '../../ui/hover-props'

// 「明日连板概率」（#3124）：横着是几点封的，竖着是封单占流通多少；拖框的角，图、名单和过去一年的比例一起变。
// 搬自 XartLab/design-pipeline examples/a-share-board 的「盘后 · 明天轮到谁」，板块换成票，次数换成一年的涨停池。
// 框一格一格地跳（比例是按格数的），拖的时候只改件里的，松手才写回参数；数据刷新直接换，不加装饰动效。

export type NextSealProps = {
  stocks: readonly NextStock[]
  empty: ReactNode
  /** 看的是哪天封的票（YYYY-MM-DD）。 */
  day: string
  /** 能不能回头看上一个交易日：那天是哪天；没有就 null。 */
  before: string | null
  /** 正在看上一个交易日的：已经知道接上没有。 */
  known: boolean
  onKnown?: (known: boolean) => void
  /** 今天还没收盘：封单还会变，接上没有也不是定论。 */
  open: boolean
  pick: SealPick
  onPick?: (pick: SealPick) => void
  onStock?: (symbol: string) => void
}

/** 格子到多宽才把名单摆在右边。 */
const WIDE_MIN = 760
/** 图四周留给刻度和比例的地方（px），跟 next-seal.css 的 .kc-ns-plot 一致。 */
const EDGE = { left: 40, right: 38, top: 34, bottom: 18 }
/** 一列多宽才写得下「9:35」「23%」。 */
const TEXT_W = 32
/** 一行多高才写得下一个数。 */
const TEXT_H = 14
/** 比例条画满是多少。 */
const FULL = 0.6
const clock = (minute: number) => `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`
const percent = (value: number, digits: 0 | 1 = 0) => formatValue(value, 'percent', { digits, signed: false }).text
/** 0.25% 这种写全，1% 不写成 1.00%。 */
const edgeText = (ratio: number) => `${Number((ratio * 100).toFixed(2))}%`

const signed = (value: number) => formatValue(value, 'percent', { digits: 1, signed: true }).text

/** 一条：第二天收盘跌 5% 以上、跌（含平）、涨、涨 5% 以上各占几成；右边是开盘、收盘平均涨跌。 */
function GainRow({ name, gain, main }: { name: string; gain: Gain; main?: boolean }) {
  const { t } = useLingui()
  const text = gainText(gain)
  const labels = [t`跌 5% 以上`, t`跌或平`, t`涨`, t`涨 5% 以上`]
  return (
    <div className="kc-ns-row" data-main={main || undefined}>
      <span>{name}</span>
      <div
        role="img"
        aria-label={
          text === null
            ? t`样本太少`
            : text.shares.map((share, index) => `${labels[index]} ${percent(share)}`).join(' · ')
        }
      >
        {text?.shares.map((share, index) => (
          <i key={index} data-move={index} title={`${labels[index]} ${percent(share)}`} style={{ flexGrow: share }}>
            {share >= 0.08 && percent(share)}
          </i>
        ))}
      </div>
      <span>{text === null ? '—' : t`开 ${signed(text.open)} · 收 ${signed(text.close)}`}</span>
    </div>
  )
}

export function NextSealView(props: NextSealProps) {
  const { t } = useLingui()
  const { stocks } = props
  const related = useRelated()
  const [body, bodySize] = useSize<HTMLDivElement>()
  const [chart, size] = useSize<HTMLDivElement>()
  const [drag, setDrag] = useState<Pick<SealPick, 'until' | 'least'> | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const pulling = useRef<'both' | 'until' | 'least' | null>(null)
  const pick = useMemo(() => (drag ? { ...props.pick, ...drag } : props.pick), [props.pick, drag])
  const past = useMemo(() => pastOf(pick), [pick])
  const gains = useMemo(() => gainsOf(pick), [pick])
  const heat = useMemo(
    () =>
      Array.from({ length: ROWS * COLUMNS }, (_, index) => {
        const [row, column] = [Math.floor(index / COLUMNS), index % COLUMNS]
        return {
          row,
          column,
          chance: chanceOf({
            tier: pick.tier || 1,
            minute: column === 0 ? 0 : TIMES[column - 1]!,
            ratio: RATIOS[row]!,
            wide: false,
          }),
        }
      }),
    [pick.tier],
  )

  if (stocks.length === 0) return <p className="kc-ns-empty">{props.empty}</p>

  const width = Math.max(0, size.width - EDGE.left - EDGE.right)
  const height = Math.max(0, size.height - EDGE.top - EDGE.bottom)
  const [cellW, cellH] = [width / COLUMNS, height / ROWS]
  const wide = bodySize.width >= WIDE_MIN
  const picked = related.first(
    stocks.filter((stock) => inside(stock, pick)),
    (stock) => stock.code,
  )
  const again = picked.filter((stock) => stock.again).length
  const missed = gainText(gains.miss)
  const [boxRate, allRate] = [rateOf(past.box), rateOf(past.all)]
  const dots = stocks.map((stock, index) => {
    const spot = spotOf(stock)
    return { stock, index, x: spot.x * width, y: (1 - spot.y) * height, on: inside(stock, pick) }
  })
  const corner = { x: (pick.until + 1) * cellW, y: height - pick.least * cellH }
  // 指着的先挂名字，再挂框里的（估得高的在前）；框外的不挂。
  const labels = placeLabels(
    [...dots]
      .sort(
        (a, b) =>
          Number(b.stock.code === hover) - Number(a.stock.code === hover) ||
          Number(b.on) - Number(a.on) ||
          Number(related.dim(a.stock.code)) - Number(related.dim(b.stock.code)) ||
          a.index - b.index,
      )
      .map(({ index, x, y, stock }) => ({ index, x, y, width: labelWidth(stock.name) + 2 })),
    { width, height },
    { ...corner, half: 8 },
  ).filter(({ index }) => dots[index]!.on || dots[index]!.stock.code === hover)

  const pull = (event: PointerEvent<HTMLElement>) => {
    const plot = event.currentTarget.closest('.kc-ns-plot')
    if (!plot || pulling.current === null) return
    const box = plot.getBoundingClientRect()
    const next = cornerAt(
      (event.clientX - box.left) / Math.max(1, box.width),
      1 - (event.clientY - box.top) / Math.max(1, box.height),
    )
    setDrag({
      until: pulling.current === 'least' ? pick.until : next.until,
      least: pulling.current === 'until' ? pick.least : next.least,
    })
  }
  const start = (which: 'both' | 'until' | 'least') => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    event.stopPropagation()
    pulling.current = which
    event.currentTarget.setPointerCapture?.(event.pointerId)
    pull(event)
  }
  const settle = () => {
    if (pulling.current === null) return
    pulling.current = null
    if (drag) props.onPick?.({ ...props.pick, ...drag })
    setDrag(null)
  }
  const handlers = (which: 'both' | 'until' | 'least') => ({
    onPointerDown: start(which),
    onPointerMove: pull,
    onPointerUp: settle,
    onPointerCancel: settle,
  })
  const onKey = (key: 'until' | 'least', low: number, high: number) => (event: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key]
    const next = step !== undefined ? pick[key] + step : event.key === 'Home' ? low : event.key === 'End' ? high : null
    if (next === null) return
    event.preventDefault()
    props.onPick?.({ ...props.pick, [key]: Math.min(high, Math.max(low, next)) })
  }
  /** 比的是同样几板的全部，不是所有涨停。 */
  const allOf = { 0: t`全部涨停`, 1: t`全部首板`, 2: t`全部 2 板`, 3: t`全部 3 板以上` }
  const untilText = clock(TIMES[pick.until] ?? 900)
  const leastText = edgeText(RATIOS[pick.least]!)
  // 挤不下就隔着写，不叠在一起。
  const every = Math.max(1, Math.ceil(TEXT_W / Math.max(1, cellW)))
  const everyRow = Math.max(1, Math.ceil(TEXT_H / Math.max(1, cellH)))

  return (
    <div className="kc-ns" data-testid="next-seal">
      <div className="kc-br-bar">
        <Segmented
          label={t`几板`}
          value={String(pick.tier)}
          options={[
            ['0', t`全部`],
            ['1', t`首板`],
            ['2', t`2 板`],
            ['3', t`3 板以上`],
          ]}
          onValue={(value) => props.onPick?.({ ...props.pick, tier: Number(value) as SealPick['tier'] })}
        />
        <button
          type="button"
          className="kc-ns-chip"
          aria-pressed={pick.auction}
          title={t`集合竞价（9:25）就封住的个股，多半买不到`}
          onClick={() => props.onPick?.({ ...props.pick, auction: !pick.auction })}
        >{t`含竞价涨停`}</button>
        <button
          type="button"
          className="kc-ns-chip"
          aria-pressed={pick.wide}
          title={t`创业板、科创板的涨停幅度是 20%，次日再涨停的少得多`}
          onClick={() => props.onPick?.({ ...props.pick, wide: !pick.wide })}
        >{t`含 20% 涨停`}</button>
        <span className="kc-br-spacer" />
        {props.before !== null && (
          <button
            type="button"
            className="kc-ns-chip"
            aria-pressed={props.known}
            onClick={() => props.onKnown?.(!props.known)}
          >{t`验证 ${props.before.slice(5)} 的预估`}</button>
        )}
      </div>
      <p className="kc-ns-say" data-testid="next-seal-say">
        <b>{props.day.slice(5)}</b>
        <span>
          {t`${untilText} 前封板、封单占流通盘 ${leastText} 以上的有`}{' '}
          <strong>
            <PulledNumber text={String(picked.length)} value={picked.length} pulled={drag !== null} />
          </strong>{' '}
          {t`只`}
        </span>
        <span>
          {t`过去一年同类 ${past.box.count} 次，次日再涨停`}{' '}
          <strong data-hot>
            {boxRate === null ? '—' : <PulledNumber text={percent(boxRate)} value={boxRate} pulled={drag !== null} />}
          </strong>
          {allRate !== null && t`（${allOf[pick.tier]} ${percent(allRate)}）`}
        </span>
        {props.known && (
          <span>
            {props.open ? t`目前已再涨停` : t`实际再涨停`} <strong data-hot>{`${again} / ${picked.length}`}</strong>
          </span>
        )}
      </p>
      <div className="kc-ns-gain" data-testid="next-seal-gain">
        <p>
          {missed === null ? (
            <span>{t`没再涨停的只有 ${gains.miss.known} 次，样本太少，不算平均盈亏`}</span>
          ) : (
            <>
              <span>
                {t`没再涨停的，次日收盘平均`}{' '}
                <strong data-down={missed.close < 0 || undefined} data-hot={missed.close > 0 || undefined}>
                  <PulledNumber text={signed(missed.close)} value={missed.close} pulled={drag !== null} />
                </strong>
              </span>
              <span>
                {t`其中跌 5% 以上的占`}{' '}
                <strong data-down>
                  <PulledNumber text={percent(missed.shares[0]!)} value={missed.shares[0]!} pulled={drag !== null} />
                </strong>
              </span>
            </>
          )}
        </p>
        <GainRow name={t`框内`} gain={gains.box} main />
        <GainRow name={t`全部`} gain={gains.all} />
      </div>
      <div className="kc-ns-body" data-wide={wide || undefined} ref={body}>
        <div className="kc-ns-chart" ref={chart}>
          {width > 0 && height > 0 && (
            <>
              <svg width={size.width} height={size.height}>
                <g transform={`translate(${EDGE.left} ${EDGE.top})`}>
                  {heat.map(({ row, column, chance }) => (
                    <rect
                      key={`${row}-${column}`}
                      className="kc-ns-heat"
                      x={column * cellW}
                      y={height - (row + 1) * cellH}
                      width={cellW}
                      height={cellH}
                      opacity={Math.min(0.5, chance * 0.6)}
                    />
                  ))}
                  <path className="kc-ns-line" d={`M${cellW} 0V${height}`} />
                  {past.columns.map((tally, column) => {
                    const rate = rateOf(tally)
                    const on = column === 0 ? pick.auction : column <= pick.until
                    const x = (column + 0.5) * cellW
                    return (
                      <g key={column} data-on={on || undefined}>
                        {rate !== null && (
                          <rect
                            className="kc-ns-bar"
                            x={column * cellW + 2}
                            width={Math.max(1, cellW - 4)}
                            y={-4 - Math.min(1, rate / FULL) * 14}
                            height={Math.min(1, rate / FULL) * 14}
                          />
                        )}
                        {column % every === 0 && (
                          <>
                            <text x={x} y={-22} textAnchor="middle">
                              {rate === null ? '—' : percent(rate)}
                            </text>
                            <text x={column * cellW} y={height + 14} textAnchor={column === 0 ? 'start' : 'middle'}>
                              {column === 0 ? t`竞价` : clock(TIMES[column - 1]!)}
                            </text>
                          </>
                        )}
                      </g>
                    )
                  })}
                  {past.rows.map((tally, row) => {
                    const rate = rateOf(tally)
                    return (
                      <g key={row} data-on={row >= pick.least || undefined}>
                        {row % everyRow === 0 && (
                          <>
                            <text x={-4} y={height - row * cellH + 4} textAnchor="end">
                              {edgeText(RATIOS[row]!)}
                            </text>
                            <text x={width + 34} y={height - (row + 0.5) * cellH + 4} textAnchor="end">
                              {rate === null ? '—' : percent(rate)}
                            </text>
                          </>
                        )}
                      </g>
                    )
                  })}
                </g>
              </svg>
              <div className="kc-ns-plot" {...handlers('both')}>
                <span
                  className="kc-ns-box"
                  style={{
                    left: pick.auction ? 0 : cellW,
                    width: corner.x - (pick.auction ? 0 : cellW),
                    height: corner.y,
                  }}
                />
                <span
                  className="kc-ns-grip"
                  data-axis="x"
                  role="slider"
                  tabIndex={0}
                  aria-label={t`最晚封板时刻`}
                  aria-valuemin={1}
                  aria-valuemax={COLUMNS - 1}
                  aria-valuenow={pick.until}
                  aria-valuetext={untilText}
                  style={{ left: corner.x, height: corner.y }}
                  onKeyDown={onKey('until', 1, COLUMNS - 1)}
                  {...handlers('until')}
                />
                <span
                  className="kc-ns-grip"
                  data-axis="y"
                  role="slider"
                  tabIndex={0}
                  aria-label={t`封单占流通盘至少`}
                  aria-valuemin={0}
                  aria-valuemax={ROWS - 1}
                  aria-valuenow={pick.least}
                  aria-valuetext={leastText}
                  style={{ top: corner.y, width: corner.x }}
                  onKeyDown={onKey('least', 0, ROWS - 1)}
                  {...handlers('least')}
                />
                <span className="kc-ns-grip" data-axis="both" style={{ left: corner.x, top: corner.y }} />
                {dots.map(({ stock, x, y, on }) => (
                  <button
                    key={stock.code}
                    type="button"
                    tabIndex={-1}
                    {...related.mark(stock.code)}
                    className="kc-ns-dot"
                    aria-label={stock.name}
                    data-on={on || undefined}
                    data-out={!counted(stock, pick) || undefined}
                    data-miss={stock.again === false || undefined}
                    data-hover={stock.code === hover || undefined}
                    style={{ left: x, top: y }}
                    onPointerDown={(event) => event.stopPropagation()}
                    {...hoverProps(
                      () => setHover(stock.code),
                      () => setHover(null),
                    )}
                    onClick={() => props.onStock?.(stock.code)}
                  />
                ))}
                {labels.map(({ index, left, top }) => (
                  <span key={index} {...related.mark(stocks[index]!.code)} className="kc-ns-name" style={{ left, top }}>
                    {stocks[index]!.name}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="kc-ns-list">
          {wide && (
            <p>
              <span>{t`框内个股`}</span>
              <span />
              <span>{t`几板`}</span>
              <span>{t`首封`}</span>
              <span>{t`封单`}</span>
              <span>{props.known ? t`预估 · 结果` : t`预估`}</span>
            </p>
          )}
          {picked.length === 0 && <span className="kc-ns-none">{t`框内没有个股，把框角往右下拖`}</span>}
          {picked.map((stock) => (
            <button
              key={stock.code}
              type="button"
              {...related.mark(stock.code)}
              className="kc-ns-item"
              title={[stock.name, ...stock.topics].join(' · ')}
              data-hover={stock.code === hover || undefined}
              {...hoverProps(
                () => setHover(stock.code),
                () => setHover(null),
              )}
              onClick={() => props.onStock?.(stock.code)}
            >
              <b className="kc-marked">
                <StockMark symbol={stock.code} size={14} theme={stock.topics[0]} />
                {stock.name}
              </b>
              <u>{stock.topics[0]}</u>
              <span>{stock.tier}</span>
              <span>{clock(stock.minute)}</span>
              <span>{percent(stock.ratio, 1)}</span>
              <strong>
                {percent(stock.chance)}
                {stock.again !== null && (
                  <i data-miss={!stock.again || undefined} aria-label={stock.again ? t`已再涨停` : t`没再涨停`} />
                )}
              </strong>
            </button>
          ))}
        </div>
      </div>
      <p className="kc-ns-key">
        <span>{t`横轴：封板时刻`}</span>
        <span>{t`纵轴：封单占流通盘`}</span>
        <span>{t`底色越深，再涨停比例越高`}</span>
        <span>{t`上方、右侧：该列、该行的比例`}</span>
        {props.known && <span>{t`实心：已再涨停；空心：没有`}</span>}
        {props.open && <span>{props.known ? t`今天还没收盘，结果未定` : t`盘中封单还会变，收盘后再看更准`}</span>}
      </p>
    </div>
  )
}
