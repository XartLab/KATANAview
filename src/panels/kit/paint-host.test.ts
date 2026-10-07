import type { Datafeed } from '@katanaview/chart'
import { describe, expect, it } from 'vitest'
import { createPaintHost, type PaintStage } from './paint-host'
import type { FromPaint, PainterEnv, PaintInput, PaintRegion, PaintSize } from './paint-protocol'
import { PaintScheduler } from './paint-scheduler'

const size: PaintSize = { width: 100, height: 50, ratio: 2 }
const canvas = () => ({ width: 0, height: 0 }) as unknown as OffscreenCanvas
const feed = {} as Datafeed

/** 假舞台：记下层与位置，画的时候按顺序记一笔。 */
function fakeStage(name: string, log: string[]) {
  const layers = new Map<unknown, { rect: PaintRegion | null; visible: boolean }>()
  let ready: () => void = () => {}
  let fail: (error: unknown) => void = () => {}
  const stage: PaintStage = {
    add: (layer) => { layers.set(layer, { rect: null, visible: true }) },
    remove: (layer) => { layers.delete(layer) },
    place: (layer, rect) => { layers.get(layer)!.rect = rect },
    setVisible: (layer, visible) => { layers.get(layer)!.visible = visible },
    invalidate: () => {},
    resize: (next) => log.push(`${name} resize ${next.width}`),
    frame: () => { log.push(`${name} frame ${[...layers].filter(([, entry]) => entry.visible && entry.rect).length}`); return true },
    dispose: () => log.push(`${name} dispose`),
  }
  return { stage, layers, ready: () => ready(), fail: (error: unknown) => fail(error), bind: (onReady: () => void, onError: (error: unknown) => void) => { ready = onReady; fail = onError } }
}

function setup() {
  const frames: (() => void)[] = []
  let frameEnd = () => {}
  const scheduler = new PaintScheduler((callback) => { frames.push(callback) }, () => 0, () => frameEnd())
  const posted: FromPaint[] = []
  const log: string[] = []
  const stages: ReturnType<typeof fakeStage>[] = []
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
          region: (region) => { log.push(`region ${region?.x}`); given.gpu.place('layer', region) },
          visible: (visible) => log.push(`visible ${visible}`),
          draw: () => log.push('draw'),
          dispose: () => log.push('dispose'),
        }
      },
    },
    feed: (id) => (id === 'sim' ? feed : null),
    scheduler,
    post: (message) => posted.push(message),
    stage: (_canvas, _size, onReady, onError) => {
      const made = fakeStage(`stage${stages.length + 1}`, log)
      made.bind(onReady, onError)
      stages.push(made)
      return made.stage
    },
    now: () => 0,
  })
  frameEnd = host.frameEnd
  const tick = () => { for (const callback of frames.splice(0)) callback() }
  return { host, posted, log, tick, env: () => env!, stages }
}

describe('画图 Worker 的宿主', () => {
  it('挂上时按设备像素设好位图尺寸、建画家、交给调度器画第一帧', () => {
    const { host, log, tick, env } = setup()
    const target = canvas()
    host.handle({ type: 'mount', id: 1, kind: 'demo', canvas: target, source: 'sim', symbol: 'X', size, view: { a: 1 } })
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

  it('GPU 舞台：每帧末尾、画家画完之后才画，画一次记一个耗时样本；换了一块画布，层与位置照样在', () => {
    const { host, log, tick, env, stages, posted } = setup()
    host.handle({ type: 'stage', canvas: canvas(), size })
    host.handle({ type: 'mount', id: 1, kind: 'demo', canvas: canvas(), source: 'sim', symbol: 'X', size, view: {}, region: null })
    env().gpu.add('layer')
    host.handle({ type: 'region', id: 1, region: { x: 5, y: 6, width: 10, height: 10 } })
    tick()
    expect(log.slice(-2)).toEqual(['draw', 'stage1 frame 1'])
    host.handle({ type: 'stats', reset: false })
    expect(posted.at(-1)).toMatchObject({ type: 'stats', samples: { stage: [0] } })
    host.handle({ type: 'stage', canvas: canvas(), size })
    expect(log).toContain('stage1 dispose')
    expect(stages[1].layers.get('layer')).toEqual({ rect: { x: 5, y: 6, width: 10, height: 10 }, visible: true })
    host.handle({ type: 'visible', id: 1, visible: false })
    expect(log.at(-1)).toBe('visible false')
    host.handle({ type: 'stage-size', size: { width: 640, height: 480, ratio: 1 } })
    tick()
    expect(log.slice(-2)).toEqual(['stage2 resize 640', 'stage2 frame 1'])
  })

  it('舞台建不起来：原因交给画家，画家都重画一遍', () => {
    const { host, log, tick, env, stages } = setup()
    host.handle({ type: 'mount', id: 1, kind: 'demo', canvas: canvas(), source: 'sim', symbol: 'X', size, view: {} })
    tick()
    host.handle({ type: 'stage', canvas: canvas(), size })
    expect(env().gpu.error()).toBeNull()
    stages[0].fail(new Error('no webgl2'))
    expect(env().gpu.error()).toBe('no webgl2')
    log.length = 0
    tick()
    expect(log[0]).toBe('draw')
  })
})
