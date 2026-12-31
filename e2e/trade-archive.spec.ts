// SPDX-License-Identifier: AGPL-3.0-only
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { TradeRow } from '../packages/service/src/warehouse/trade-frames.ts'
import { openWarehouse } from '../packages/service/src/warehouse/warehouse.ts'
import { chart, chartBar } from './journeys/app'
import { connectOkx, expect, openApp, openDefaultPerp, test } from './journeys/okx'

// 逐笔成交存档（#1786）：本机存着 8 天逐笔、中间缺一段交易所也给不出的 → 打开图表马上有柱、写出缺哪一段；
// 设置里改天数：边打边不生效、调小先问，确认了才删。录与补的规则在单测里（warehouse/trade-archive.test.ts）。

const BTC = 'BTCUSDT-PERP.OKX'
const MINUTE = 60_000
const DAYS = 8

test.use({ recordTrades: true })

test('打开有历史、缺口有标注；改天数不误删', async ({ page, rig }) => {
  test.setTimeout(180_000)
  // 每 20 秒一笔。假 OKX 的成交号都比这里的小，缺的那一段它给不出来。
  const now = Date.now()
  const start = (Math.floor(now / (24 * 60 * MINUTE)) - DAYS + 1) * 24 * 60 * MINUTE
  // 缺口固定在前一 UTC 日。无论回归几点开始，都能同时验默认范围与跨日补读。
  const midnight = start + (DAYS - 1) * 24 * 60 * MINUTE
  const gap = { from: midnight - 100 * MINUTE, to: midnight - 70 * MINUTE }
  const rows: TradeRow[] = []
  for (let time = start, id = 9_000_000; time < now; time += 20_000, id++)
    rows.push({ id, count: 1, time, price: (60_000 + (id % 40)) * 1e9, size: 100, side: id % 3 ? 'buy' : 'sell' })
  await rig.restart(async () => {
    const warehouse = await openWarehouse({ dir: join(rig.dataDir, 'warehouse') })
    for (const part of [rows.filter((row) => row.time < gap.from), rows.filter((row) => row.time > gap.to)])
      await warehouse.trades.append({ instrument: BTC, source: 'okx', decimals: 4, rows: part })
    await warehouse.close()
  })
  const folder = join(rig.dataDir, 'warehouse', 'data', 'trades')
  const files = async () =>
    (await readdir(join(folder, (await readdir(folder))[0]))).filter((name) => name.startsWith('2'))
  expect(await files()).toHaveLength(DAYS)

  await openApp(page)
  await openDefaultPerp(page)
  await connectOkx(page)

  await test.step('足迹图从存着的逐笔画出来，缺的那一段写在图上。', async () => {
    await chartBar(page).getByRole('button', { name: '图表类型：蜡烛' }).click()
    await page.getByRole('menu').getByText('足迹图', { exact: false }).first().click()
    await expect(chartBar(page).getByRole('button', { name: /^图表类型：足迹图/ })).toBeVisible()
    const frames = chartBar(page).getByRole('button', { name: /^时间框架：/ })
    await frames.click()
    const load = page.getByLabel('加载天数', { exact: true })
    await expect(load).toHaveValue('1')
    await expect(chart(page)).not.toContainText('的成交没有存，这一段不画')
    await load.fill('2')
    await load.press('Tab')
    await expect(load).toHaveValue('2')
    await page.keyboard.press('Escape')
    await expect(load).toHaveCount(0)
    await expect(chart(page)).toContainText('的成交没有存，这一段不画')
    await expect(chart(page)).not.toContainText('这个周期没有数据')
    // 假 OKX 只有几百笔成交：图上的柱不是从它现取来的。
    expect(await files()).toHaveLength(DAYS)
  })

  await test.step('改天数：打字时不生效；调小先问会删几天，取消就不改；确认了才删。', async () => {
    // 图型菜单带着下一级，要各按一次才都收起。
    await expect(async () => {
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0, { timeout: 500 })
    }).toPass({ timeout: 10_000 })
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '设置…' }).click()
    const dialog = page.getByRole('dialog', { name: '设置' })
    await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '回放' }).click()
    const days = dialog.getByRole('spinbutton', { name: '逐笔留几天' })
    await expect(days).toHaveValue('30')
    await days.click()
    await days.selectText()
    await days.pressSequentially('6', { delay: 50 })
    // 停在「6」上：不改、不问、不删。上面那行小字写的是服务里现在的天数，这一趟来回以后还是 30。
    await expect(days).toHaveValue('6')
    await expect(dialog.getByText('新录的照样留满 30 天')).toBeVisible()
    await expect(dialog.getByRole('button', { name: '确认删除' })).toHaveCount(0)
    await days.pressSequentially('0')
    await days.press('Enter')
    await expect(dialog.getByText('新录的照样留满 60 天')).toBeVisible()
    expect(await files()).toHaveLength(DAYS)

    const shrink = async () => {
      await days.selectText()
      await days.pressSequentially('2')
      await days.press('Enter')
      await expect(dialog.getByRole('alert')).toContainText(`这样改会删掉最早 ${DAYS - 3} 天的逐笔`)
      // 这一行在列表最下面：自己滚到看得见的地方，不然像是没反应。
      await expect(dialog.getByRole('button', { name: '确认删除' })).toBeInViewport({ ratio: 1 })
    }
    await shrink()
    expect(await files()).toHaveLength(DAYS)
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(days).toHaveValue('60')
    await shrink()
    await dialog.getByRole('button', { name: '确认删除' }).click()
    await expect.poll(async () => (await files()).length).toBe(3)
    await expect(days).toHaveValue('2')
  })
})
