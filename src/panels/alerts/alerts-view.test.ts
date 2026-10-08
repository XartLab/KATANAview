import { describe, expect, it } from 'vitest'
import type { PriceAlert } from '../kit/alerts'
import { conditionText, expiryText, formatLevel, symbolCode, timeText, visibleAlerts } from './alerts-view'

const alert = (id: string, patch: Partial<PriceAlert> = {}): PriceAlert => ({
  id, symbol: 'SIM1USDT.P@sim', condition: 'above', price: 96500, repeat: 'once', expiresAt: null, note: '', status: 'active', createdAt: 0, armedAt: 0, triggeredAt: null, ...patch,
})

describe('告警面板的写法', () => {
  it('按状态筛，新建的在前', () => {
    const alerts = [alert('a', { createdAt: 1 }), alert('b', { createdAt: 3, status: 'stopped' }), alert('c', { createdAt: 2 }), alert('d', { createdAt: 2 })]
    expect(visibleAlerts(alerts, 'all').map((item) => item.id)).toEqual(['b', 'd', 'c', 'a'])
    expect(visibleAlerts(alerts, 'active').map((item) => item.id)).toEqual(['d', 'c', 'a'])
    expect(visibleAlerts(alerts, 'expired')).toEqual([])
  })

  it('条件写成「上穿 96,500.0」；价格按精度，不知道精度照原样；品种只写代码；没有的时刻是「—」', () => {
    expect(conditionText(alert('a'), 1)).toBe('上穿 96,500.0')
    expect(conditionText(alert('a', { condition: 'below', price: 0.25441 }), null)).toBe('下穿 0.25441')
    expect(formatLevel(1234.5, null)).toBe('1,234.5')
    expect(symbolCode('SIM1USDT.P@sim')).toBe('SIM1USDT.P')
    expect(timeText(null)).toBe('—')
    expect(expiryText(alert('a'))).toBe('不过期')
    // 时刻按本地时间写（跟 time-format 一样）。
    expect(expiryText(alert('a', { expiresAt: new Date(2026, 9, 9, 3, 5).getTime() }))).toBe('10月9日 03:05')
  })
})
