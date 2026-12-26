// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { displayZone, setDisplayZone } from '../../time/current'
import type { PriceAlert } from '@katanaview/alerts'
import type { Layer, LayerParams, PanelInstance } from '../kit/types'
import {
  conditionText,
  detailText,
  expiryText,
  formatLevel,
  logCsv,
  missedText,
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
  it('没在看的写原因；指标改过的写原来是什么；图上删了的写明', () => {
    const watch = {
      label: 'RSI 21',
      interval: 'M5',
      timing: 'close',
      followed: null,
      orphan: false,
    } as unknown as NonNullable<PriceAlert['watch']>
    const line = (more: object, fault: Parameters<typeof detailText>[1] = null) =>
      detailText(alert('a', { watch: { ...watch, ...more } }), fault)
    expect(line({})).toBe('5m 收盘后 · 触发一次')
    expect(line({}, { code: 'script', detail: 'x is not defined' })).toBe('脚本跑不起来：x is not defined')
    expect(line({}, { code: 'offline', since: 0 })).toMatch(/^从 .+ 起 · 行情断了/)
    expect(line({ followed: { at: 1, from: 'RSI 14' } })).toBe('5m 收盘后 · 触发一次 · 跟着图上改了（原来是 RSI 14）')
    expect(line({ orphan: true })).toContain('图上已经删了')
    expect(line({ timing: 'live' }, { code: 'offline', since: 0 })).toMatch(/断开那段不补$/)
    expect(line({}, { code: 'polling', since: 0 })).toBe('5m 收盘后 · 触发一次 · 推送断了，靠定时取数，可能晚一会儿')
    expect(line({}, { code: 'settling', since: 0 })).toBe('已经到期，等后面几根收了把最后一根判完就停')
  })

  it('跳过去的 K 线后来又到了：写哪根、按完整数据该不该响', () => {
    const base = { label: '价格', interval: 'M1', timing: 'close' as const, bar: 0, value: 80, bound: 70 }
    const text = (late: object) =>
      missedText({ watch: { ...base, late: { count: 1, from: 0, to: 0, hits: 1, ...late } } })
    expect(text({})).toMatch(/那根后来才到，按完整数据应响$/)
    expect(text({ hits: 0 })).toMatch(/按完整数据不应响$/)
    expect(text({ count: 3, to: 120_000, hits: 2 })).toMatch(/的 3 根后来才到，按完整数据应响 2 次$/)
  })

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
    expect(head).toBe('时刻,品种,条件,成交价')
    expect(row).toMatch(/^1970-01-01T\d\d:00:00(Z|[+-]\d\d:\d\d),SIM1USDT-PERP\.SIM,上穿 96500,96512\.5$/)
  })
})
