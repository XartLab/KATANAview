// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeAll, describe, expect, it } from 'vite-plus/test'
import { rawPrint } from '@katanaview/execution/testing'
import type { Account } from '@katanaview/ledger'
import { activateLocale } from '../../i18n/i18n'
import { ordersOf, PERP, place, t, tradeEnv, disposeEnvs } from '../chart/trade-test-env'
import { orderRows } from './ledger-view'
import { orderColumns } from './orders-columns'

beforeAll(() => activateLocale('zh-CN'))
afterEach(async () => {
  disposeEnvs()
  await activateLocale('zh-CN')
})

// 台账里系统写的备注存标记、显示时再翻（#1553）：新建的保护单、平仓单的备注切到英文后显示英文；用户自己写的原样；旧台账里写死的中文原样。

const commentOf = (row: ReturnType<typeof orderRows>[number]) => {
  const column = orderColumns.find((item) => item.id === 'comment')!
  return column.text(row)
}

describe('订单备注按界面语言显示', () => {
  it('保护单的标签：存的是标记，切到英文显示英文，切回中文显示中文', async () => {
    const { ledger, gateway, fake, account, settle } = await tradeEnv()
    await place(gateway, account, { side: 'buy', type: 'market', qty: '3' })
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await settle()
    await gateway.setProtection(account, PERP, { takeProfit: '110', stopLoss: '90' })
    await settle()
    const protection = ordersOf(ledger).filter((order) => order.commentMark?.id.endsWith('.protection.stopLoss'))
    expect(protection).toHaveLength(1)
    // 存的源文还是中文，给读不了标记的地方（日志、Agent 读回）
    expect(protection[0].comment).toBe('保护单：止损')
    const accounts = ledger.queryAll({ kind: 'accounts' }) as Account[]
    const rows = () => orderRows(protection, accounts, () => ({ price: null, qty: null }))
    expect(commentOf(rows()[0])).toBe('保护单：止损')
    await activateLocale('en')
    expect(commentOf(rows()[0])).toBe('Protective order: stop loss')
  })

  it('平仓单的备注是标记；用户自己写的备注原样；没有标记的旧备注原样', async () => {
    const { ledger, gateway, fake, account, settle } = await tradeEnv()
    await place(gateway, account, { side: 'buy', type: 'market', qty: '3', comment: '我自己写的' })
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await settle()
    await gateway.close(account, PERP)
    fake.feed(PERP, [rawPrint(t(2), 100, 9)])
    await settle()
    const [mine, closing] = ordersOf(ledger)
    expect(mine.commentMark).toBeUndefined()
    expect(closing.commentMark?.id).toContain('.comment.close')
    const accounts = ledger.queryAll({ kind: 'accounts' }) as Account[]
    const [mineRow, closingRow] = orderRows([mine, closing], accounts, () => ({ price: null, qty: null }))
    await activateLocale('en')
    expect(commentOf(mineRow)).toBe('我自己写的')
    expect(commentOf(closingRow)).toBe('Close position')
    // 旧台账里写死的中文：没有标记，照原样
    expect(commentOf({ ...closingRow, comment: '平仓', commentMark: undefined })).toBe('平仓')
  })
})
