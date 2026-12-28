// SPDX-License-Identifier: AGPL-3.0-only
import { FILL_MARKER_HIT, type PaneInfo } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { PanelContext } from '../../kit/types'
import { dataWindowModel } from './data-window'
import { FloatingBox } from './FloatingBox'
import { FloatingDataWindow } from './FloatingDataWindow'
import { HOLD_MS, hoverCardModel, nearestLine, REST_MS, type LinePoint, type Point } from './hover-card'
import { HoverCard } from './HoverCard'
import { liveCharts } from '../live-charts'
import type { LegendValues } from '../LiveChart'

// 图上跟着光标的两样东西（取值与出处见 hover-card.ts）：
// - 浮动数据窗：左键在图上按住 HOLD_MS 就出现在光标下方，跟着光标走（按住拖图时也跟着），松开就收；设置 valuesTooltip 关掉它
//   （光标菜单里的「长按显示数值浮窗」，照 TradingView 的 Cursors 菜单）。拿着绘图工具时不出（按住是在画）。
// - 悬停卡：指针在指标的线上或图例的指标行上停 REST_MS 就弹出；换到别的线、别的行先收起再重新计时，离开就收。浮动数据窗出着时不弹。
// 指针事件挂在绘图区上（图例也在里面），只读不拦：引擎照样拿到拖动、十字线。
// 浮动数据窗只在绘图区（K 线与指标所在的格子）里长按才出：价格轴、时间轴上按住是拖动缩放，不挡。
// 按住时窗口失焦或指针被收走（切走窗口、系统手势），按松开处理，浮窗不留在图上。

type Target =
  | { kind: 'line'; layer: string; key: string; at: Point }
  | { kind: 'legend'; layer: string; key: string | null; at: Point }

const sameTarget = (a: Target | null, b: Target | null) =>
  a !== null && b !== null && a.kind === b.kind && a.layer === b.layer && a.key === b.key

/** 浮动数据窗离光标多远（右下）；悬停卡在线上时同样，在图例行上贴着行的下沿。 */
const CURSOR_GAP = { x: 16, y: 20 }
const ROW_GAP = { x: 0, y: 4 }

export function ChartHover({
  ctx,
  plot,
  values,
  live,
  panes,
  compares,
  armed,
  code,
}: {
  ctx: PanelContext
  /** 绘图区（.kc-chart-plot）：框相对它摆，指针事件挂在它上面。 */
  plot: HTMLElement | null
  values: LegendValues | null
  live: boolean
  panes: readonly PaneInfo[]
  compares: { colors: ReadonlyMap<string, string>; notes: ReadonlyMap<string, string> }
  /** 拿着绘图工具：按住是在画，不出浮动数据窗。 */
  armed: boolean
  /** 浮动数据窗顶上写的品种代码与周期。 */
  code: string | null
}) {
  const { settings, instance } = ctx
  const { t } = useLingui()
  /** 长按中光标的位置（相对绘图区）；没在长按是 null。 */
  const [held, setHeld] = useState<Point | null>(null)
  /** 悬停卡指着什么、停够了没有。 */
  const [card, setCard] = useState<{ target: Target; shown: boolean } | null>(null)
  const holdTimer = useRef<number | null>(null)
  const restTimer = useRef<number | null>(null)
  /** 按下了还没到 HOLD_MS：松开前光标挪到哪，长按出现时就摆在哪。 */
  const pressAt = useRef<Point | null>(null)

  const relative = (plotBox: DOMRect, event: PointerEvent): Point => ({
    x: event.clientX - plotBox.left,
    y: event.clientY - plotBox.top,
  })

  /** 指针下面的悬停卡目标：图例的指标行，或指标的线（主图 12px 内、副图里最近的一条）。 */
  const targetAt = (event: PointerEvent, plotBox: DOMRect): Target | null => {
    if (!live || settings.hideIndicators === true) return null
    const element = event.target instanceof Element ? event.target : null
    const row = element?.closest<HTMLElement>('[data-hover-layer]')
    if (row) {
      const box = row.getBoundingClientRect()
      return {
        kind: 'legend',
        layer: row.dataset.hoverLayer!,
        key: element?.closest<HTMLElement>('[data-hover-key]')?.dataset.hoverKey ?? null,
        at: { x: box.left - plotBox.left, y: box.bottom - plotBox.top },
      }
    }
    if (!element?.closest('.kc-live-chart')) return null
    const api = liveCharts.get(instance.id)
    if (!api) return null
    const chartBox = api.element.getBoundingClientRect()
    const x = event.clientX - chartBox.left
    const y = event.clientY - chartBox.top
    if (api.regionAt(x, y).kind !== 'plot') return null
    // 成交箭头有自己的悬停牌，不能再叠一张均线读数卡。
    const marker = api.hitAt(x, y)
    if (marker?.startsWith('mark:series:') || marker?.startsWith(FILL_MARKER_HIT)) return null
    const pane = panes.find((item) => !item.collapsed && y >= item.top && y < item.top + item.height)
    if (!pane) return null
    const index = Math.round(api.coordinateToLogical(x))
    const points: LinePoint[] = []
    for (const study of api.studyData()) {
      const top = panes.find((item) => item.id === study.pane)?.top
      if (top === undefined) continue
      for (const line of study.plots) {
        const value = line.values[index]
        if (value == null) continue
        const at = api.priceToCoordinate(value, study.pane)
        if (at !== null) points.push({ layer: study.id, key: line.key, pane: study.pane, y: top + at })
      }
    }
    const hit = nearestLine(points, pane.id, y, panes[0]?.id)
    return hit && { kind: 'line', layer: hit.layer, key: hit.key, at: relative(plotBox, event) }
  }

  const clearRest = () => {
    if (restTimer.current !== null) window.clearTimeout(restTimer.current)
    restTimer.current = null
  }

  const onMove = useEffectEvent((event: PointerEvent) => {
    if (!plot) return
    const plotBox = plot.getBoundingClientRect()
    if (pressAt.current) pressAt.current = relative(plotBox, event)
    if (held) {
      setHeld(relative(plotBox, event))
      return
    }
    if (event.buttons !== 0) return
    const target = targetAt(event, plotBox)
    if (!target) {
      clearRest()
      setCard(null)
      return
    }
    if (card && sameTarget(card.target, target)) {
      setCard({ target, shown: card.shown })
      return
    }
    clearRest()
    setCard({ target, shown: false })
    restTimer.current = window.setTimeout(() => {
      restTimer.current = null
      setCard((current) => current && { ...current, shown: true })
    }, REST_MS)
  })

  const onDown = useEffectEvent((event: PointerEvent) => {
    clearRest()
    setCard(null)
    if (!plot || event.button !== 0 || armed || settings.valuesTooltip === false) return
    if (!(event.target instanceof Element) || !event.target.closest('.kc-live-chart')) return
    const api = liveCharts.get(instance.id)
    if (!api) return
    const chartBox = api.element.getBoundingClientRect()
    const x = event.clientX - chartBox.left
    const y = event.clientY - chartBox.top
    if (api.regionAt(x, y).kind !== 'plot') return
    // 按在交易线、止盈止损把手上是要拖它，不弹浮动数据窗（会盖住拖出来的预览线）
    if (api.hitAt(x, y) !== null) return
    pressAt.current = relative(plot.getBoundingClientRect(), event)
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null
      setHeld(pressAt.current)
    }, HOLD_MS)
  })

  const onUp = useEffectEvent(() => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
    holdTimer.current = null
    pressAt.current = null
    setHeld(null)
  })

  const onLeave = useEffectEvent(() => {
    clearRest()
    setCard(null)
  })

  useEffect(() => {
    if (!plot) return
    const move = (event: PointerEvent) => onMove(event)
    const down = (event: PointerEvent) => onDown(event)
    const up = () => onUp()
    const leave = () => onLeave()
    plot.addEventListener('pointermove', move)
    plot.addEventListener('pointerdown', down)
    plot.addEventListener('pointerleave', leave)
    // 松开可能落在图外（按住拖出去了），在整个页面上收。
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('blur', up)
    plot.addEventListener('lostpointercapture', up, true)
    return () => {
      window.removeEventListener('blur', up)
      plot.removeEventListener('lostpointercapture', up, true)
      plot.removeEventListener('pointermove', move)
      plot.removeEventListener('pointerdown', down)
      plot.removeEventListener('pointerleave', leave)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
      if (restTimer.current !== null) window.clearTimeout(restTimer.current)
    }
  }, [plot])

  if (held && live && settings.valuesTooltip !== false) {
    const model = dataWindowModel({
      values,
      live,
      layers: instance.config.layers,
      showVolume: settings.showVolume === true,
      hideIndicators: settings.hideIndicators === true,
      compares,
    })
    return (
      <FloatingBox anchor={held} gap={CURSOR_GAP} className="kc-floating-data-window" label={t`浮动数据窗`}>
        <FloatingDataWindow model={model} code={code} />
      </FloatingBox>
    )
  }

  const layer = card?.shown ? instance.config.layers.find((item) => item.id === card.target.layer) : undefined
  if (!card || !layer || !live) return null
  const readout = values?.studies.find((item) => item.id === layer.id)
  return (
    <FloatingBox
      anchor={card.target.at}
      gap={card.target.kind === 'line' ? CURSOR_GAP : ROW_GAP}
      className="kc-hover-card"
      label={t`悬停卡`}
    >
      <HoverCard model={hoverCardModel(layer, readout, live, card.target.key)} />
    </FloatingBox>
  )
}
