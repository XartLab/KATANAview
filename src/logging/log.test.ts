// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { describe, expect, it, vi } from 'vite-plus/test'
import { exportText } from './export'
import { installGlobalLogging } from './global'
import { createLog, decodeLogSettings, effectiveLevel, LOG_SETTINGS_KEY, type LogStorage } from './log'

const memory = (): LogStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

describe('日志', () => {
  it('每条带时间、来源、级别、消息，编号递增', () => {
    let time = 1000
    const log = createLog({ now: () => time++ })
    log.info('workspace', '新建工作区')
    log.error('connections.data', '连接失败', { code: 500 })
    expect(log.entries()).toEqual([
      { id: 1, at: 1000, level: 'info', source: 'workspace', message: '新建工作区' },
      { id: 2, at: 1001, level: 'error', source: 'connections.data', message: '连接失败', data: { code: 500 } },
    ])
  })

  it('没有新日志时 entries() 是同一个数组，写一条换一个并通知订阅者', () => {
    const log = createLog()
    const before = log.entries()
    expect(log.entries()).toBe(before)
    const listener = vi.fn()
    const stop = log.subscribe(listener)
    log.info('app', 'a')
    expect(log.entries()).not.toBe(before)
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
    log.info('app', 'b')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('默认只记到信息：调试不记；来源设成调试后才记', () => {
    const log = createLog()
    log.debug('workspace', '细节')
    expect(log.entries()).toEqual([])
    log.setLevel('workspace', 'debug')
    log.debug('workspace', '细节')
    expect(log.entries().map((entry) => entry.message)).toEqual(['细节'])
  })

  it('子来源默认继承上一级，自己设了就用自己的', () => {
    const levels = { connections: 'warn' } as const
    expect(effectiveLevel(levels, 'connections.data')).toBe('warn')
    expect(effectiveLevel(levels, 'alerts')).toBe('info')
    expect(effectiveLevel({ ...levels, 'connections.data': 'debug' }, 'connections.data')).toBe('debug')
    expect(effectiveLevel({ app: 'error' }, 'panel')).toBe('error')
    const log = createLog()
    log.setLevel('connections', 'warn')
    log.info('connections.agent', '继承了警告，信息不记')
    log.warn('connections.agent', '警告要记')
    expect(log.entries().map((entry) => entry.message)).toEqual(['警告要记'])
    log.setLevel('connections', null)
    log.info('connections.agent', '改回继承，信息又记了')
    expect(log.entries()).toHaveLength(2)
  })

  it('超过保留行数丢最旧的；调小保留行数立刻裁掉', () => {
    const log = createLog()
    log.setMaxRows(10)
    for (let index = 0; index < 13; index++) log.info('app', `第 ${index} 条`)
    expect(log.entries()).toHaveLength(10)
    expect(log.entries()[0].message).toBe('第 3 条')
    log.setMaxRows(10_000_000)
    expect(log.settings().maxRows).toBe(50_000)
    log.setMaxRows(1)
    expect(log.settings().maxRows).toBe(10)
  })

  it('已经记了很多，再调小保留行数，立刻裁掉最旧的', () => {
    const log = createLog()
    for (let index = 0; index < 30; index++) log.info('app', `第 ${index} 条`)
    log.setMaxRows(12)
    expect(log.entries()).toHaveLength(12)
    expect(log.entries()[0].message).toBe('第 18 条')
  })

  it('默认保留 1000 行', () => {
    const log = createLog()
    for (let index = 0; index < 1005; index++) log.info('app', String(index))
    expect(log.entries()).toHaveLength(1000)
    expect(log.entries()[0].message).toBe('5')
  })

  it('设置存进本机存储，下次读回来；存储坏了或读不出来就用默认', () => {
    const storage = memory()
    const log = createLog({ storage })
    log.setLevel('alerts', 'error')
    log.setMaxRows(200)
    expect(createLog({ storage }).settings()).toEqual({ levels: { alerts: 'error' }, maxRows: 200 })
    storage.data.set(LOG_SETTINGS_KEY, '{坏的')
    expect(createLog({ storage }).settings()).toEqual({ levels: {}, maxRows: 1000 })
    const broken: LogStorage = {
      getItem: () => {
        throw new Error('no')
      },
      setItem: () => {
        throw new Error('no')
      },
    }
    const inMemory = createLog({ storage: broken })
    inMemory.setMaxRows(300)
    expect(inMemory.settings().maxRows).toBe(300)
  })

  it('读设置时丢掉不认识的来源与级别', () => {
    expect(decodeLogSettings({ levels: { alerts: 'warn', nope: 'warn', panel: 'loud' }, maxRows: 'x' })).toEqual({
      levels: { alerts: 'warn' },
      maxRows: 1000,
    })
  })

  it('clear 清空', () => {
    const log = createLog()
    log.info('app', 'a')
    log.clear()
    expect(log.entries()).toEqual([])
  })
})

describe('导出', () => {
  it('一行一条，最新的在前，时间是 ISO（带偏移，按显示时区），换行压成空格', () => {
    const log = createLog({ now: () => Date.UTC(2026, 9, 11, 3, 4, 5, 6) })
    log.info('workspace', '新建')
    log.warn('connections.data', '第一行\n第二行')
    expect(exportText(log.entries(), 'utc')).toBe(
      '2026-10-11T03:04:05.006Z\t警告\t数据源\t第一行 第二行\n2026-10-11T03:04:05.006Z\t信息\t工作区\t新建',
    )
    expect(exportText(log.entries(), 'Asia/Shanghai').split('\n')[1]).toBe(
      '2026-10-11T11:04:05.006+08:00\t信息\t工作区\t新建',
    )
  })
})

describe('全局异常', () => {
  it('error 与 unhandledrejection 记成全局来源的错误；卸掉监听后不再记', () => {
    const target = new EventTarget() as unknown as Window
    const log = createLog()
    const stop = installGlobalLogging(target, log)
    const failure = new Error('炸了')
    const error = Object.assign(new Event('error'), { error: failure, message: '炸了', filename: 'a.js', lineno: 7 })
    target.dispatchEvent(error)
    target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('被拒绝') }))
    target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: '字符串原因' }))
    expect(log.entries().map((entry) => [entry.level, entry.source, entry.message])).toEqual([
      ['error', 'global', '未捕获的异常：炸了（a.js:7）'],
      ['error', 'global', '未处理的 Promise 拒绝：被拒绝'],
      ['error', 'global', '未处理的 Promise 拒绝：字符串原因'],
    ])
    expect(log.entries()[0].data).toEqual({ stack: failure.stack })
    stop()
    target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: 'x' }))
    expect(log.entries()).toHaveLength(3)
  })
})
