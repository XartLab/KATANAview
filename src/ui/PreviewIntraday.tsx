// SPDX-License-Identifier: AGPL-3.0-only
import { useId, useRef, useState, type PointerEvent } from 'react'
import { useBoxWidth } from './use-box-width'

// 个股预览的分时图（#2985）：昨收虚线做基准、价格轴围绕它上下对称（上沿写最高价与涨幅、下沿写最低价与跌幅），价格线下到基准之间
// 涨的一段铺淡涨色、跌的一段铺淡跌色；均价线一根琥珀色；底下四分之一是每分钟的量柱（按前一分钟涨跌着色）。横轴固定一天、午休已由调用方压掉，
// 线只画到现在，右边留白。悬停出竖线与读数（时刻、价、涨跌幅、均价、量）。
// 样子参照 TSP 的个股分时（tick-stock-panel，MIT，读取提交 2fcd397，frontend/src/components/EChartsIntraday.tsx：昨收基线、均价线（琥珀）、量柱、涨跌停线；
// 2026-12-22 读，只取口径不抄代码），按我们的 token 画。
// KatanaUI 的 Sparkline 能画昨收基线与压缩午休（sessions），但只有一条线、没有均价线与按分钟着色的量柱、没有对称纵轴，所以先放在应用适配层；
// 应搬去 KatanaUI（跟 Sparkline、MiniIntraday 并排，见 #2985 的 PR「应搬到 KatanaUI 的件」）。

export type PreviewIntradayMinute = {
  readonly time: number
  /** 这一分钟在横轴上的起点（0 到 1）。 */
  readonly x: number
  readonly close: number
  readonly avg: number | null
  readonly volume: number
  readonly up: boolean
}

export type PreviewIntradayProps = {
  minutes: readonly PreviewIntradayMinute[]
  /** 一分钟占横轴多宽（0 到 1）。 */
  step: number
  /** 纵轴：基准（昨收）与上下沿（围绕基准对称）。 */
  /** 昨收；数据源没给是 null：不画基准线、不分涨跌色、不写百分比。 */
  base: number | null
  low: number
  high: number
  /** 横轴刻度（0 到 1 的位置与字）。 */
  ticks: readonly { at: number; text: string }[]
  /** 整块高（像素，含刻度行）。 */
  height: number
  /** 读屏名（整句）。 */
  label: string
  format: {
    price: (value: number) => string
    /** 相对基准的涨跌幅（已带正负号与 %）。 */
    percent: (value: number) => string
    volume: (value: number) => string
    time: (time: number) => string
  }
  /** 读数里的名字（调用方按界面语言写）。 */
  names: { price: string; avg: string; volume: string }
}

/** 刻度行高（像素）。 */
const TICK_H = 16
/** 量柱区占图高的比例、与价格区之间的空隙（像素）：我们定的，量能看清又不抢价格线。 */
const VOLUME_SHARE = 0.22
const GAP = 6
/** 价格区上下各留一条写上下沿价格的带（像素）：线不压字。 */
const BAND = 14

export function PreviewIntraday({
  minutes,
  step,
  base,
  low,
  high,
  ticks,
  height,
  label,
  format,
  names,
}: PreviewIntradayProps) {
  const box = useRef<HTMLDivElement>(null)
  const width = useBoxWidth(box, 480)
  const [hover, setHover] = useState<number | null>(null)
  const plot = height - TICK_H
  const volumeH = Math.round(plot * VOLUME_SHARE)
  const priceH = plot - volumeH - GAP
  const y = (price: number) => BAND + ((high - price) / (high - low || 1)) * (priceH - BAND * 2)
  const x = (minute: PreviewIntradayMinute) => (minute.x + step / 2) * width
  const baseY = base === null ? null : y(base)
  const line = minutes.map((minute) => `${x(minute).toFixed(1)},${y(minute.close).toFixed(1)}`).join(' ')
  const avg = minutes
    .filter((minute) => minute.avg !== null)
    .map((minute) => `${x(minute).toFixed(1)},${y(minute.avg!).toFixed(1)}`)
    .join(' ')
  const first = minutes[0]
  const last = minutes.at(-1)
  const area =
    baseY !== null && first && last
      ? `M${x(first).toFixed(1)},${baseY.toFixed(1)} L${line} L${x(last).toFixed(1)},${baseY.toFixed(1)}Z`
      : ''
  const maxVolume = Math.max(0, ...minutes.map((minute) => minute.volume))
  const barW = Math.max(1, step * width * 0.62)
  // clipPath 的 id：useId 里的符号在 url(#…) 里要转义，去掉。
  const id = `kc-pi-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    if (minutes.length === 0) return
    const left = event.currentTarget.getBoundingClientRect().left
    const at = (event.clientX - left) / width
    let best = 0
    for (let index = 1; index < minutes.length; index += 1)
      if (Math.abs(minutes[index].x + step / 2 - at) < Math.abs(minutes[best].x + step / 2 - at)) best = index
    setHover(best)
  }
  const shown = hover === null ? null : (minutes[hover] ?? null)

  return (
    <div className="kc-pv-intraday" ref={box} style={{ height }}>
      <svg
        width={width}
        height={plot}
        role="img"
        aria-label={label}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {baseY !== null && (
          <defs>
            <clipPath id={`${id}-above`}>
              <rect x={0} y={0} width={width} height={Math.max(0, baseY)} />
            </clipPath>
            <clipPath id={`${id}-below`}>
              <rect x={0} y={baseY} width={width} height={Math.max(0, priceH - baseY)} />
            </clipPath>
          </defs>
        )}
        {ticks.map((tick) => (
          <line key={tick.at} className="kc-pv-grid" x1={tick.at * width} x2={tick.at * width} y1={0} y2={plot} />
        ))}
        <line className="kc-pv-grid" x1={0} x2={width} y1={0.5} y2={0.5} />
        <line className="kc-pv-grid" x1={0} x2={width} y1={priceH - 0.5} y2={priceH - 0.5} />
        {baseY !== null && <line className="kc-pv-base" x1={0} x2={width} y1={baseY} y2={baseY} />}
        {area && (
          <>
            <path className="kc-pv-area is-up" d={area} clipPath={`url(#${id}-above)`} />
            <path className="kc-pv-area is-down" d={area} clipPath={`url(#${id}-below)`} />
          </>
        )}
        {minutes.length > 1 && <polyline className="kc-pv-line" points={line} />}
        {avg && minutes.length > 1 && <polyline className="kc-pv-avg" points={avg} />}
        {last && <circle className="kc-pv-dot" cx={x(last)} cy={y(last.close)} r={2.5} />}
        <g transform={`translate(0 ${priceH + GAP})`}>
          {maxVolume > 0 &&
            minutes.map((minute) => {
              const h = Math.max(1, (minute.volume / maxVolume) * volumeH)
              return (
                <rect
                  key={minute.time}
                  className={`kc-pv-vol ${minute.up ? 'is-up' : 'is-down'}`}
                  x={x(minute) - barW / 2}
                  y={volumeH - h}
                  width={barW}
                  height={h}
                />
              )
            })}
        </g>
        {shown && <line className="kc-pv-cross" x1={x(shown)} x2={x(shown)} y1={0} y2={plot} />}
        {shown && <circle className="kc-pv-dot is-hover" cx={x(shown)} cy={y(shown.close)} r={3} />}
      </svg>
      <span className={`kc-pv-edge is-top${base === null ? '' : ' is-up'}`}>
        <b>{format.price(high)}</b>
        <span>{format.percent(high)}</span>
      </span>
      <span className={`kc-pv-edge is-bottom${base === null ? '' : ' is-down'}`} style={{ top: priceH - BAND }}>
        <b>{format.price(low)}</b>
        <span>{format.percent(low)}</span>
      </span>
      <div className="kc-pv-ticks" aria-hidden>
        {ticks.map((tick, index) => (
          <span
            key={tick.at}
            style={{ left: `${tick.at * 100}%` }}
            data-edge={index === 0 ? 'start' : index === ticks.length - 1 ? 'end' : undefined}
          >
            {tick.text}
          </span>
        ))}
      </div>
      {shown && (
        <div
          className="kc-pv-readout"
          style={x(shown) > width / 2 ? { left: 8 } : { right: 8 }}
          data-testid="pv-intraday-readout"
        >
          <span className="kc-pv-readout-time">{format.time(shown.time)}</span>
          <span>
            {names.price}
            <b className={base === null || shown.close === base ? undefined : shown.close > base ? 'is-up' : 'is-down'}>
              {format.price(shown.close)} {format.percent(shown.close)}
            </b>
          </span>
          {shown.avg !== null && (
            <span>
              {names.avg}
              <b>{format.price(shown.avg)}</b>
            </span>
          )}
          <span>
            {names.volume}
            <b>{format.volume(shown.volume)}</b>
          </span>
        </div>
      )}
    </div>
  )
}
