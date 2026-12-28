// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { clockText } from '../chart/replay/replay'
import { formatDateTimeOrDash } from '../ledger-tables/journal-view'
import type { HostWorkspaces } from '../kit/host'
import { formatDateTime } from '../../time/format'
import { displayZone, setDisplayZone } from '../../time/current'
import { accountNameOf } from './replay-form'
import { replayZoneOf } from './replay-zone'

// 回放里时刻的时区（#253）：回放控制条的读数（chart/replay clockText）与回放交易面板里的时刻（formatDateTime、账户名）是同一个写法，
// 时区照图表时间轴的设置（跟随全局 / 交易所 / UTC / 本地）。测试的 TZ 不是 UTC 时才测得出差别：下面的本地时刻按当前机器的时区手算。

const T = Date.UTC(2026, 0, 5, 10, 30, 15)
const localText = (time: number) => {
  const date = new Date(time)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

const chart = (id: string, symbol: string | null, settings: Record<string, unknown> = {}) => ({
  id,
  kind: 'chart' as const,
  symbol,
  group: null,
  config: { settings, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
})
const workspaces = (...widgets: ReturnType<typeof chart>[]): HostWorkspaces['workspaces'] =>
  [{ id: 'w', name: 'w', layout: { panes: [{ widgets }] } }] as unknown as HostWorkspaces['workspaces']

describe('时刻的写法', () => {
  it('UTC 写 UTC 的年月日时分秒；本地写本地的（当前机器的时区）', () => {
    expect(formatDateTime(T, 'utc')).toBe('2026-01-05 10:30:15')
    expect(formatDateTime(T, 'local')).toBe(localText(T))
    expect(formatDateTime(T, 'Asia/Shanghai')).toBe('2026-01-05 18:30:15')
  })

  it('控制条的读数、面板里的时刻、账户名：同一个时区设置下是同一段文字', () => {
    for (const zone of ['local', 'utc'] as const) {
      expect(formatDateTimeOrDash(T, zone)).toBe(clockText(T, zone))
      expect(accountNameOf('SIM1USDT-PERP.SIM', T, zone)).toBe(`回放 SIM1USDT.P ${clockText(T, zone)}`)
    }
  })

  it.each([
    ['local', localText(T)],
    ['utc', '2026-01-05 10:30:15'],
    ['Asia/Shanghai', '2026-01-05 18:30:15'],
  ] as const)('交易日志的写法不传时区跟全局显示时区（%s）', (zone, expected) => {
    const previousZone = displayZone()
    try {
      setDisplayZone(zone)
      expect(formatDateTimeOrDash(T)).toBe(expected)
      expect(formatDateTimeOrDash(null)).toBe('—')
    } finally {
      setDisplayZone(previousZone)
    }
  })
})

describe('回放交易面板用哪个时区', () => {
  it('正在回放：看发起回放的那张图的设置，不看别的图', () => {
    const all = workspaces(chart('a', 'X.SIM', { timezone: 'utc' }), chart('b', 'X.SIM', { timezone: 'local' }))
    expect(replayZoneOf(all, 'a', 'X.SIM')).toBe('utc')
    expect(replayZoneOf(all, 'b', 'X.SIM')).toBe('local')
  })

  it('没在回放（结果弹窗、暂停着的列表）：找画着这个品种的图', () => {
    const all = workspaces(chart('a', 'Y.SIM', { timezone: 'local' }), chart('b', 'X.SIM', { timezone: 'utc' }))
    expect(replayZoneOf(all, null, 'X.SIM')).toBe('utc')
    // 发起回放的那张图已经关掉了：同样退到按品种找
    expect(replayZoneOf(all, 'gone', 'X.SIM')).toBe('utc')
  })

  it('图上没改过时区设置：默认跟随全局显示时区；一张图都没有也是；选交易所用品种所在交易所的时区（模拟市场是 UTC）', () => {
    expect(replayZoneOf(workspaces(chart('a', 'X.SIM')), 'a', 'X.SIM', 'Asia/Shanghai')).toBe('Asia/Shanghai')
    expect(replayZoneOf(workspaces(), null, null, 'America/New_York')).toBe('America/New_York')
    expect(replayZoneOf(workspaces(chart('a', 'X.SIM', { timezone: 'exchange' })), 'a', 'X.SIM', 'Asia/Shanghai')).toBe(
      'utc',
    )
  })
})
