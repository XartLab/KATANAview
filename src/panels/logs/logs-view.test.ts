// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  createLog,
  decodeLogSettings,
  feedSourceId,
  LOG_LEVELS,
  registerFeedLabel,
  type LogEntry,
} from '../../logging/log'
import { sourceOptions, addedAbove, exportFile, visibleRows } from './logs-view'

const sample = () => {
  let time = 0
  const log = createLog({ now: () => time++ })
  log.setLevel('app', 'debug')
  log.info('workspace', '新建工作区：Tab 2')
  log.error('connections.data', '品种目录拉取失败：后端 502')
  log.warn('connections.agent', '连不上 OpenAlice')
  log.debug('panel', '渲染了一帧')
  log.info('alerts', '提醒触发：SIM1USDT-PERP.SIM 上穿 100')
  return log.entries()
}
const all = { levels: LOG_LEVELS.slice(), source: 'all', query: '' }

describe('哪些行显示', () => {
  it('最新的在前', () => {
    expect(visibleRows(sample(), all).map((row) => row.source)).toEqual([
      'alerts',
      'panel',
      'connections.agent',
      'connections.data',
      'workspace',
    ])
  })

  it('级别开关：关掉的级别不显示', () => {
    expect(visibleRows(sample(), { ...all, levels: ['error', 'warn'] }).map((row) => row.level)).toEqual([
      'warn',
      'error',
    ])
    expect(visibleRows(sample(), { ...all, levels: [] })).toEqual([])
    expect(visibleRows(sample(), { ...all, levels: ['debug'] }).map((row) => row.message)).toEqual(['渲染了一帧'])
  })

  it('来源筛选：选父来源连子来源一起显示，选子来源只显示它', () => {
    expect(visibleRows(sample(), { ...all, source: 'connections' }).map((row) => row.source)).toEqual([
      'connections.agent',
      'connections.data',
    ])
    expect(visibleRows(sample(), { ...all, source: 'connections.data' }).map((row) => row.level)).toEqual(['error'])
    expect(visibleRows(sample(), { ...all, source: 'app' })).toHaveLength(5)
  })

  it('搜索只看消息、不分大小写、前后空格不算', () => {
    expect(visibleRows(sample(), { ...all, query: ' openalice ' }).map((row) => row.source)).toEqual([
      'connections.agent',
    ])
    expect(visibleRows(sample(), { ...all, query: 'sim1usdt' })).toHaveLength(1)
    // 来源名不在搜索范围里。
    expect(visibleRows(sample(), { ...all, query: '工作区' }).map((row) => row.source)).toEqual(['workspace'])
    expect(visibleRows(sample(), { ...all, query: 'alerts' })).toEqual([])
  })

  it('三个条件一起算', () => {
    expect(visibleRows(sample(), { levels: ['info'], source: 'app', query: '提醒' }).map((row) => row.source)).toEqual([
      'alerts',
    ])
  })

  it('来源筛选的选项是整棵树，子来源缩进', () => {
    expect(sourceOptions()[0]).toEqual(['all', '全部来源'])
    expect(sourceOptions().find(([id]) => id === 'connections.data')?.[1]).toBe('　　数据源')
  })
})

describe('行情源作为来源（#1666）', () => {
  const feedSample = () => {
    registerFeedLabel('sim', '模拟行情')
    registerFeedLabel('binance', '币安')
    let time = 0
    const log = createLog({ now: () => time++ })
    log.info(feedSourceId('sim'), '已连接')
    log.warn(feedSourceId('binance'), '重连中：已开启，行情通道断开了，正在重连')
    log.error('connections.data', '品种目录拉取失败：后端 502')
    log.info('connections.service', '已连接本机服务（版本 0.1.0）')
    return log.entries()
  }

  it('来源下拉里数据源下面列出登记过名字的行情源，缩进一级', () => {
    feedSample()
    const options = sourceOptions()
    const data = options.findIndex(([id]) => id === 'connections.data')
    expect(options.slice(data, data + 3)).toEqual([
      ['connections.data', '　　数据源'],
      ['connections.data.binance', '　　　币安'],
      ['connections.data.sim', '　　　模拟行情'],
    ])
  })

  it('选一个行情源只看它；选「数据源」连行情源一起；选「本机服务」不含行情源', () => {
    const rows = feedSample()
    const sources = (source: string) => visibleRows(rows, { ...all, source }).map((row) => row.source)
    expect(sources('connections.data.sim')).toEqual(['connections.data.sim'])
    expect(sources('connections.data')).toEqual([
      'connections.data',
      'connections.data.binance',
      'connections.data.sim',
    ])
    expect(sources('connections.service')).toEqual(['connections.service'])
  })

  it('级别筛选照样管行情源的行：只看警告以上', () => {
    const rows = feedSample()
    expect(
      visibleRows(rows, { ...all, levels: ['error', 'warn'], source: 'connections.data' }).map((row) => row.level),
    ).toEqual(['error', 'warn'])
  })

  it('行情源的级别可以单独设，默认继承「数据源」；存的设置读回来不丢', () => {
    registerFeedLabel('sim', '模拟行情')
    const log = createLog({ now: () => 0 })
    log.setLevel(feedSourceId('sim'), 'debug')
    log.debug(feedSourceId('sim'), '细节')
    log.debug(feedSourceId('binance'), '细节')
    expect(log.entries().map((entry) => entry.source)).toEqual([feedSourceId('sim')])
    expect(decodeLogSettings({ levels: { [feedSourceId('sim')]: 'debug', 'no.such': 'debug' } }).levels).toEqual({
      [feedSourceId('sim')]: 'debug',
    })
  })
})

describe('自动滚动关着时稳住视线', () => {
  const row = (id: number): LogEntry => ({ id, at: id, level: 'info', source: 'app', message: String(id) })
  it('原来最上面那行现在排第几，就是上面多出来的行数', () => {
    expect(addedAbove([row(9), row(8), row(7)], 7)).toBe(2)
    expect(addedAbove([row(7)], 7)).toBe(0)
  })
  it('找不到（筛选变了、被挤掉了）或原来就没有行：null', () => {
    expect(addedAbove([row(9)], 7)).toBeNull()
    expect(addedAbove([row(9)], null)).toBeNull()
  })
})

describe('导出', () => {
  it('文件名带导出时刻，内容是全部日志（最新的在前）', () => {
    const file = exportFile(sample(), Date.UTC(2026, 9, 11, 3, 4, 5, 678), 'utc')
    expect(file.name).toBe('katana-logs-2026-10-11T03-04-05.txt')
    expect(exportFile(sample(), Date.UTC(2026, 9, 11, 3, 4, 5, 678), 'Asia/Shanghai').name).toBe(
      'katana-logs-2026-10-11T11-04-05.txt',
    )
    expect(file.text.split('\n')).toHaveLength(5)
    expect(file.text.split('\n')[0]).toContain('\t信息\t提醒\t提醒触发：SIM1USDT-PERP.SIM 上穿 100')
  })
})
