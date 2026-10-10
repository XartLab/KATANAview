import { describe, expect, it } from 'vite-plus/test'
import { createLog, LOG_LEVELS, type LogEntry } from '../../logging/log'
import { ROW_HEIGHT, SOURCE_OPTIONS, addedAbove, exportFile, visibleRows, windowRange } from './logs-view'

const sample = () => {
  let time = 0
  const log = createLog({ now: () => time++ })
  log.setLevel('app', 'debug')
  log.info('workspace', '新建工作区：Tab 2')
  log.error('connections.data', '品种目录拉取失败：后端 502')
  log.warn('connections.agent', '连不上 OpenAlice')
  log.debug('panel', '渲染了一帧')
  log.info('alerts', '告警触发：SIM1USDT.P@sim 上穿 100')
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
    expect(visibleRows(sample(), { levels: ['info'], source: 'app', query: '告警' }).map((row) => row.source)).toEqual([
      'alerts',
    ])
  })

  it('来源筛选的选项是整棵树，子来源缩进', () => {
    expect(SOURCE_OPTIONS[0]).toEqual(['all', '全部来源'])
    expect(SOURCE_OPTIONS.find(([id]) => id === 'connections.data')?.[1]).toBe('　　数据源')
  })
})

describe('只画看得见的一段', () => {
  it('从滚动位置到视口底，上下各多画几行；夹在 0 到总行数之间', () => {
    expect(windowRange(0, 220, 1000)).toEqual({ start: 0, end: 10 + 8 })
    expect(windowRange(ROW_HEIGHT * 100, 220, 1000)).toEqual({ start: 92, end: 118 })
    expect(windowRange(ROW_HEIGHT * 995, 220, 1000)).toEqual({ start: 987, end: 1000 })
    expect(windowRange(0, 220, 3)).toEqual({ start: 0, end: 3 })
    expect(windowRange(0, 0, 0)).toEqual({ start: 0, end: 0 })
  })

  it('一万行也只画几十行', () => {
    const { start, end } = windowRange(ROW_HEIGHT * 5000, 440, 10_000)
    expect(end - start).toBeLessThan(40)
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
    const file = exportFile(sample(), Date.UTC(2026, 9, 11, 3, 4, 5, 678))
    expect(file.name).toBe('katana-logs-2026-10-11T03-04-05.txt')
    expect(file.text.split('\n')).toHaveLength(5)
    expect(file.text.split('\n')[0]).toContain('\t信息\t告警\t告警触发：SIM1USDT.P@sim 上穿 100')
  })
})
