import { join } from 'node:path'
import { expect, type Locator, test } from '@playwright/test'
import { openTradingStore } from '../../packages/service/src/trading/store.ts'
import type { OkxRig } from './okx'

export async function verifySettlement(funds: Locator, rig: OkxRig) {
  const lock = funds.page().getByRole('button', { name: '交易锁' })
  const box = funds.getByRole('region', { name: '本机模拟交收' })
  const button = (name: string | RegExp) => box.getByRole('button', { name })
  const confirm = button(/^确认模拟调拨/)
  const table = box.getByRole('table', { name: '本机模拟调拨流水' })
  await test.step('L4 S03 预检后顶栏锁定交易，提交重新鉴权且不扣款，解锁后重新预检', async () => {
    await button('预检调拨').click()
    await expect(confirm).toBeVisible()
    await lock.click()
    await expect(lock).toHaveAttribute('aria-pressed', 'true')
    try {
      await confirm.click()
      await expect(box.getByRole('status')).toContainText('交易已锁定')
      await expect(table).toHaveCount(0)
    } finally {
      await lock.click()
      await expect(lock).toHaveAttribute('aria-pressed', 'false')
    }
    await button('预检调拨').click()
    await expect(box).toContainText('预检可用 30100 CNY')
  })
  await test.step('L4 S01 两户调拨从扣减到在途、到账、重复通知及冲正，逐笔核对资金账', async () => {
    await confirm.click()
    const rows = table.getByRole('row')
    const verify = async (phase: string, amounts: string[]) => {
      const row = rows.filter({ has: box.page().getByRole('cell', { name: phase, exact: true }) })
      await expect(row).toBeVisible()
      for (const [i, value] of amounts.entries()) await expect(row.getByRole('cell').nth(i + 3)).toHaveText(value)
      return row.getByRole('cell').nth(8).innerText()
    }
    const debit = await verify('在途', ['30000', '100', '41000'])
    await button('确认到账').click()
    const credit = await verify('到账', ['30000', '0', '41100'])
    await button('重放到账回报').click()
    await expect(box.getByRole('status').filter({ hasText: '重复回报，未重复记账' })).toBeVisible()
    await expect(rows.filter({ has: box.page().getByRole('cell') })).toHaveCount(2)
    await button('刷新调拨流水').click()
    await button('冲正').click()
    const rollback = await verify('已冲正', ['30100', '0', '41000'])
    await funds.getByRole('button', { name: '收起调拨试算' }).click()
    // 服务独占台账，先终止这个测试实例再按收入支出逐笔对照落盘流水。
    await rig.stopService()
    const store = openTradingStore({ path: join(rig.dataDir, 'trading.sqlite') })
    try {
      const entries = store
        .since(0)
        .records.filter((r) => r.kind === 'cashflows' && String(r.record.note).startsWith('SIM '))
        .map((r) => r.record)
      expect(entries).toHaveLength(4)
      const byId = new Map(entries.map((row) => [row.id, row]))
      const undo = rollback.split(' / ')
      expect([debit, credit, ...undo].map((id) => byId.get(id)?.amount)).toEqual(['-100', '100', '-100', '100'])
      expect(byId.get(debit)?.accountId).not.toEqual(byId.get(credit)?.accountId)
      expect(byId.get(undo[0])?.accountId).toEqual(byId.get(credit)?.accountId)
      expect(byId.get(undo[1])?.accountId).toEqual(byId.get(debit)?.accountId)
    } finally {
      store.close()
    }
  })
}
