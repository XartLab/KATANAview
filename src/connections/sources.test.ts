import { CAPABILITY_IDS, type CapabilityId, type SourceInfo } from '@katanaview/market/wire'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { setReplay, startReplay } from './replay'
import { serviceSources } from './service-sources'
import { activeSources, connectedSources, isDataSourceId, listDataSources, sourceById } from './sources'

// 经本机服务的数据源怎么并进应用的数据源清单：id、去重（同一个交易所只出一份行情）、回放换成经服务的那份、Worker 按 id 认得。

const WALL = Date.UTC(2026, 9, 8, 3)

function info(id: string, venue: string, without: readonly CapabilityId[] = []): SourceInfo {
  return {
    id,
    venue,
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
  setReplay(null)
  serviceSources.set([])
})

describe('数据源 id 与清单', () => {
  it('认进程内的和 service: 开头的；服务还没连上时存下来的 service:xxx 也认，空名字、过长的不认', () => {
    expect(isDataSourceId('sim')).toBe(true)
    expect(isDataSourceId('service:sim')).toBe(true)
    expect(isDataSourceId('service:')).toBe(false)
    expect(isDataSourceId(`service:${'x'.repeat(80)}`)).toBe(false)
    expect(isDataSourceId('nope')).toBe(false)
  })

  it('连接窗列的是进程内的加服务报的；服务没报时只有进程内的', () => {
    const before = listDataSources().map((source) => source.id)
    expect(before).toEqual(['sim'])
    serviceSources.set([info('sim', 'sim')])
    expect(listDataSources().map((source) => source.id)).toEqual(['sim', 'service:sim'])
  })
})

describe('同一个交易所只出一份行情', () => {
  it('两个都开着：经服务的优先，进程内的不再出数；只开一个就是那一个；别的交易所互不影响', () => {
    serviceSources.set([info('sim', 'sim'), info('other', 'other')])
    expect(connectedSources(['sim', 'service:sim']).map((source) => source.id)).toEqual(['service:sim'])
    expect(connectedSources(['sim']).map((source) => source.id)).toEqual(['sim'])
    expect(connectedSources(['service:sim']).map((source) => source.id)).toEqual(['service:sim'])
    expect(connectedSources(['sim', 'service:other']).map((source) => source.id)).toEqual(['sim', 'service:other'])
    // 服务还没报这个源（没连上）：存下来的 id 不出数，回来才出。
    serviceSources.set([])
    expect(connectedSources(['sim', 'service:sim']).map((source) => source.id)).toEqual(['sim'])
  })
})

describe('按 id 取数据源（Worker）', () => {
  it('service:sim 在清单到了以后才认得', () => {
    expect(sourceById('service:sim')).toBeNull()
    serviceSources.set([info('sim', 'sim')])
    expect(sourceById('service:sim')?.name).toBe('sim（本机服务）')
  })

  it('replay-N 是进程内的，replay-N@service:sim 是经服务的；认不得的是 null', () => {
    expect(sourceById('replay-5')?.id).toBe('replay-5')
    expect(sourceById('replay-5@service:sim')).toBeNull()
    serviceSources.set([info('sim', 'sim')])
    expect(sourceById('replay-5@service:sim')).toMatchObject({ id: 'replay-5@service:sim', replay: true })
    expect(sourceById('replay-5@service:nope')).toBeNull()
    expect(sourceById('replay-x')).toBeNull()
  })
})

describe('回放换成经服务的那份', () => {
  const open = () =>
    setReplay(
      startReplay({ session: 11, scope: 'all', owner: 'p', start: WALL - 3_600_000, step: 60_000, speed: 1 }, WALL),
    )

  it('经服务的源开着且有回放能力：回放数据源是 replay-N@service:sim；没有回放能力就还是进程内的 replay-N', () => {
    serviceSources.set([info('sim', 'sim')])
    open()
    expect(activeSources(['service:sim']).map((source) => source.id)).toEqual(['replay-11@service:sim'])
    expect(activeSources(['sim', 'service:sim']).map((source) => source.id)).toEqual(['replay-11@service:sim'])
    // 没连经服务的源：进程内的回放。
    expect(activeSources(['sim']).map((source) => source.id)).toEqual(['replay-11'])
    serviceSources.set([info('sim', 'sim', ['replay'])])
    expect(activeSources(['service:sim']).map((source) => source.id)).toEqual(['replay-11'])
  })
})
