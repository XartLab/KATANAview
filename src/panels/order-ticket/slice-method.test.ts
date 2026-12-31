// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { SliceFields } from './SliceFields'
import {
  missingSliceField,
  oversizeSlice,
  newMethod,
  slicePrice,
  slicePreview,
  twapPreview,
  type Iceberg,
} from './slice-method'

beforeAll(() => activateLocale('zh-CN'))

describe('算法委托表单', () => {
  const book = { bid: 99, ask: 101 }
  const iceberg: Iceberg = { kind: 'smart_iceberg', szLimit: '2', lmtOrderNumber: '4', aggressiveness: 'mid' }

  it('本机时间拆单预览按实际数量步长给出片数和末片；原生委托不推算子单', () => {
    const method = { kind: 'twap', szLimit: '0.034', timeInterval: '5', pxSpread: '0', pxLimit: '0' } as const
    expect(twapPreview(method, '0.10', '0.01', { source: 'paper', external: null })).toContain(
      '计划 4 片，常规每片 0.03，末片 0.01，共 20 秒',
    )
    expect(twapPreview(method, '', '0.01', { source: 'replay', external: null })).toBe('回放撮合')
    expect(
      twapPreview(method, '0.10', '0.01', { source: 'live', external: { provider: 'okx', ref: 'okx' } }),
    ).toContain('OKX 原生执行')
  })
  it('冰山下限不合步长时在字段后提示，改正后提示消失', () => {
    const render = (szLimit: string) => {
      const fields = createElement(SliceFields, {
        method: { ...iceberg, szLimit },
        change: () => {},
        step: '0.01',
        tick: '0.1',
        base: 'BTC',
        last: null,
      })
      return renderToStaticMarkup(createElement(I18nProvider, { i18n }, fields))
    }
    expect(render('0.029')).toMatch(/每笔最少数量.*role="alert".*数量步长 0\.01/)
    expect(render('0.03')).not.toContain('role="alert"')
  })

  it('正限价用于估值，零限价和未填限价跟随同侧盘口，回放没有盘口时取最新价', () => {
    const twap = { kind: 'twap', szLimit: '1', timeInterval: '30', pxSpread: '0', pxLimit: '0' } as const
    expect(slicePrice({ ...twap, pxLimit: '98.5' }, 'buy', book, '100')).toBe('98.5')
    expect(slicePrice(twap, 'buy', book, '100')).toBe('99')
    expect(slicePrice(iceberg, 'sell', book, '100')).toBe('101')
    expect(slicePrice(newMethod('chase'), 'sell', null, '100')).toBe('100')
    expect(missingSliceField(twap)).toBeNull()
  })

  it('最大追价成对填写，默认追单不要求额外参数，偏移量允许填零', () => {
    expect(missingSliceField(newMethod('chase'))).toBeNull()
    expect(missingSliceField({ kind: 'chase', maxChaseType: 'ratio' })).toContain('最大追价')
    expect(missingSliceField({ kind: 'chase', maxChaseType: 'ratio', maxChaseVal: '0.1' })).toBeNull()
    expect(missingSliceField(newMethod('pullback'))).toContain('偏移量')
    expect(missingSliceField({ kind: 'close_chase', offsetMode: 'ticks', offset: '0' })).toBeNull()
  })

  it('每笔加起来比总数量大时说清是哪个数，刚好相等可以下', () => {
    const twap = { kind: 'twap', szLimit: '0.1', pxLimit: '1', timeInterval: '5', pxSpread: '0' } as const
    expect(oversizeSlice(twap, '0.05')).toContain('平均每笔数量不能大于总数量 0.05')
    expect(oversizeSlice(twap, '0.1')).toBeNull()
    const iceberg = { kind: 'smart_iceberg', szLimit: '1', lmtOrderNumber: '3', aggressiveness: 'mid' } as const
    expect(oversizeSlice(iceberg, '2')).toContain('笔数不能大于总数量 2')
    expect(oversizeSlice(iceberg, '3')).toBeNull()
  })

  it('选择 RSI 后不能漏填阈值，确认时写明启动条件', () => {
    const trigger = {
      triggerAction: 'start',
      triggerStrategy: 'rsi',
      triggerCond: 'cross_up',
      timeframe: '1H',
      timePeriod: '14',
    } as const
    expect(missingSliceField({ ...iceberg, triggerParams: [trigger] })).toContain('阈值')
    const preview = slicePreview({ ...iceberg, triggerParams: [{ ...trigger, thold: '60' }] })
    expect(preview.join(' ')).toContain('1H 的 RSI（14）上穿 60')
  })
})
