// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  ALERT_PLACEHOLDERS,
  alertContextFromTrigger,
  extractAlertPlaceholders,
  hasAlertPlaceholders,
  renderAlertMessage,
  type AlertTemplateContext,
} from './index.ts'

const AT = Date.UTC(2027, 0, 2, 9, 30, 0)
const NOW = Date.UTC(2027, 0, 2, 9, 30, 5)

const fullCtx: AlertTemplateContext = {
  symbol: 'BTCUSDT-PERP.BINANCE',
  condition: 'above',
  last: 100012.5,
  price: 100000,
  upper: null,
  at: AT,
  now: NOW,
  alertId: 'a-42',
  alertName: 'RSI 14',
  interval: 'M15',
  value: 71.25,
  bound: 70,
  ohlcv: { open: 99800, high: 100250, low: 99750, close: 100012.5, volume: 1234.5 },
  plots: [71.25, 65.5, null],
}

describe('告警消息占位符渲染（CAP-05）', () => {
  it('支持全部标准占位符与动态 plot_N', () => {
    expect(ALERT_PLACEHOLDERS).toContain('ticker')
    expect(ALERT_PLACEHOLDERS).toContain('plot_0')
    const rendered = renderAlertMessage(
      '{{symbol}}|{{ticker}}|{{exchange}}|{{interval}}|{{price}}|{{last}}|{{open}}|{{high}}|{{low}}|{{close}}|{{volume}}|{{value}}|{{bound}}|{{time}}|{{timenow}}|{{condition}}|{{alert.id}}|{{alert.name}}|{{plot_0}}|{{plot_1}}',
      fullCtx,
    )
    expect(rendered).toBe(
      [
        'BTCUSDT-PERP.BINANCE',
        'BTCUSDT-PERP',
        'BINANCE',
        'M15',
        '100000',
        '100012.5',
        '99800',
        '100250',
        '99750',
        '100012.5',
        '1234.5',
        '71.25',
        '70',
        '2027-01-02T09:30:00.000Z',
        '2027-01-02T09:30:05.000Z',
        'above',
        'a-42',
        'RSI 14',
        '71.25',
        '65.5',
      ].join('|'),
    )
  })

  it('无交易所后缀时 ticker 取整串、exchange 为空；无 OHLCV 时 close 回落到 last', () => {
    const tickCtx: AlertTemplateContext = {
      symbol: 'AAPL',
      condition: 'cross',
      last: 215.4,
      price: 215,
      at: AT,
    }
    expect(renderAlertMessage('{{ticker}}@{{exchange}}:{{close}}/{{open}}/{{interval}}', tickCtx)).toBe('AAPL@:215.4//')
  })

  it('允许花括号内带空格；未知键与原型链属性原样保留', () => {
    const out = renderAlertMessage(
      '{{ ticker }} {{unknown_var}} {{constructor}} {{__proto__}} {{toString}} {{plot_99}}',
      fullCtx,
    )
    expect(out).toBe('BTCUSDT-PERP {{unknown_var}} {{constructor}} {{__proto__}} {{toString}} {{plot_99}}')
  })

  it('JSON 转义模式对含引号与换行的字段安全转义，保证产物可 JSON.parse', () => {
    const ctx: AlertTemplateContext = {
      ...fullCtx,
      alertName: '突破"前高"\n测试\\路径',
    }
    const raw = renderAlertMessage(
      '{"ticker":"{{ticker}}","name":"{{alert.name}}","close":{{close}},"time":"{{time}}"}',
      ctx,
      { json: true },
    )
    expect(JSON.parse(raw)).toEqual({
      ticker: 'BTCUSDT-PERP',
      name: '突破"前高"\n测试\\路径',
      close: 100012.5,
      time: '2027-01-02T09:30:00.000Z',
    })
  })

  it('extractAlertPlaceholders 去重保序，hasAlertPlaceholders 正确判定', () => {
    expect(hasAlertPlaceholders('普通备注')).toBe(false)
    expect(hasAlertPlaceholders('BUY {{ ticker }} @ {{close}} ({{ticker}})')).toBe(true)
    expect(extractAlertPlaceholders('BUY {{ ticker }} @ {{close}} ({{ticker}})')).toEqual(['ticker', 'close'])
  })

  it('alertContextFromTrigger 将 TriggerWatch 的 value 与 ohlcv 映射为上下文与 plot_0', () => {
    const ctx = alertContextFromTrigger(
      {
        alert: 'a9',
        symbol: 'ETHUSDT.OKX',
        condition: 'above',
        price: 70,
        last: 3200,
        at: AT,
        watch: {
          label: 'RSI 14',
          interval: 'M5',
          bar: AT,
          value: 72.4,
          bound: 70,
          ohlcv: { open: 3180, high: 3210, low: 3175, close: 3200, volume: 880 },
        },
      },
      { now: NOW },
    )
    expect(renderAlertMessage('{{ticker}} {{interval}} {{alert.name}}={{plot_0}} O={{open}} V={{volume}}', ctx)).toBe(
      'ETHUSDT M5 RSI 14=72.4 O=3180 V=880',
    )
  })

  it('JSON 模式下引号外缺失数值回落为 null；未知占位符不触发 hasAlertPlaceholders；极端时间戳与点号边界不抛错', () => {
    const tickCtx: AlertTemplateContext = {
      symbol: 'BTC.',
      condition: 'cross',
      last: -0,
      price: 100,
      at: 9e15,
      plots: [undefined, 42],
      value: 55.5,
    }
    const jsonOut = renderAlertMessage(
      '{"ticker":"{{ticker}}","open":{{open}},"close":{{close}},"p0":{{plot_0}},"p1":{{plot_1}},"bad":"{{plot_00}}","t":"{{time}}"}',
      tickCtx,
      { json: true },
    )
    expect(JSON.parse(jsonOut)).toEqual({
      ticker: 'BTC.',
      open: null,
      close: 0,
      p0: 55.5,
      p1: 42,
      bad: '{{plot_00}}',
      t: '',
    })
    expect(hasAlertPlaceholders('check {{support}} and {{TODO}}')).toBe(false)
    expect(hasAlertPlaceholders('check {{plot_0}}')).toBe(true)
  })
})
