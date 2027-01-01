// SPDX-License-Identifier: AGPL-3.0-only
import { loadSimDirectory } from '@katanaview/market/sim'
import { describe, expect, it } from 'vite-plus/test'
import type { DirectoryState } from '../../../connections/sources/data-sources'
import { createServiceSources } from '../../../connections/sources/service-sources'
import { simWire } from '../../../connections/service/test-service'
import { resolveSymbol } from './resolve-symbol'

const wire = simWire()
const sources = createServiceSources({ link: wire.link })
sources.set([wire.info])
const sim = sources.get('service:sim')!
const SIM1 = 'SIM1USDT-PERP.SIM'
const { instruments, quotes } = loadSimDirectory({ now: () => Date.UTC(2026, 0, 5, 3) })

function directory(patch: Partial<DirectoryState> = {}): DirectoryState {
  return {
    status: 'ready',
    refreshing: false,
    instruments,
    quotes,
    byRef: new Map(instruments.map((item) => [item.ref, item])),
    sources: ['service:sim'],
    failures: [],
    loadedAt: 0,
    ...patch,
  }
}

describe('面板的品种解析（先认品种，再取数据）', () => {
  it('没选品种、没连接、目录在取、目录没取到', () => {
    expect(resolveSymbol(null, sim, directory())).toEqual({ state: 'idle' })
    expect(resolveSymbol(SIM1, null, null)).toEqual({ state: 'offline', symbol: SIM1 })
    const empty = { instruments: [], quotes: new Map(), byRef: new Map(), sources: [] }
    expect(resolveSymbol(SIM1, sim, directory({ ...empty, status: 'loading' }))).toEqual({
      state: 'loading',
      symbol: SIM1,
    })
    const failures = [{ source: 'service:sim', name: '模拟行情', message: '超时' }]
    expect(
      resolveSymbol(SIM1, sim, directory({ ...empty, status: 'error', sources: ['service:sim'], failures })),
    ).toEqual({ state: 'failed', symbol: SIM1, source: 'service:sim', message: '超时' })
  })

  it('一个数据源没取到只坏它自己的品种（决策记录 0037）：目录 ready 也说没取到，不说认不得；别的源没取到不影响', () => {
    const empty = { instruments: [], quotes: new Map(), byRef: new Map() }
    const failures = [{ source: 'service:sim', name: '模拟行情', message: 'HTTP 451' }]
    expect(
      resolveSymbol(SIM1, sim, directory({ ...empty, sources: ['service:other', 'service:sim'], failures })),
    ).toEqual({ state: 'failed', symbol: SIM1, source: 'service:sim', message: 'HTTP 451' })
    const other = [{ source: 'service:other', name: '别的源', message: 'HTTP 451' }]
    expect(
      resolveSymbol(SIM1, sim, directory({ sources: ['service:other', 'service:sim'], failures: other })).state,
    ).toBe('ready')
  })

  it('认得：给出数据源、品种信息与 24 小时行情', () => {
    const resolved = resolveSymbol(SIM1, sim, directory())
    expect(resolved.state).toBe('ready')
    if (resolved.state !== 'ready') return
    expect(resolved.source.id).toBe('service:sim')
    expect(resolved.instrument.ref).toBe(SIM1)
    expect(resolved.quote).toBe(quotes.get(SIM1))
  })

  it('认不得：目录已经从这个数据源拉到了却没有这个代码，或者交易所不认识', () => {
    expect(resolveSymbol('SIM1-PERP.SIM', sim, directory())).toEqual({ state: 'unknown', symbol: 'SIM1-PERP.SIM' })
    expect(resolveSymbol('SIM1USDT.P', sim, directory())).toEqual({ state: 'unknown', symbol: 'SIM1USDT.P' })
    expect(resolveSymbol('SIM1USDT.P.NOWHERE', null, null)).toEqual({ state: 'unknown', symbol: 'SIM1USDT.P.NOWHERE' })
  })

  it('场所认不得时：服务清单还没到是没连接（刷新后存着的自定义场所品种，清单到了就认得），到了还认不得才是无此品种（#2258）', () => {
    expect(resolveSymbol('BTCUSDT.MYEXCH', null, null, false)).toEqual({ state: 'offline', symbol: 'BTCUSDT.MYEXCH' })
    expect(resolveSymbol('BTCUSDT.MYEXCH', null, null, true)).toEqual({ state: 'unknown', symbol: 'BTCUSDT.MYEXCH' })
    expect(resolveSymbol('BTCUSDT.MYEXCH', null, null)).toEqual({ state: 'unknown', symbol: 'BTCUSDT.MYEXCH' })
  })

  it('数据源清单还在路上时算加载中，不先说没有行情；没选品种照旧是没选', () => {
    expect(resolveSymbol(SIM1, null, null, false, true)).toEqual({ state: 'loading', symbol: SIM1 })
    expect(resolveSymbol(SIM1, null, null, false, false)).toEqual({ state: 'offline', symbol: SIM1 })
    expect(resolveSymbol(null, null, null, false, true)).toEqual({ state: 'idle' })
    expect(resolveSymbol(SIM1, sim, null)).toEqual({ state: 'loading', symbol: SIM1 })
  })

  it('目录拉的不是这个数据源（刚连上、还没重拉）时不算认不得，还在取', () => {
    expect(resolveSymbol('SIM1-PERP.SIM', sim, directory({ sources: [] }))).toEqual({
      state: 'loading',
      symbol: 'SIM1-PERP.SIM',
    })
  })

  it('本机服务断开：没有已连数据源时返回 serviceDown（不说没连行情），已有数据源时保持 ready 不拆图（#3881）', () => {
    expect(resolveSymbol(SIM1, null, null, false, false, true)).toEqual({ state: 'serviceDown', symbol: SIM1 })
    expect(resolveSymbol(SIM1, sim, directory(), true, false, true).state).toBe('ready')
  })
})
