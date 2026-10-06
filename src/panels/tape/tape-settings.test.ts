import { describe, expect, it } from 'vitest'
import { resolveSettings } from '../kit/config'
import { tapeSpec } from './spec'
import { tapeView } from './tape-settings'

describe('磁带设置 → 显示参数', () => {
  const defaults = resolveSettings(tapeSpec, {})

  it('默认：主题色、12px 字、20px 行、价格精度跟品种、数量自动缩写、时间到秒', () => {
    const view = tapeView(defaults, [])
    expect(view).toMatchObject({
      colors: { buy: '', sell: '', altRow: '' }, background: '', headerBackground: '', headerText: '',
      fontSize: 12, rowHeight: 20, priceDigits: null, size: { abbreviate: true, digits: null }, milliseconds: false,
      side: 'all', minNotional: 0, units: 'usd',
    })
  })

  it('改过的颜色、小数位、毫秒原样带过去', () => {
    const view = tapeView({ ...defaults, buyColor: '#00aaff', altBackground: '#1a1a1a', priceDigits: '0', sizeDigits: '2', abbreviate: false, milliseconds: true }, [])
    expect(view).toMatchObject({ colors: { buy: '#00aaff', sell: '', altRow: '#1a1a1a' }, priceDigits: 0, size: { abbreviate: false, digits: 2 }, milliseconds: true })
  })

  it('行高至少比字号高 4px', () => {
    expect(tapeView({ ...defaults, fontSize: 20, rowHeight: 14 }, []).rowHeight).toBe(24)
    expect(tapeView({ ...defaults, fontSize: 10, rowHeight: 30 }, []).rowHeight).toBe(30)
  })

  it('外观在前、筛选在后，每节都有设置项', () => {
    expect(tapeSpec.tabs.map(([id]) => id)).toEqual(['colors', 'text', 'numbers', 'filters'])
    for (const [id] of tapeSpec.tabs) expect(tapeSpec.fields.some((field) => field.tab === id)).toBe(true)
  })
})
