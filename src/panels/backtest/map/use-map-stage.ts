// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { toHexColor } from '../../../styles/css-color'
import { scheduleAnimationFrame } from '../../../time/ui-clock'
import { fillNetsOf, heightsOf, isEmptyCell, standsOn } from '../terrain-model'
import type { Sweep } from '../use-sweep'
import { mapGl, type MapColors, type MapGl, type Rgb } from './map-gl'
import { reliefOf, stepOf, type Scale } from './map-model'
import {
  groundOf,
  landOf,
  pickOf,
  projectOf,
  REST_CAMERA,
  RISE,
  sampleOf,
  TOP_CAMERA,
  viewOf,
  type Camera,
  type View,
} from './map-view'

const START: Camera = { yaw: 0.05, pitch: 1.1, dist: 5.4 }
const REST: Camera = REST_CAMERA
const GLITCH = 420

function colorsOf(element: Element): MapColors {
  const style = getComputedStyle(element)
  const read = (name: string): Rgb => {
    const hex =
      toHexColor(element.ownerDocument, style.getPropertyValue(`--map-${name}`).trim(), '#000000') ?? '#888888'
    const part = (from: number) => Number.parseInt(hex.slice(from, from + 2), 16) / 255
    return [part(1), part(3), part(5)]
  }
  return {
    under: read('under'),
    gold: read('gold'),
    pale: read('pale'),
    stone: read('stone'),
    dust: read('dust'),
    mark: read('mark'),
    ink: read('ink'),
  }
}

/** 钉在地图上的一件东西：每帧跟着镜头走。 */
export type Anchor = { element: HTMLElement; spot: () => readonly [number, number] | null; follow: boolean }

type Stage = {
  gl: MapGl
  sized: boolean
  data: Float32Array
  reliefs: Float32Array
  point: [number, number]
  camera: Camera
  aim: Camera
  view: View | null
  last: number
  started: number
  glitch: number
  tapped: number
}

/** 地图的画布：高度、镜头和点都朝目标靠过去，随时能打断。 */
export function useMapStage(
  canvas: RefObject<HTMLCanvasElement | null>,
  sweep: Sweep,
  scale: Scale,
  point: readonly [number, number],
  anchors: RefObject<Map<string, Anchor>>,
  /** 鼠标在面板上时点阵一直飘；离开就停，不白占显卡。 */
  awake: boolean,
  /** 透视模式：山后深坑完整透出。 */
  xray: boolean,
) {
  const { cols, rows, cells } = sweep
  const land = useMemo(() => landOf(cols, rows), [cols, rows])
  const nets = useMemo(() => heightsOf(cells, cols, rows), [cells, cols, rows])
  const colorNets = useMemo(() => fillNetsOf(cells, cols, rows), [cells, cols, rows])
  const stage = useRef<Stage | null>(null)
  const latest = useRef({ nets, colorNets, cells, scale, point, land, awake, xray })
  const cancel = useRef<(() => void) | null>(null)
  /** 显卡重置过几次：重置以后画布里的东西全没了，重建一遍。 */
  const [resets, setResets] = useState(0)

  const kick = useCallback(() => {
    if (cancel.current) return
    if (stage.current) stage.current.last = 0
    const tick = (now: number) => {
      cancel.current = null
      const element = canvas.current
      const held = stage.current
      if (!element || !held?.sized || !element.clientWidth) return
      const { nets, colorNets, cells, scale, point, land, awake, xray } = latest.current
      const dt = held.last ? Math.min(64, now - held.last) : 16
      held.last = now
      held.started ||= now
      let moving = awake
      const ease = (from: number, to: number, pace: number, close: number) => {
        if (Math.abs(to - from) <= close) return to
        moving = true
        return from + (to - from) * (1 - Math.exp(-dt / pace))
      }
      const size = Math.max(Math.abs(scale.low), Math.abs(scale.high)) || 1
      for (let index = 0; index < nets.length; index++) {
        const at = index * 4
        const raw = nets[index]!
        const targetRelief = Number.isNaN(raw) ? 0 : reliefOf(raw, scale)
        held.reliefs[index] = held.data[at] = ease(held.data[at]!, targetRelief, 190, 2e-4)
        held.data[at + 1] = ease(held.data[at + 1]!, colorNets[index]! / size, 190, 2e-4)
        held.data[at + 2] = ease(held.data[at + 2]!, standsOn(cells[index]) ? 1 : 0, 260, 0.004)
        held.data[at + 3] = ease(held.data[at + 3]!, isEmptyCell(cells[index]) ? 1 : 0, 220, 0.004)
      }
      held.point = [ease(held.point[0], point[0], 60, 0.004), ease(held.point[1], point[1], 60, 0.004)]
      const pace = held.aim === REST || held.aim === TOP_CAMERA ? 220 : 70
      held.camera = {
        yaw: ease(held.camera.yaw, held.aim.yaw, pace, 4e-4),
        pitch: ease(held.camera.pitch, held.aim.pitch, pace, 4e-4),
        dist: ease(held.camera.dist, held.aim.dist, pace, 1e-3),
      }
      const shift = Math.max(0, 1 - (now - held.glitch) / GLITCH)
      const pulse = (now - held.tapped) / 700
      if (shift > 0 || pulse < 1) moving = true
      const { clientWidth: width, clientHeight: height } = element
      const view = viewOf(held.camera, width, height)
      held.view = view
      const lift = sampleOf(held.reliefs, land, ...held.point)
      const rich = Math.min(scale.step, stepOf(Math.max(scale.high, scale.step), 4))
      held.gl.draw({
        view,
        data: held.data,
        steps: [scale.step / 5 / size, scale.step / size],
        rich: [rich / 5 / size, rich / size],
        span: (scale.high - scale.low) / size,
        best: Math.max(scale.high, scale.step) / size,
        loss: Math.max(-scale.low, scale.step * 0.15) / size,
        point: held.point,
        lift,
        now: now - held.started,
        pulse: pulse < 1 ? pulse : 0,
        shift,
        ratio: element.width / width,
        xray,
      })
      for (const { element: label, spot, follow } of anchors.current.values()) {
        const cell = follow ? held.point : spot()
        label.style.visibility = cell ? 'visible' : 'hidden'
        if (!cell) continue
        const ground = groundOf(land, ...cell)
        const at = projectOf(view, ground.x, sampleOf(held.reliefs, land, ...cell) * RISE, ground.z)
        label.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`
      }
      if (moving) cancel.current = scheduleAnimationFrame(tick)
    }
    cancel.current = scheduleAnimationFrame(tick)
  }, [canvas, anchors])

  useEffect(() => {
    const element = canvas.current
    const gl = element && mapGl(element, land, colorsOf(element))
    if (!element || !gl) return
    const size = land.cols * land.rows
    stage.current = {
      gl,
      sized: false,
      data: new Float32Array(size * 4),
      reliefs: new Float32Array(size),
      point: [...latest.current.point],
      camera: START,
      aim: REST,
      view: null,
      last: 0,
      started: 0,
      glitch: performance.now(),
      tapped: 0,
    }
    const fit = new ResizeObserver(() => {
      if (!element.clientWidth || !element.clientHeight) return
      const ratio = gl.software ? 0.5 : Math.min(2, element.ownerDocument.defaultView?.devicePixelRatio ?? 1)
      element.width = Math.round(element.clientWidth * ratio)
      element.height = Math.round(element.clientHeight * ratio)
      gl.resize(element.width, element.height)
      if (stage.current) stage.current.sized = true
      kick()
    })
    fit.observe(element)
    const lost = (event: Event) => event.preventDefault()
    const restored = () => setResets((count) => count + 1)
    element.addEventListener('webglcontextlost', lost)
    element.addEventListener('webglcontextrestored', restored)
    return () => {
      element.removeEventListener('webglcontextlost', lost)
      element.removeEventListener('webglcontextrestored', restored)
      fit.disconnect()
      cancel.current?.()
      cancel.current = null
      gl.dispose()
      stage.current = null
    }
  }, [canvas, land, kick, resets])

  useLayoutEffect(() => {
    const before = latest.current.point
    latest.current = { nets, colorNets, cells, scale, point, land, awake, xray }
    if (stage.current && (before[0] !== point[0] || before[1] !== point[1])) stage.current.tapped = performance.now()
    kick()
  })
  // 换了一片地，画面错位一下再合拢。
  useEffect(() => {
    if (stage.current) stage.current.glitch = performance.now()
    kick()
  }, [sweep.id, kick])

  const pick = useCallback((at: { x: number; y: number }, loose: boolean) => {
    const now = stage.current
    return now?.view ? pickOf(now.view, latest.current.land, now.reliefs, at, loose) : null
  }, [])
  const turn = useCallback(
    (yaw: number, pitch: number, zoom = 1) => {
      const now = stage.current
      if (!now) return
      now.aim = {
        yaw: now.aim.yaw + yaw,
        pitch: Math.min(TOP_CAMERA.pitch, Math.max(0.24, now.aim.pitch + pitch)),
        dist: Math.min(6.5, Math.max(1.9, now.aim.dist * zoom)),
      }
      kick()
    },
    [kick],
  )
  const look = useCallback(
    (mode: '3d' | 'top') => {
      const now = stage.current
      if (!now) return
      now.aim = mode === 'top' ? TOP_CAMERA : REST
      kick()
    },
    [kick],
  )
  return { pick, turn, look }
}
