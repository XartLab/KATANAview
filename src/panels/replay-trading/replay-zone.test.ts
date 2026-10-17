// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { clockText } from '../chart/replay'
import { formatDateTime } from '../journal/journal-view'
import type { HostWorkspaces } from '../kit/host'
import { formatZoned } from '../kit/zone-time'
import { accountNameOf } from './replay-form'
import { replayZoneOf } from './replay-zone'

// 回放里时刻的时区（#253）：回放控制条的读数（chart/replay clockText）与回放交易面板里的时刻（formatDateTime、账户名）是同一个写法，
// 时区照图表时间轴的设置（本地 / UTC）。测试的 TZ 不是 UTC 时才测得出差别：下面的本地时刻按当前机器的时区手算。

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
    expect(formatZoned(T, 'utc')).toBe('2026-01-05 10:30:15')
    expect(formatZoned(T, 'local')).toBe(localText(T))
  })

  it('控制条的读数、面板里的时刻、账户名：同一个时区设置下是同一段文字', () => {
    for (const zone of ['local', 'utc'] as const) {
      expect(formatDateTime(T, zone)).toBe(clockText(T, zone))
      expect(accountNameOf('SIM1USDT.P@sim', T, zone)).toBe(`回放 SIM1USDT.P ${clockText(T, zone)}`)
    }
  })

  it('交易日志的 formatDateTime 不传时区还是本地', () => {
    expect(formatDateTime(T)).toBe(localText(T))
    expect(formatDateTime(null)).toBe('—')
  })
})

describe('回放交易面板用哪个时区', () => {
  it('正在回放：看发起回放的那张图的设置，不看别的图', () => {
    const all = workspaces(chart('a', 'X@sim', { timezone: 'utc' }), chart('b', 'X@sim', { timezone: 'local' }))
    expect(replayZoneOf(all, 'a', 'X@sim')).toBe('utc')
    expect(replayZoneOf(all, 'b', 'X@sim')).toBe('local')
  })

  it('没在回放（结果弹窗、暂停着的列表）：找画着这个品种的图', () => {
    const all = workspaces(chart('a', 'Y@sim', { timezone: 'local' }), chart('b', 'X@sim', { timezone: 'utc' }))
    expect(replayZoneOf(all, null, 'X@sim')).toBe('utc')
    // 发起回放的那张图已经关掉了：同样退到按品种找
    expect(replayZoneOf(all, 'gone', 'X@sim')).toBe('utc')
  })

  it('图上没改过时区设置：用图表设置的默认值（本地）；一张图都没有也是默认值', () => {
    expect(replayZoneOf(workspaces(chart('a', 'X@sim')), 'a', 'X@sim')).toBe('local')
    expect(replayZoneOf(workspaces(), null, null)).toBe('local')
  })
})
