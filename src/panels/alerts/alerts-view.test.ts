// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { displayZone, setDisplayZone } from '../../time/current'
import type { AlertTrigger, PriceAlert } from '@katanaview/alerts'
import type { Layer, LayerParams, PanelInstance } from '../kit/types'
import {
  conditionText,
  expiryText,
  filterLog,
  formatLevel,
  hitText,
  isLogRange,
  logChoices,
  logCsv,
  NO_FILTER,
  repeatText,
  symbolCode,
  tapeAlertRows,
  timeText,
  visibleAlerts,
} from './alerts-view'

const alert = (id: string, patch: Partial<PriceAlert> = {}): PriceAlert => ({
  id,
  symbol: 'SIM1USDT-PERP.SIM',
  condition: 'above',
  price: 96500,
  upper: null,
  window: null,
  repeat: 'once',
  expiresAt: null,
  note: '',
  status: 'active',
  createdAt: 0,
  armedAt: 0,
  triggeredAt: null,
  ...patch,
})

describe('提醒面板的写法', () => {
  it('按状态筛，新建的在前', () => {
    const alerts = [
      alert('a', { createdAt: 1 }),
      alert('b', { createdAt: 3, status: 'stopped' }),
      alert('c', { createdAt: 2 }),
      alert('d', { createdAt: 2 }),
    ]
    expect(visibleAlerts(alerts, 'all').map((item) => item.id)).toEqual(['b', 'd', 'c', 'a'])
    expect(visibleAlerts(alerts, 'active').map((item) => item.id)).toEqual(['d', 'c', 'a'])
    expect(visibleAlerts(alerts, 'expired')).toEqual([])
  })

  it('条件写成「上穿 96,500.0」；价格按精度，不知道精度照原样；品种只写代码；没有的时刻是「—」', () => {
    expect(conditionText(alert('a'), 1)).toBe('上穿 96,500.0')
    expect(conditionText(alert('a', { condition: 'below', price: 0.25441 }), null)).toBe('下穿 0.25441')
    expect(formatLevel(1234.5, null)).toBe('1,234.5')
    expect(symbolCode('SIM1USDT-PERP.SIM')).toBe('SIM1USDT.P')
    expect(timeText(null)).toBe('—')
    expect(expiryText(alert('a'))).toBe('不过期')
  })

  it.each([
    ['utc', '10月8日 19:05'],
    ['Asia/Shanghai', '10月9日 03:05'],
  ] as const)('到期与触发时刻按显示时区 %s 写，不依赖测试机器时区', (zone, expected) => {
    const previousZone = displayZone()
    try {
      setDisplayZone(zone)
      const time = Date.UTC(2026, 9, 8, 19, 5)
      expect(expiryText(alert('a', { expiresAt: time }))).toBe(expected)
      expect(timeText(time)).toBe(expected)
    } finally {
      setDisplayZone(previousZone)
    }
  })
})

describe('Smart Tape 提醒进提醒列表', () => {
  const widget = (
    id: string,
    kind: PanelInstance['kind'],
    layers: Layer[],
    patch: Partial<PanelInstance> = {},
  ): PanelInstance => ({
    id,
    kind,
    symbol: 'SIM1USDT-PERP.SIM',
    group: null,
    config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers, template: null },
    ...patch,
  })
  const layer = (id: string, params: LayerParams, hidden = false): Layer => ({ id, ref: 'alert', hidden, params })

  it('列出各工作区 Smart Tape 的每条提醒（关着的也在），按先后；别的面板、别的图层不算', () => {
    const rows = tapeAlertRows({
      workspaces: [
        {
          id: 'w1',
          name: '盯盘',
          layout: {
            panes: [
              {
                widgets: [
                  widget('chart', 'chart', [{ id: 'ma', ref: 'ma', hidden: false }]),
                  widget('t1', 'smartTape', [
                    layer('a1', { mode: 'cumulative', min: 5 }),
                    layer('a2', { mode: 'bestBid', min: 1, max: 3, sound: true, tone: 'high', color: '#00ff00' }, true),
                  ]),
                ],
              },
              { widgets: [widget('t3', 'smartTape', [layer('c1', {})])] },
            ],
          },
        },
        {
          id: 'w2',
          name: '复盘',
          layout: {
            panes: [
              { widgets: [] },
              {
                widgets: [
                  widget('t2', 'smartTape', [layer('b1', {})], {
                    symbol: null,
                    title: '大单',
                    config: {
                      settings: { units: 'base' },
                      columns: [],
                      toolbar: { hidden: [], order: [] },
                      layers: [layer('b1', { min: 2 })],
                      template: null,
                    },
                  }),
                ],
              },
            ],
          },
        },
      ],
    })
    expect(rows).toEqual([
      // 序号跟磁带工具条里的一样；同一工作区有几台没改名的磁带，带上第几台。
      {
        widgetId: 't1',
        layerId: 'a1',
        where: '盯盘 · 磁带 1',
        symbol: 'SIM1USDT-PERP.SIM',
        label: '1. 累计成交 ≥ 5',
        unit: '美元',
        color: '#ffc03a',
        tone: null,
        on: true,
      },
      // 挂单量总按币；关着的提醒也列出来，开关是关的。
      {
        widgetId: 't1',
        layerId: 'a2',
        where: '盯盘 · 磁带 1',
        symbol: 'SIM1USDT-PERP.SIM',
        label: '2. 买一挂单量 1–3',
        unit: '币',
        color: '#00ff00',
        tone: '高音',
        on: false,
      },
      {
        widgetId: 't3',
        layerId: 'c1',
        where: '盯盘 · 磁带 2',
        symbol: 'SIM1USDT-PERP.SIM',
        label: '1. 累计成交（没设量）',
        unit: '美元',
        color: '#ffc03a',
        tone: null,
        on: true,
      },
      // 磁带改过名的带上名字；数量单位改成币的按币。
      {
        widgetId: 't2',
        layerId: 'b1',
        where: '复盘 · 大单',
        symbol: null,
        label: '1. 累计成交 ≥ 2',
        unit: '币',
        color: '#ffc03a',
        tone: null,
        on: true,
      },
    ])
  })

  it('通道、移动类的条件写法；触发方式；触发记录导出 CSV（时刻 ISO、价不加千分位）', () => {
    expect(conditionText(alert('a', { condition: 'enter', price: 95000, upper: 96000 }), 1)).toBe(
      '进入通道 95,000.0–96,000.0',
    )
    expect(repeatText(alert('a', { repeat: 'minute' }))).toBe('每分钟最多一次')
    const csv = logCsv([
      {
        id: 't',
        alert: 'a',
        symbol: 'SIM1USDT-PERP.SIM',
        condition: 'above',
        price: 96500,
        upper: null,
        window: null,
        at: 0,
        last: 96512.5,
      },
    ])
    const [head, row] = csv.trim().split('\n')
    expect(head).toBe('时刻,品种,条件,成交价,命中时')
    expect(row).toMatch(/^1970-01-01T\d\d:00:00(Z|[+-]\d\d:\d\d),SIM1USDT-PERP\.SIM,上穿 96500,96512\.5,$/)
  })
})

describe('触发记录的筛选', () => {
  const DAY = 86_400_000
  const NOW = Date.UTC(2026, 11, 21, 2)
  const hit = (id: string, patch: Partial<AlertTrigger>): AlertTrigger => ({
    id,
    alert: 'a',
    symbol: '605990.XSHG',
    condition: 'above',
    price: 18,
    upper: null,
    window: null,
    at: NOW,
    last: 18.01,
    ...patch,
  })
  const log = [
    hit('t1', { at: NOW - 60_000, condition: 'chgAbove', price: 3, reading: 3.0249 }),
    hit('t2', {
      at: NOW - 90 * 60_000,
      symbol: 'SIM1USDT-PERP.SIM',
      condition: 'avgBelow',
      price: 0,
      reading: 18.23456,
    }),
    hit('t3', { at: NOW - DAY, condition: 'inside', price: 17, upper: 19 }),
    hit('t4', { at: NOW - 8 * DAY }),
  ]
  const ids = (filter: Partial<typeof NO_FILTER>) =>
    filterLog(log, { ...NO_FILTER, ...filter }, NOW).map((item) => item.id)
  const inShanghai = (run: () => void) => {
    const before = displayZone()
    setDisplayZone('Asia/Shanghai')
    try {
      run()
    } finally {
      setDisplayZone(before)
    }
  }

  it('条件类型、品种、时间一起满足才留下，先后不变', () =>
    inShanghai(() => {
      expect(ids({})).toEqual(['t1', 't2', 't3', 't4'])
      expect(ids({ kind: 'change' })).toEqual(['t1'])
      expect(ids({ kind: 'average' })).toEqual(['t2'])
      expect(ids({ symbol: '605990.XSHG' })).toEqual(['t1', 't3', 't4'])
      expect(ids({ symbol: '605990.XSHG', kind: 'average' })).toEqual([])
      expect(ids({ range: 'hour' })).toEqual(['t1'])
      expect(ids({ range: 'today' })).toEqual(['t1', 't2'])
      expect(ids({ range: 'week' })).toEqual(['t1', 't2', 't3'])
      expect(ids({ range: '2026-12-20' })).toEqual(['t3'])
    }))

  it('下拉只列记录里有的品种与日子；正筛着的那一项记录里没有了也留着', () =>
    inShanghai(() => {
      expect(logChoices(log, NO_FILTER)).toEqual({
        symbols: ['605990.XSHG', 'SIM1USDT-PERP.SIM'],
        days: ['2026-12-21', '2026-12-20', '2026-12-13'],
      })
      expect(logChoices([], { kind: 'all', symbol: '605990.XSHG', range: '2026-12-20' })).toEqual({
        symbols: ['605990.XSHG'],
        days: ['2026-12-20'],
      })
      expect(logChoices(log, { ...NO_FILTER, range: 'today' }).days).toHaveLength(3)
      expect(['all', 'today', '2026-12-20'].every(isLogRange)).toBe(true)
      expect(isLogRange('since:1')).toBe(false)
    }))

  it('命中了什么：涨跌幅带正负号，均价按品种精度，价位类不重复写成交价', () => {
    expect(conditionText(log[0]!, 2)).toBe('日涨跌幅上穿 +3%')
    expect(hitText(log[0]!, 2)).toBe('涨跌幅 +3.02%')
    expect(conditionText(log[1]!, 2)).toBe('下穿分时均价')
    expect(hitText(log[1]!, 2)).toBe('均价 18.23')
    expect(hitText(log[2]!, 2)).toBeNull()
    const rows = logCsv(log).trim().split('\n')
    expect(rows[1]).toMatch(/,涨跌幅 \+3\.02%$/)
    expect(rows[2]).toMatch(/,均价 18\.23456$/)
    expect(rows[3]).toMatch(/,18\.01,$/)
  })
})
