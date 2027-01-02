// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { toHexColor } from '../../styles/css-color'
import { scheduleAnimationFrame } from '../../time/ui-clock'
import { terrainGl, type Rgb, type TerrainColors, type TerrainGl } from './terrain-gl'
import { heightsOf, reachOf, standsOn } from './terrain-model'
import { landOf, liftOf, pickOf, projectOf, sampleOf, viewOf, type Camera, type Spot, type View } from './terrain-view'
import type { Sweep } from './use-sweep'

const START: Camera = { yaw: 1.05, pitch: 0.95 }
const REST: Camera = { yaw: 0.52, pitch: 0.62 }

function colorsOf(element: Element): TerrainColors {
  const style = getComputedStyle(element)
  const under = toHexColor(element.ownerDocument, style.getPropertyValue('--bg-000').trim(), '#000000') ?? '#000000'
  const read = (name: string): Rgb => {
    const hex = toHexColor(element.ownerDocument, style.getPropertyValue(name).trim(), under) ?? '#888888'
    const part = (from: number) => Number.parseInt(hex.slice(from, from + 2), 16) / 255
    return [part(1), part(3), part(5)]
  }
  return { up: read('--pnl-up'), down: read('--pnl-down'), flat: read('--ink-400'), ink: read('--ink-100') }
}

export type Anchor = { element: HTMLElement; spot: (view: View) => readonly [number, number]; above: number }

/** 地形的画布：高度、镜头和点都朝目标靠过去，随时能打断。返回挑格子和转镜头的手。 */
export function useTerrainStage(
  canvas: RefObject<HTMLCanvasElement | null>,
  sweep: Sweep,
  point: readonly [number, number],
  anchors: RefObject<Map<string, Anchor>>,
) {
  const { cols, rows, cells } = sweep
  const land = useMemo(() => landOf(cols, rows), [cols, rows])
  const goal = useMemo(() => {
    const reach = reachOf(cells)
    return heightsOf(cells, cols, rows).map((net) => liftOf(net, reach))
  }, [cells, cols, rows])
  const stage = useRef<{
    gl: TerrainGl
    data: Float32Array
    lifts: Float64Array
    point: [number, number]
    camera: Camera
    aim: Camera
    colors: TerrainColors
    view: View | null
    last: number
  } | null>(null)
  const latest = useRef({ goal, cells, point, land })
  const cancel = useRef<(() => void) | null>(null)

  const kick = useCallback(() => {
    if (cancel.current) return
    if (stage.current) stage.current.last = 0
    const tick = (now: number) => {
      cancel.current = null
      const element = canvas.current
      const held = stage.current
      if (!element || !held || !element.clientWidth) return
      const { goal, cells, point, land } = latest.current
      const dt = held.last ? Math.min(64, now - held.last) : 16
      held.last = now
      let moving = false
      const ease = (from: number, to: number, pace: number, close: number) => {
        if (Math.abs(to - from) <= close) return to
        moving = true
        return from + (to - from) * (1 - Math.exp(-dt / pace))
      }
      for (let index = 0; index < goal.length; index++) {
        const lift = ease(held.lifts[index]!, goal[index]!, 150, 2e-4)
        held.lifts[index] = lift
        held.data[index * 2] = lift
        held.data[index * 2 + 1] = ease(held.data[index * 2 + 1]!, standsOn(cells[index]) ? 1 : 0, 160, 0.004)
      }
      held.point = [ease(held.point[0], point[0], 55, 0.004), ease(held.point[1], point[1], 55, 0.004)]
      held.camera = {
        yaw: ease(held.camera.yaw, held.aim.yaw, held.aim === REST ? 420 : 60, 5e-4),
        pitch: ease(held.camera.pitch, held.aim.pitch, held.aim === REST ? 420 : 60, 5e-4),
      }
      const { clientWidth: width, clientHeight: height } = element
      const view = viewOf(held.camera, land, width, height)
      held.view = view
      held.gl.draw(view, held.data, held.point, held.colors, [element.width, element.height])
      for (const { element: label, spot, above } of anchors.current.values()) {
        const [col, row] = label.dataset.follow === 'point' ? held.point : spot(view)
        const inside = col >= 0 && row >= 0 && col <= land.cols - 1 && row <= land.rows - 1
        const { x, y } = projectOf(view, land, col, row, inside ? sampleOf(held.lifts, land, col, row) : -0.3)
        const half = label.offsetWidth / 2
        const left = Math.min(width - half - 4, Math.max(half + 4, x))
        label.style.transform = `translate(${left - half}px, ${y - above}px)`
        label.style.visibility = 'visible'
        label.style.setProperty('--lean', `${x - left}px`)
      }
      if (moving) cancel.current = scheduleAnimationFrame(tick)
    }
    cancel.current = scheduleAnimationFrame(tick)
  }, [canvas, anchors])

  useEffect(() => {
    const element = canvas.current
    const gl = element && terrainGl(element, land)
    if (!element || !gl) return
    const size = land.cols * land.rows
    stage.current = {
      gl,
      data: new Float32Array(size * 2),
      lifts: new Float64Array(size),
      point: [...latest.current.point],
      camera: START,
      aim: REST,
      colors: colorsOf(element),
      view: null,
      last: 0,
    }
    const fit = new ResizeObserver(() => {
      const ratio = Math.min(2, element.ownerDocument.defaultView?.devicePixelRatio ?? 1)
      element.width = Math.round(element.clientWidth * ratio)
      element.height = Math.round(element.clientHeight * ratio)
      kick()
    })
    fit.observe(element)
    // 换主题、换涨跌色都是改根上的属性。
    const theme = new MutationObserver(() => {
      if (stage.current) stage.current.colors = colorsOf(element)
      kick()
    })
    theme.observe(element.ownerDocument.documentElement, { attributes: true })
    return () => {
      fit.disconnect()
      theme.disconnect()
      cancel.current?.()
      cancel.current = null
      gl.dispose()
      stage.current = null
    }
  }, [canvas, land, kick])

  useLayoutEffect(() => {
    latest.current = { goal, cells, point, land }
    kick()
  })

  const pick = useCallback((at: Spot, loose: boolean) => {
    const now = stage.current
    return now?.view ? pickOf(now.view, latest.current.land, now.lifts, at, loose) : null
  }, [])
  const turn = useCallback(
    (yaw: number, pitch: number) => {
      const now = stage.current
      if (!now) return
      now.aim = {
        yaw: now.aim.yaw + yaw,
        pitch: Math.min(1.35, Math.max(0.28, now.aim.pitch + pitch)),
      }
      kick()
    },
    [kick],
  )
  return { pick, turn }
}
