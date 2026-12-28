// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { createPaintHost, type PaintStage } from './paint-host'
import type { FromPaint, PainterEnv, PaintInput, PaintSize } from './paint-protocol'
import { PaintScheduler } from './paint-scheduler'

const size: PaintSize = { width: 100, height: 50, ratio: 2 }
const canvas = () => ({ width: 0, height: 0 }) as unknown as OffscreenCanvas
const feed = {} as Datafeed
const target = {} as OffscreenCanvasRenderingContext2D

function setup() {
  const frames: (() => void)[] = []
  let clock = 0
  const scheduler = new PaintScheduler(
    (callback) => {
      frames.push(callback)
    },
    () => clock,
  )
  const posted: FromPaint[] = []
  const log: string[] = []
  /** 建过的舞台：记下 onReady / onError，draw 在 ready 之前返回 false。 */
  const stages: { ready: () => void; fail: (error: unknown) => void }[] = []
  let env: PainterEnv | null = null
  const host = createPaintHost({
    painters: {
      demo: (given, view, initial) => {
        env = given
        log.push(`create ${JSON.stringify(view)} ${initial.width}`)
        return {
          view: (next) => log.push(`view ${JSON.stringify(next)}`),
          resize: (next) => log.push(`resize ${next.width}`),
          input: (input: PaintInput) => log.push(`input ${input.type}`),
          draw: () => log.push('draw'),
          dispose: () => log.push('dispose'),
        }
      },
    },
    source: (id) => (id === 'sim' ? { feed, now: () => Date.now() } : null),
    scheduler,
    post: (message) => posted.push(message),
    stage: (onReady, onError) => {
      let ready = false
      stages.push({
        ready: () => {
          ready = true
          onReady()
        },
        fail: onError,
      })
      const stage: PaintStage = {
        draw: (layer, into, width, height, ratio) => {
          if (!ready) return false
          clock += 2
          log.push(`gpu ${String(layer)} ${width}x${height}@${ratio}${into === target ? '' : ' wrong target'}`)
          return true
        },
      }
      return stage
    },
    now: () => clock,
  })
  const tick = () => {
    for (const callback of frames.splice(0)) callback()
  }
  return { host, posted, log, tick, env: () => env!, stages }
}

describe('画图 Worker 的宿主', () => {
  it('挂上时按设备像素设好位图尺寸、建画家、交给调度器画第一帧', () => {
    const { host, log, tick, env } = setup()
    const target = canvas()
    host.handle({
      type: 'mount',
      id: 1,
      kind: 'demo',
      canvas: target,
      source: 'sim',
      symbol: 'X',
      size,
      view: { a: 1 },
    })
    expect([target.width, target.height]).toEqual([200, 100])
    expect(env().feed).toBe(feed)
    expect(env().symbol).toBe('X')
    tick()
    expect(log).toEqual(['create {"a":1} 100', 'draw'])
  })

  it('改画法参数、改尺寸会重画；输入只转给画家，重不重画由它决定', () => {
    const { host, log, tick } = setup()
    const target = canvas()
    host.handle({ type: 'mount', id: 1, kind: 'demo', canvas: target, source: 'sim', symbol: 'X', size, view: {} })
    tick()
    log.length = 0
    host.handle({ type: 'view', id: 1, view: { b: 2 } })
    host.handle({ type: 'resize', id: 1, size: { width: 300, height: 10, ratio: 1 } })
    host.handle({ type: 'input', id: 1, input: { type: 'wheel', deltaY: 20 } })
    // 位图尺寸在画之前那一刻才改：改尺寸会清空画布，跟重画不在同一帧就会闪一下空白。
    expect([target.width, target.height]).toEqual([200, 100])
    tick()
    expect(log).toEqual(['view {"b":2}', 'resize 300', 'input wheel', 'draw'])
    expect([target.width, target.height]).toEqual([300, 10])
  })

  it('画家的回报带上面板 id 发回主线程；卸下后释放画家、不再画', () => {
    const { host, posted, log, tick, env } = setup()
    host.handle({ type: 'mount', id: 7, kind: 'demo', canvas: canvas(), source: 'sim', symbol: 'X', size, view: {} })
    env().report({ ready: true })
    expect(posted).toEqual([{ type: 'status', id: 7, status: { ready: true } }])
    host.handle({ type: 'unmount', id: 7 })
    env().invalidate()
    tick()
    expect(log).toEqual(['create {} 100', 'dispose'])
  })

  it('不认识的面板种类或数据源：回报错误，不建画家', () => {
    const { host, posted, log } = setup()
    host.handle({ type: 'mount', id: 1, kind: 'nope', canvas: canvas(), source: 'sim', symbol: 'X', size, view: {} })
    host.handle({ type: 'mount', id: 2, kind: 'demo', canvas: canvas(), source: 'gone', symbol: 'X', size, view: {} })
    expect(posted.map((message) => message.type)).toEqual(['error', 'error'])
    expect(log).toEqual([])
  })

  it('GPU 舞台：第一次有画家要画时才建；建好之前不画、建好后所有面板重画一遍；画一层记一个耗时样本', () => {
    const { host, log, tick, env, stages, posted } = setup()
    host.handle({ type: 'mount', id: 1, kind: 'demo', canvas: canvas(), source: 'sim', symbol: 'X', size, view: {} })
    tick()
    expect(stages).toHaveLength(0)
    expect(env().gpu.draw('layer', target, 40, 30, 2)).toBe(false)
    expect(stages).toHaveLength(1)
    log.length = 0
    stages[0].ready()
    tick()
    expect(log).toEqual(['draw'])
    expect(env().gpu.draw('layer', target, 40, 30, 2)).toBe(true)
    expect(log.at(-1)).toBe('gpu layer 40x30@2')
    expect(stages).toHaveLength(1)
    host.handle({ type: 'stats', reset: false })
    expect(posted.at(-1)).toMatchObject({ type: 'stats', samples: { gpu: [2] } })
  })

  it('舞台建不起来：原因交给画家，画家都重画一遍，之后不再建', () => {
    const { host, log, tick, env, stages } = setup()
    host.handle({ type: 'mount', id: 1, kind: 'demo', canvas: canvas(), source: 'sim', symbol: 'X', size, view: {} })
    tick()
    env().gpu.draw('layer', target, 40, 30, 2)
    expect(env().gpu.error()).toBeNull()
    stages[0].fail(new Error('no webgl2'))
    expect(env().gpu.error()).toBe('no webgl2')
    log.length = 0
    tick()
    expect(log).toEqual(['draw'])
    expect(env().gpu.draw('layer', target, 40, 30, 2)).toBe(false)
    expect(stages).toHaveLength(1)
  })

  it('Route A drawDirect fast-path skips 2D draw copy when stage drawDirect returns true', () => {
    let clock = 0
    const scheduler = new PaintScheduler(
      () => {},
      () => clock,
    )
    const posted: FromPaint[] = []
    let env: PainterEnv | null = null
    let drawCalls = 0
    let directCalls = 0
    const fakeDevice = { label: 'shared-webgpu-device' }

    const host = createPaintHost({
      painters: {
        demo: (given) => {
          env = given
          return {
            view: () => {},
            resize: () => {},
            input: () => {},
            draw: () => {},
            dispose: () => {},
          }
        },
      },
      source: () => ({ feed, now: () => 0 }),
      scheduler,
      post: (message) => posted.push(message),
      stage: () => ({
        draw: () => {
          drawCalls += 1
          return true
        },
        drawDirect: () => {
          directCalls += 1
          clock += 1
          return true
        },
        isDirectPresentation: () => true,
        getSharedDevice: () => fakeDevice,
      }),
      now: () => clock,
    })

    host.handle({ type: 'mount', id: 1, kind: 'demo', canvas: canvas(), source: 'sim', symbol: 'X', size, view: {} })
    expect(env!.gpu.sharedDevice?.()).toBeNull()
    expect(env!.gpu.draw('layer', target, 80, 40, 2)).toBe(true)
    expect(directCalls).toBe(1)
    expect(drawCalls).toBe(0)
    expect(env!.gpu.sharedDevice?.()).toBe(fakeDevice)
    expect(env!.gpu.drawDirect?.('layer', 80, 40, 2)).toBe(true)
    expect(directCalls).toBe(2)
    expect(drawCalls).toBe(0)
    host.handle({ type: 'stats', reset: false })
    expect(posted.at(-1)).toMatchObject({ type: 'stats', samples: { gpu: [1, 1] } })
  })

  it('falls back to 2D draw copy when drawDirect returns false, is disabled, or is absent', () => {
    const runFallbackCase = (stageFactory: () => PaintStage) => {
      const clock = 0
      const scheduler = new PaintScheduler(
        () => {},
        () => clock,
      )
      let env: PainterEnv | null = null
      const host = createPaintHost({
        painters: {
          demo: (given) => {
            env = given
            return {
              view: () => {},
              resize: () => {},
              input: () => {},
              draw: () => {},
              dispose: () => {},
            }
          },
        },
        source: () => ({ feed, now: () => 0 }),
        scheduler,
        post: () => {},
        stage: () => stageFactory(),
        now: () => clock,
      })
      host.handle({ type: 'mount', id: 1, kind: 'demo', canvas: canvas(), source: 'sim', symbol: 'X', size, view: {} })
      return env!
    }

    let directCallsA = 0
    let drawCallsA = 0
    const envFalse = runFallbackCase(() => ({
      draw: () => {
        drawCallsA += 1
        return true
      },
      drawDirect: () => {
        directCallsA += 1
        return false
      },
    }))
    expect(envFalse.gpu.draw('layer', target, 50, 25, 1)).toBe(true)
    expect(directCallsA).toBe(1)
    expect(drawCallsA).toBe(1)

    let directCallsB = 0
    let drawCallsB = 0
    const envDisabled = runFallbackCase(() => ({
      draw: () => {
        drawCallsB += 1
        return true
      },
      drawDirect: () => {
        directCallsB += 1
        return true
      },
      isDirectPresentation: () => false,
    }))
    expect(envDisabled.gpu.draw('layer', target, 50, 25, 1)).toBe(true)
    expect(directCallsB).toBe(0)
    expect(drawCallsB).toBe(1)
    expect(envDisabled.gpu.drawDirect?.('layer', 50, 25, 1)).toBe(false)

    let drawCallsC = 0
    const envAbsent = runFallbackCase(() => ({
      draw: () => {
        drawCallsC += 1
        return true
      },
    }))
    expect(envAbsent.gpu.draw('layer', target, 50, 25, 1)).toBe(true)
    expect(drawCallsC).toBe(1)
    expect(envAbsent.gpu.drawDirect?.('layer', 50, 25, 1)).toBe(false)
    expect(envAbsent.gpu.sharedDevice?.()).toBeNull()
  })
})
