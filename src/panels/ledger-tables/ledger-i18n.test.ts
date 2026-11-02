// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { countsText } from './ledger-data'
import { formatDuration } from './journal-view'
import { partialError, sentText } from './position-close'

// 台账文案搬进 Lingui 之后：切到英文，经 t 与 i18n._ 的路径要给英文（#1529）。中文断言在别的测试里已经有，这里只管英文。
describe('台账文案切到英文', () => {
  afterEach(async () => {
    await activateLocale('zh-CN')
  })

  it('时长的复数：1 天 2 小时 → 1 day 2 hours', async () => {
    await activateLocale('en')
    expect(formatDuration(93_600_000)).toBe('1 day 2 hours')
    expect(formatDuration(30_000)).toBe('30 seconds')
  })

  it('平仓提交后的提示与部分平仓的校验走英文', async () => {
    await activateLocale('en')
    expect(sentText('close', 2)).toBe("Close orders for 2 positions submitted; they fill at the replay's next trade")
    expect(partialError('3', '5')).toBe(
      'A partial close must be smaller than the position; for a full close, uncheck this option',
    )
  })

  it('导出结果的计数：名词 Orders、Fills（成交是一笔执行，不叫 Trades），切回中文仍是中文', async () => {
    await activateLocale('en')
    expect(countsText({ orders: 3, trades: 2 })).toContain('Orders 3')
    expect(countsText({ orders: 3, trades: 2 })).toContain('Fills 2')
    await activateLocale('zh-CN')
    expect(countsText({ orders: 3, trades: 2 })).toContain('订单 3')
  })

  it('切回中文后仍是中文', async () => {
    await activateLocale('zh-CN')
    expect(sentText('close', 1)).toBe('平仓单已提交，回放到下一笔成交时成交')
  })
})
