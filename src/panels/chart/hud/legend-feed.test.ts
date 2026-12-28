// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { runInWorker } from '../../../analysis/script/client'
import { RSI_SCRIPT } from '../../../analysis/script/golden-scripts'
import { scriptStudy, subscribeScriptOutputs } from '../../../analysis/script/study'
import { activateLocale } from '../../../i18n/i18n'
import { LegendFeed } from './LegendFeed'
import { createLegendStore } from './legend-store'

// 图例只订阅本图的脚本结果（#1511）：别的图的脚本重算时，没有脚本的图例与用别的脚本的图例都不重渲染。
// 没有 DOM 环境，这里把 useSyncExternalStore 换成记录 subscribe / getSnapshot 的替身：React 在「通知来了且快照变了」时才重渲染，
// 测试照这条规则数渲染次数，走的是 LegendFeed 真实交出去的订阅与快照。

vi.mock('../../../analysis/script/client', () => ({ runInWorker: vi.fn() }))
let captured: { subscribe: (listener: () => void) => () => void; getSnapshot: () => number } | null = null
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useCallback: (fn: unknown) => fn,
  useSyncExternalStore: (subscribe: never, getSnapshot: () => number) => {
    captured = { subscribe, getSnapshot }
    return getSnapshot()
  },
}))
vi.mock('./legend-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./legend-store')>()),
  useLegendShown: () => null,
}))

beforeAll(() => activateLocale('zh-CN'))

const bars: Bar[] = Array.from({ length: 5 }, (_, index) => ({
  time: index * 60_000,
  open: 10,
  high: 12,
  low: 9,
  close: 11,
  volume: 1,
}))

/** 挂一个图例，返回它「重渲染」过几次的计数。 */
function mount(scripts: readonly string[]) {
  const store = createLegendStore()
  void LegendFeed({ store, live: true, scripts, children: () => null })
  const { subscribe, getSnapshot } = captured!
  const count = { renders: 0 }
  let seen = getSnapshot()
  subscribe(() => {
    const now = getSnapshot()
    if (now !== seen) count.renders++
    seen = now
  })
  return count
}

async function rerun(text: string) {
  const done = new Promise<void>((resolve) => {
    const stop = subscribeScriptOutputs(() => {
      stop()
      resolve()
    })
  })
  const shifted = bars.map((bar, index) => ({ ...bar, close: bar.close + index + rerun.calls++ }))
  scriptStudy(text)!.compute(shifted, {}, { tick: 0, visible: null })
  await done
}
rerun.calls = 0

describe('图例对脚本结果的订阅', () => {
  const mine = JSON.stringify(RSI_SCRIPT)
  const other = JSON.stringify({ ...RSI_SCRIPT, title: '别的图的脚本' })

  it('没有脚本的图例不因别的图的脚本重算而重渲染；用这份脚本的图例重渲染', async () => {
    vi.mocked(runInWorker).mockResolvedValue({ ok: true, outputs: [new Float64Array(5)], objects: [] })
    const plain = mount([])
    const own = mount([mine])
    const elsewhere = mount([other])

    await rerun(other)
    expect({ plain: plain.renders, own: own.renders, elsewhere: elsewhere.renders }).toEqual({
      plain: 0,
      own: 0,
      elsewhere: 1,
    })

    await rerun(mine)
    expect({ plain: plain.renders, own: own.renders, elsewhere: elsewhere.renders }).toEqual({
      plain: 0,
      own: 1,
      elsewhere: 1,
    })
  })

  it('脚本出错时本图的图例重渲染（原因要写上去）', async () => {
    vi.mocked(runInWorker).mockResolvedValue({ ok: false, error: '编译不过' })
    const own = mount([mine])
    await rerun(mine)
    expect(own.renders).toBe(1)
  })
})
