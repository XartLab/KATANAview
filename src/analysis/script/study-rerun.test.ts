// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { runInWorker } from './client'
import { AO_DOWN, AO_SCRIPT, AO_UP, PAINT_SCRIPT, RSI_SCRIPT, SESSIONS_SCRIPT } from './golden-scripts'
import { scriptStudy, subscribeScriptOutputs } from './study'

// vi.mock 换掉 Worker 的客户端，数它被调了几次；靠模块替换，不能在共用 worker 里跑（vite.config.ts 的 ISOLATED）。
vi.mock('./client', () => ({ runInWorker: vi.fn() }))

beforeAll(() => activateLocale('zh-CN'))

describe('只改颜色不重跑脚本', () => {
  const bars: Bar[] = Array.from({ length: 5 }, (_, index) => ({
    time: index * 60_000,
    open: 10,
    high: 12,
    low: 9,
    close: 11,
    volume: 1,
  }))
  const text = JSON.stringify(RSI_SCRIPT)
  const settled = () =>
    new Promise<void>((resolve) => {
      const stop = subscribeScriptOutputs(() => {
        stop()
        resolve()
      })
    })

  beforeEach(() => {
    vi.mocked(runInWorker).mockReset()
    vi.mocked(runInWorker).mockResolvedValue({
      ok: true,
      outputs: [new Float64Array([40, 50, 60, 55, 45])],
      objects: [],
    })
  })

  it('改填充、水平线、水平区间的颜色：Worker 不再被调，图按新颜色画；改上界参数：重跑，线跟着动', async () => {
    const def = scriptStudy(text)!
    const done = settled()
    def.compute(bars, {}, { tick: 0, visible: null })
    await done
    expect(runInWorker).toHaveBeenCalledTimes(1)
    const first = def.compute(bars, {}, { tick: 0, visible: null })
    expect(first.levels.map((level) => level.color)).toEqual(['#787b86', '#787b86'])

    const recolored = def.compute(
      bars,
      { level_0: '#ff0000', level_1: '#00ff00', lband_0: '#0000ff' },
      { tick: 0, visible: null },
    )
    expect(recolored.levels.map((level) => level.color)).toEqual(['#ff0000', '#00ff00'])
    expect(recolored.levelBands[0].color).toBe('rgba(0,0,255,0.1)')
    expect(runInWorker).toHaveBeenCalledTimes(1)

    const moved = settled()
    def.compute(bars, { upper: 80 }, { tick: 0, visible: null })
    await moved
    expect(runInWorker).toHaveBeenCalledTimes(2)
    expect(def.compute(bars, { upper: 80 }, { tick: 0, visible: null }).levels.map((level) => level.value)).toEqual([
      30, 80,
    ])
  })

  it('改调色板的颜色：Worker 不再被调，每根按新颜色画', async () => {
    vi.mocked(runInWorker).mockResolvedValue({
      ok: true,
      outputs: [new Float64Array([1, 2, 1, 2, 3]), new Float64Array([Number.NaN, 1, 0, 1, 1])],
      objects: [],
    })
    const def = scriptStudy(JSON.stringify(AO_SCRIPT))!
    const done = settled()
    def.compute(bars, {}, { tick: 0, visible: null })
    await done
    expect(runInWorker).toHaveBeenCalledTimes(1)
    const first = def.compute(bars, {}, { tick: 0, visible: null })
    expect(first.plots[0].colors).toEqual([AO_UP, AO_UP, AO_DOWN, AO_UP, AO_UP])
    const recolored = def.compute(bars, { color_0_0: '#0000ff', color_0_1: '#ffff00' }, { tick: 0, visible: null })
    expect(recolored.plots[0].colors).toEqual([AO_UP, '#ffff00', '#0000ff', '#ffff00', '#ffff00'])
    expect(runInWorker).toHaveBeenCalledTimes(1)
  })

  it('改对象的颜色：Worker 不再被调，线段与框按新颜色画；声明的种类随请求交给 Worker', async () => {
    vi.mocked(runInWorker).mockResolvedValue({
      ok: true,
      outputs: [new Float64Array(5)],
      objects: [
        [{ id: 1, from: 0, fromPrice: 10, to: 3, toPrice: 12, stop: null }],
        [{ id: 1, from: 1, fromPrice: 12, to: 1, toPrice: 9, stop: null }],
      ],
    })
    const def = scriptStudy(
      JSON.stringify({
        title: 'objs',
        outputs: [{ title: 'x', kind: 'none' }],
        objects: [
          { title: 'S', kind: 'segment', color: '#ffd600' },
          { title: 'R', kind: 'rect', color: '#2962ff' },
        ],
        source: 'export function onBar(): void {}',
      }),
    )!
    const done = settled()
    def.compute(bars, {}, { tick: 0, visible: null })
    await done
    expect(vi.mocked(runInWorker).mock.calls[0][4]).toEqual(['segment', 'rect'])
    const first = def.compute(bars, {}, { tick: 0, visible: null })
    expect(first.marks?.segments?.[0].color).toBe('#ffd600')
    const recolored = def.compute(bars, { obj_0: '#ff0000', obj_1: '#00ff00' }, { tick: 0, visible: null })
    expect(recolored.marks?.segments?.[0].color).toBe('#ff0000')
    expect(recolored.marks?.rects?.[0]).toMatchObject({ border: '#00ff00', fill: 'rgba(0,255,0,0.15)' })
    expect(runInWorker).toHaveBeenCalledTimes(1)
  })

  it('改背景与涂色的调色板：Worker 不再被调，按新颜色画', async () => {
    vi.mocked(runInWorker).mockResolvedValue({
      ok: true,
      outputs: [new Float64Array([0, 1, 2, Number.NaN, 1])],
      objects: [],
    })
    const settle = async (script: object) => {
      const def = scriptStudy(JSON.stringify(script))!
      const done = settled()
      def.compute(bars, {}, { tick: 0, visible: null })
      await done
      return def
    }
    const sessions = await settle(SESSIONS_SCRIPT)
    const paint = await settle(PAINT_SCRIPT)
    expect(runInWorker).toHaveBeenCalledTimes(2)
    const first = sessions.compute(bars, {}, { tick: 0, visible: null })
    expect(first.backgrounds?.[3]).toBeNull()
    const recolored = sessions.compute(bars, { color_0_1: '#123456' }, { tick: 0, visible: null })
    expect(recolored.backgrounds?.[1]).toBe('rgba(18,52,86,0.1)')
    const painted = paint.compute(bars, { color_0_0: '#abcdef' }, { tick: 0, visible: null })
    expect(painted.marks?.barColors?.[0]).toBe('#abcdef')
    expect(runInWorker).toHaveBeenCalledTimes(2)
  })
})
