import { describe, expect, it } from 'vitest'
import { PaintScheduler } from './paint-scheduler'

/** 手动推进的假帧与假时钟。 */
function setup() {
  const frames: (() => void)[] = []
  let time = 0
  const scheduler = new PaintScheduler((callback) => { frames.push(callback) }, () => time)
  const tick = () => { const pending = frames.splice(0); for (const callback of pending) callback() }
  return { scheduler, frames, tick, advance: (ms: number) => { time += ms } }
}

describe('画图调度器', () => {
  it('同一帧里的多次重画请求合并成一次，只挂一个帧回调', () => {
    const { scheduler, frames, tick } = setup()
    const draws: string[] = []
    scheduler.add(1, 'dom', () => draws.push('a'))
    scheduler.add(2, 'tape', () => draws.push('b'))
    scheduler.invalidate(1)
    scheduler.invalidate(1)
    scheduler.invalidate(2)
    expect(frames).toHaveLength(1)
    tick()
    expect(draws).toEqual(['a', 'b'])
  })

  it('没有脏的面板就不挂帧，也不画', () => {
    const { scheduler, frames, tick } = setup()
    let count = 0
    scheduler.add(1, 'dom', () => { count += 1 })
    tick()
    expect(count).toBe(1)
    tick()
    expect(frames).toHaveLength(0)
    expect(count).toBe(1)
  })

  it('看不见的面板不画；重新看得见时把攒下的脏画掉', () => {
    const { scheduler, frames, tick } = setup()
    let count = 0
    scheduler.add(1, 'dom', () => { count += 1 })
    tick()
    scheduler.setVisible(1, false)
    scheduler.invalidate(1)
    expect(frames).toHaveLength(0)
    tick()
    expect(count).toBe(1)
    scheduler.setVisible(1, true)
    expect(frames).toHaveLength(1)
    tick()
    expect(count).toBe(2)
  })

  it('别的面板挂了帧时，看不见的脏面板也不跟着画', () => {
    const { scheduler, tick } = setup()
    const draws: string[] = []
    scheduler.add(1, 'dom', () => draws.push('hidden'))
    scheduler.add(2, 'tape', () => draws.push('shown'))
    tick()
    draws.length = 0
    scheduler.setVisible(1, false)
    scheduler.invalidate(1)
    scheduler.invalidate(2)
    tick()
    expect(draws).toEqual(['shown'])
  })

  it('延迟从第一次标脏算到画完，按面板种类记；画一次的耗时另记一份', () => {
    const { scheduler, tick, advance } = setup()
    scheduler.add(1, 'tape', () => advance(2))
    tick()
    scheduler.takeSamples(true)
    scheduler.invalidate(1)
    advance(5)
    scheduler.invalidate(1)
    advance(3)
    tick()
    expect(scheduler.takeSamples(true)).toEqual({ tape: [10], 'tape.draw': [2], frame: [10] })
    expect(scheduler.takeSamples(false)).toEqual({})
  })

  it('移除后的面板不再画', () => {
    const { scheduler, tick } = setup()
    let count = 0
    scheduler.add(1, 'dom', () => { count += 1 })
    scheduler.remove(1)
    tick()
    scheduler.invalidate(1)
    tick()
    expect(count).toBe(0)
  })

  it('帧里要帧（GPU 舞台的层变了）不另挂一帧：帧末尾的 after 已经处理了；帧外要帧才挂', () => {
    let afters = 0
    const frames: (() => void)[] = []
    const scheduler = new PaintScheduler((callback) => { frames.push(callback) }, () => 0, () => { afters += 1 })
    scheduler.add(1, 'heatmap', () => scheduler.requestFrame())
    frames.splice(0).forEach((callback) => callback())
    expect(afters).toBe(1)
    expect(frames).toHaveLength(0)
    scheduler.requestFrame()
    expect(frames).toHaveLength(1)
  })
})
