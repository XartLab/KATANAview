// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { CAPABILITY_IDS, type CapabilityId, type SourceInfo } from '@katanaview/market/wire/protocol'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { applyClockMessage } from '../clock'
import { setReplay, startReplay } from './replay'
import { serviceSources } from './service-sources'
import {
  activeSources,
  canReplaySource,
  connectedSources,
  isDataSourceId,
  listDataSources,
  liveSourceFor,
  sourceById,
  sourceFor,
} from './sources'
import { textOf } from '../../i18n/text'

// 经本机服务的数据源怎么成为应用的数据源清单：id、已连接的过滤、回放换成经服务的那份、Worker 按 id 认得。

const WALL = Date.UTC(2026, 9, 8, 3)

function info(id: string, venue: string, without: readonly CapabilityId[] = []): SourceInfo {
  return {
    id,
    venues: [venue],
    name: id,
    scope: '开发与测试',
    note: '说明',
    firstTime: 0,
    state: 'ready',
    capabilities: Object.fromEntries(
      CAPABILITY_IDS.map((capability) => [
        capability,
        without.includes(capability)
          ? { ok: false, reason: { code: 'source_unsupported', text: '没有' } }
          : { ok: true },
      ]),
    ),
  }
}

afterEach(() => {
  applyClockMessage({ type: 'clock', now: Date.now() })
  setReplay(null)
  serviceSources.set([])
})

describe('数据源 id 与清单', () => {
  it('只认 service: 开头的；服务还没连上时存下来的 service:xxx 也认，空名字、过长的、别的都不认', () => {
    expect(isDataSourceId('service:sim')).toBe(true)
    expect(isDataSourceId('service:')).toBe(false)
    expect(isDataSourceId(`service:${'x'.repeat(80)}`)).toBe(false)
    expect(isDataSourceId('sim')).toBe(false)
    expect(isDataSourceId('nope')).toBe(false)
  })

  it('连接窗列的就是服务报的；服务没报时一个都没有（前端没有自带的数据源）', () => {
    expect(listDataSources()).toEqual([])
    serviceSources.set([info('sim', 'sim')])
    expect(listDataSources().map((source) => source.id)).toEqual(['service:sim'])
  })
})

describe('已连接的数据源', () => {
  it('按连接过滤清单；服务还没报的源（没连上）存下来的 id 不出数，回来才出', () => {
    serviceSources.set([info('sim', 'sim'), info('other', 'other')])
    expect(connectedSources(['service:sim']).map((source) => source.id)).toEqual(['service:sim'])
    expect(connectedSources(['service:sim', 'service:other']).map((source) => source.id)).toEqual([
      'service:sim',
      'service:other',
    ])
    expect(connectedSources(['sim', 'nowhere'])).toEqual([])
    serviceSources.set([])
    expect(connectedSources(['service:sim'])).toEqual([])
  })
})

describe('一个数据源声明一组交易所', () => {
  const multi = (): SourceInfo => ({ ...info('cn', 'XSHG'), venues: ['XSHG', 'XSHE', 'BJSE'] })

  it('组里每个交易所的品种都找到它；组外的找不到', () => {
    serviceSources.set([multi()])
    for (const venue of ['XSHG', 'XSHE', 'BJSE']) {
      expect(sourceFor(`600000.${venue}`, ['service:cn'])?.id).toBe('service:cn')
      expect(liveSourceFor(`600000.${venue}`, ['service:cn'])?.id).toBe('service:cn')
    }
    expect(sourceFor('BTCUSDT.BINANCE', ['service:cn'])).toBeNull()
    expect(sourceFor('600000.XSHG', [])).toBeNull()
  })

  it('同一个交易所被两个已连接的源声明时取先连的那个（按数据源列表的顺序）', () => {
    serviceSources.set([multi(), info('other', 'XSHE')])
    expect(sourceFor('000001.XSHE', ['service:other', 'service:cn'])?.id).toBe('service:cn')
  })
})

describe('按 id 取数据源（Worker）', () => {
  it('service:sim 在清单到了以后才认得', () => {
    expect(sourceById('service:sim')).toBeNull()
    serviceSources.set([info('sim', 'sim')])
    expect(textOf(sourceById('service:sim')!.name)).toBe('sim（本机服务）')
    expect(sourceById('sim')).toBeNull()
  })

  it('回放的数据源 id 是 replay-N@service:sim；清单没到、没有回放能力、没有 @、认不得的都是 null', () => {
    expect(sourceById('replay-5@service:sim')).toBeNull()
    serviceSources.set([info('sim', 'sim')])
    expect(sourceById('replay-5@service:sim')).toMatchObject({ id: 'replay-5@service:sim', replay: true })
    expect(sourceById('replay-5@service:nope')).toBeNull()
    expect(sourceById('replay-5')).toBeNull()
    expect(sourceById('replay-x')).toBeNull()
    serviceSources.set([info('sim', 'sim', ['replay'])])
    expect(sourceById('replay-5@service:sim')).toBeNull()
  })
})

describe('回放换成经服务的那份', () => {
  const open = () =>
    setReplay(
      startReplay({ session: 11, scope: 'all', owner: 'p', start: WALL - 3_600_000, step: 60_000, speed: 1 }, WALL),
    )

  it('已连接的、有回放能力的经服务的源：回放数据源是 replay-N@service:sim；没有回放能力或没连就还是实时的', () => {
    serviceSources.set([info('sim', 'sim')])
    open()
    expect(activeSources(['service:sim']).map((source) => source.id)).toEqual(['replay-11@service:sim'])
    // 没连：没有能做回放的，回放接管不了。
    expect(activeSources([])).toEqual([])
    serviceSources.set([info('sim', 'sim', ['replay'])])
    expect(activeSources(['service:sim']).map((source) => source.id)).toEqual(['service:sim'])
  })

  it('能回放的交易所各接管各的（#394），不能回放的实时数据源照旧', () => {
    serviceSources.set([info('sim', 'sim'), info('binance', 'binance'), info('bare', 'bare', ['replay'])])
    open()
    expect(activeSources(['service:sim', 'service:binance', 'service:bare']).map((source) => source.id)).toEqual([
      'replay-11@service:sim',
      'replay-11@service:binance',
      'service:bare',
    ])
  })

  it('公式品种的数据源：每条腿都能回放才能回放', () => {
    serviceSources.set([info('sim', 'sim'), info('binance', 'binance'), info('bare', 'bare', ['replay'])])
    const connections = ['service:sim', 'service:binance', 'service:bare']
    const can = (ref: string) => canReplaySource(sourceFor(ref, connections)!)
    expect(can('A@sim/B@binance.FORMULA')).toBe(true)
    expect(can('A@sim/B@bare.FORMULA')).toBe(false)
  })

  it('canReplaySource：经服务的、服务声明了回放能力（不认交易所）', () => {
    serviceSources.set([info('sim', 'sim'), info('binance', 'binance'), info('bare', 'sim', ['replay'])])
    expect(canReplaySource(serviceSources.get('service:sim')!)).toBe(true)
    expect(canReplaySource(serviceSources.get('service:binance')!)).toBe(true)
    expect(canReplaySource(serviceSources.get('service:bare')!)).toBe(false)
  })
})

describe('Worker 里数据源的「现在」', () => {
  it('收到主线程的时钟读数以后，source.now() 跟着页面走，不是 Worker 自己的 Date.now()（#979）', () => {
    serviceSources.set([info('sim', 'sim')])
    const source = sourceById('service:sim')!
    expect(Math.abs(source.now() - Date.now())).toBeLessThan(1000)
    applyClockMessage({ type: 'clock', now: WALL })
    expect(Math.abs(source.now() - WALL)).toBeLessThan(1000)
  })
})
