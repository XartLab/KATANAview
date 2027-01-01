// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import { loadSimDirectory } from '@katanaview/market/sim'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { DataSource } from './source-types'

// 品种目录逐源取（#717，决策记录 0037「一格坏了只坏一格」）：一个数据源出错，只少它自己的品种，别的源照常合进目录；
// 每个源都没取到才是 error。已连接的数据源换成两个只有 directory 的假源（目录本身是逐源合并，跟数据源怎么连无关）。

type Part = { instruments: Instrument[]; quotes: Map<string, Quote24h> }
const answers = new Map<string, () => Promise<Part>>()
const fake = (id: string, name: string) => ({ id, name, directory: () => answers.get(id)!() }) as unknown as DataSource
const SOURCES = [fake('service:binance', '币安（本机服务）'), fake('service:sim', '模拟行情')]

vi.mock('./sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./sources')>()
  return { ...actual, activeSources: (ids: string[]) => SOURCES.filter((source) => ids.includes(source.id)) }
})

// 目录是模块里的单例（还记着各源上次取到的那份）：每个用例重新载入一份，互不带。
let module: typeof import('./data-sources')
beforeEach(async () => {
  vi.resetModules()
  module = await import('./data-sources')
})
const CONNECTIONS = ['service:binance', 'service:sim']
const sim = loadSimDirectory({ now: () => Date.UTC(2026, 0, 5, 3) })
const binance: Part = {
  instruments: [{ ...sim.instruments[0], ref: 'BTCUSDT.BINANCE' }],
  quotes: new Map(),
}

/** 拉一次目录（only 给了只重拉这一个源），等它发布出 ready / error。 */
async function load(only?: string) {
  module.loadDirectory(CONNECTIONS, true, only)
  for (let index = 0; index < 50; index++) {
    const state = module.currentDirectory()
    if (state.status !== 'loading' && !state.refreshing) return state
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('目录一直没拉完')
}

afterEach(() => answers.clear())

describe('品种目录逐源取（#717）', () => {
  it('旧源尚未返回时启用第二个源，先展示新市场，不重复发起旧请求，断开后忽略晚到的旧目录', async () => {
    let finish!: (part: Part) => void
    const slow = new Promise<Part>((resolve) => {
      finish = resolve
    })
    const oldSource = vi.fn(() => slow)
    answers.set('service:binance', oldSource)
    module.loadDirectory(['service:binance'])
    answers.set('service:sim', () => Promise.resolve(sim))
    module.loadDirectory(CONNECTIONS)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const state = module.currentDirectory()
    expect(state.status).toBe('ready')
    expect(state.pending).toEqual(['service:binance'])
    expect(oldSource).toHaveBeenCalledTimes(1)
    expect(state.byRef.has(sim.instruments[0].ref)).toBe(true)
    expect(module.lookupInstrument(state, 'BTCUSDT.BINANCE', 'service:binance')).toBeNull()
    module.loadDirectory(['service:sim'])
    finish(binance)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(module.currentDirectory().sources).toEqual(['service:sim'])
    expect(module.currentDirectory().byRef.has('BTCUSDT.BINANCE')).toBe(false)
  })

  it('同时取多个源时，快的先发布，重开复用在途请求，慢的失败不覆盖快源', async () => {
    let fail!: (error: Error) => void
    const slow = new Promise<Part>((_, reject) => {
      fail = reject
    })
    const fastSource = vi.fn(() => Promise.resolve(binance))
    const slowSource = vi.fn(() => slow)
    answers.set('service:binance', fastSource)
    answers.set('service:sim', slowSource)
    module.loadDirectory(CONNECTIONS)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(module.currentDirectory()).toMatchObject({ status: 'ready', refreshing: true, pending: ['service:sim'] })
    expect(module.currentDirectory().byRef.has('BTCUSDT.BINANCE')).toBe(true)
    module.loadDirectory(CONNECTIONS)
    expect(fastSource).toHaveBeenCalledTimes(1)
    expect(slowSource).toHaveBeenCalledTimes(1)
    fail(new Error('超时'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(module.currentDirectory()).toMatchObject({ status: 'ready', refreshing: false, pending: [] })
    expect(module.currentDirectory().failures.map((item) => item.source)).toEqual(['service:sim'])
    expect(module.currentDirectory().byRef.has('BTCUSDT.BINANCE')).toBe(true)
  })

  it('两个源一个抛错：目录里有另一个源的品种，状态是 ready，失败的源连原因记在状态里', async () => {
    answers.set('service:binance', () => Promise.reject(new Error('币安不允许这个网络所在的地区访问（HTTP 451）')))
    answers.set('service:sim', () => Promise.resolve(sim))
    const state = await load()
    expect(state.status).toBe('ready')
    expect(state.instruments.length).toBe(sim.instruments.length)
    expect(state.byRef.has(sim.instruments[0].ref)).toBe(true)
    expect(state.failures).toEqual([
      { source: 'service:binance', name: '币安', message: '币安不允许这个网络所在的地区访问（HTTP 451）' },
    ])
    // 没取到的源里的品种是「不知道」，不是「数据源里没有」。
    expect(module.lookupInstrument(state, 'BTCUSDT.BINANCE', 'service:binance')).toBeNull()
    expect(module.lookupInstrument(state, 'NOPE.SIM', 'service:sim')).toBe('missing')
  })

  it('两个都抛错：状态是 error，两个源的原因都在', async () => {
    answers.set('service:binance', () => Promise.reject(new Error('HTTP 451')))
    answers.set('service:sim', () => Promise.reject(new Error('超时')))
    const state = await load()
    expect(state.status).toBe('error')
    expect(state.instruments).toEqual([])
    expect(state.failures.map((item) => [item.source, item.message])).toEqual([
      ['service:binance', 'HTTP 451'],
      ['service:sim', '超时'],
    ])
  })

  it('重试只重拉没取到的那一个源：别的源不再请求，取到了就合进目录、那一行消失', async () => {
    answers.set('service:binance', () => Promise.reject(new Error('HTTP 451')))
    answers.set('service:sim', () => Promise.resolve(sim))
    await load()
    const simCalls = vi.fn(() => Promise.resolve(sim))
    answers.set('service:sim', simCalls)
    answers.set('service:binance', () => Promise.resolve(binance))
    const state = await load('service:binance')
    expect(simCalls).not.toHaveBeenCalled()
    expect(state.status).toBe('ready')
    expect(state.failures).toEqual([])
    expect(state.byRef.has('BTCUSDT.BINANCE')).toBe(true)
    expect(state.byRef.has(sim.instruments[0].ref)).toBe(true)
  })

  it('取到过的源这次没取到：留着上次的那份，不算没取到', async () => {
    answers.set('service:binance', () => Promise.resolve(binance))
    answers.set('service:sim', () => Promise.resolve(sim))
    await load()
    answers.set('service:binance', () => Promise.reject(new Error('HTTP 503')))
    const state = await load()
    expect(state.failures).toEqual([])
    expect(state.byRef.has('BTCUSDT.BINANCE')).toBe(true)
  })

  it('币安 451：目录取失败时数据源的健康记录里有一条「地区限制」，取到以后清掉（连接卡片的行情灯据此变红）', async () => {
    const { sourceHealth } = await import('./source-health')
    answers.set('service:binance', () => Promise.reject(new Error('币安不允许这个网络所在的地区访问（HTTP 451）')))
    answers.set('service:sim', () => Promise.resolve(sim))
    await load()
    expect(sourceHealth.get('binance')).toMatchObject({ category: 'region' })
    expect(sourceHealth.get('sim')).toBeUndefined()
    answers.set('service:binance', () => Promise.resolve(binance))
    await load('service:binance')
    expect(sourceHealth.get('binance')).toBeUndefined()
  })

  it('部分源拉取失败后，60 秒内再次请求目录只重拉失败的源、不重拉已成功的源（#2798）', async () => {
    const simCalls = vi.fn(() => Promise.resolve(sim))
    answers.set('service:binance', () => Promise.reject(new Error('暂时断开')))
    answers.set('service:sim', simCalls)
    const first = await module.awaitDirectory(CONNECTIONS)
    expect(first.status).toBe('ready')
    expect(first.failures.map((item) => item.source)).toEqual(['service:binance'])
    expect(simCalls).toHaveBeenCalledTimes(1)

    const binanceCalls = vi.fn(() => Promise.resolve(binance))
    answers.set('service:binance', binanceCalls)
    const next = await module.awaitDirectory(CONNECTIONS)
    expect(binanceCalls).toHaveBeenCalledTimes(1)
    expect(simCalls).toHaveBeenCalledTimes(1)
    expect(next.failures).toEqual([])
    expect(next.byRef.has('BTCUSDT.BINANCE')).toBe(true)
    expect(next.byRef.has(sim.instruments[0].ref)).toBe(true)
  })
})
