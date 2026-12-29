// SPDX-License-Identifier: AGPL-3.0-only
import { test as base, expect, type Page } from '@playwright/test'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'
import { openApp } from './enter-app'
import { openPaperForm } from './journeys/agent-kit'

// A 股模拟盘的次日开盘单（#3044，TSP P02 / P04）：从全新的浏览器起，连上模拟行情，开一个 A 股模拟盘账户（佣金填万 3、滑点 10 bp），
// 晚上在下单面板选「次日开盘」、按金额 10 万元下单，面板写清折多少股、按哪天 9:30 的开盘集合竞价成交、费用逐项；
// 把车道的时钟拨过第二天 9:30：成交表里出现这一笔，「成交价依据」写「开盘集合竞价价 · 滑点 10 bp」，悬停价格看得到滑点前的价与费用逐项。
// 模拟深主板（004998）的行情由车道的模拟 A 股给（packages/market/src/sim/ashare.ts），9:30 才出第一根，那一刻的价就是开盘价。

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const at = (text: string) => Date.parse(`${text}+08:00`)
/** 周二晚上下单；周三（交易日）开盘成交。开盘集合竞价期间（9:15 起）要收着行情，场所才认越过 9:30 的那一笔是开盘价（#3047 评审）。 */
const EVENING = at('2026-09-29T20:00:00')
const OPEN_AUCTION = at('2026-09-30T09:29:50')

const test = base.extend<{ lane: Lane }>({
  baseURL: APP_ORIGIN,
  viewport: { width: 1600, height: 900 },
  lane: async ({ page }, use) => {
    const lane = await lanes.create(EVENING)
    await page.addInitScript((endpoint) => {
      Object.assign(window, {
        katanaDesktop: {
          service: () => Promise.resolve(endpoint),
          onServiceChanged: () => () => {},
          setAppearance: () => {},
        },
      })
    }, lane.endpoint)
    await page.clock.setFixedTime(EVENING)
    await use(lane)
    await lanes.remove(lane).catch(() => {})
  },
})

async function setTime(page: Page, lane: Lane, time: number) {
  await lanes.setTime(lane, time)
  await page.clock.setFixedTime(time)
}

test('A 股模拟盘：费率可改，按金额下次日开盘单，开盘按集合竞价价加滑点成交，成交写清依据', async ({
  page,
  lane,
}, info) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))

  await test.step('1. 连上模拟行情，开一个 A 股模拟盘账户，开户时把佣金改成万 3、滑点 10 bp。', async () => {
    await openApp(page)
    await page.getByRole('button', { name: '连接模拟行情' }).click()
    await page.getByRole('button', { name: /个连接/ }).click()
    await page.getByRole('button', { name: '管理连接…' }).click()
    const dialog = page.getByRole('dialog', { name: '连接管理' })
    await dialog.getByRole('navigation', { name: '连接分类' }).getByRole('button', { name: '连接' }).click()
    await openPaperForm(dialog)
    const paper = dialog.getByRole('region', { name: '模拟盘' })
    await paper.getByRole('textbox', { name: '模拟盘账户名' }).fill('集合竞价练习')
    await paper.getByRole('button', { name: '填费率…' }).click()
    const rates = paper.getByRole('group', { name: '开户费率' })
    // 越界先被表单点名，不发出去
    await rates.getByRole('textbox', { name: '比例滑点' }).fill('250')
    await paper.getByRole('button', { name: '开模拟盘账户' }).click()
    await expect(rates.getByText('要在 0 到 200 之间')).toBeVisible()
    await rates.getByRole('textbox', { name: '比例滑点' }).fill('10')
    await rates.getByRole('textbox', { name: '佣金率' }).fill('3')
    await paper.getByRole('button', { name: '开模拟盘账户' }).click()
    await dialog.getByRole('button', { name: '设置 集合竞价练习' }).click()
    await expect(dialog.getByText('佣金万 3 · 最低 5 CNY · 印花税万 5 · 滑点 10 bp')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  const main = page.getByRole('main')
  const ticket = main.getByRole('region', { name: /^下单（窗格/ })
  await test.step('2. 从「交易」模板开一个标签，选模拟深主板，下单面板选「次日开盘」，按金额 10 万元：面板写清折多少股、哪天 9:30 成交、费用逐项。', async () => {
    await page.getByRole('button', { name: '新建', exact: true }).click()
    await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
    await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '交易', exact: true }).click()
    await page
      .getByRole('button', { name: /^品种：/ })
      .first()
      .click()
    await page.keyboard.type('004998')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await ticket.getByRole('button', { name: '次日开盘', exact: true }).click()
    const form = ticket.getByRole('form', { name: '次日开盘单' })
    await form.getByRole('button', { name: '金额', exact: true }).click()
    await form.getByRole('textbox', { name: '金额' }).fill('100000')
    await expect(form.getByRole('status')).toContainText(/折 [\d,]+00 股：金额 ÷ 参考价/)
    await expect(form.getByRole('region', { name: '成交时机' })).toContainText('按 09-30 周三 09:30 开盘集合竞价价成交')
    await expect(
      form
        .getByRole('definition')
        .filter({ hasText: /^\d[\d,]*\.\d\d$/ })
        .first(),
    ).toBeVisible()
    await page.screenshot({ path: info.outputPath('auction-ticket.png') })
    await form.getByRole('button', { name: /^买入 \d+ 股 · 次日开盘$/ }).click()
    await expect(ticket.getByText(/已提交：买 \d{1,3}(,\d{3})+ · 次日开盘/)).toBeVisible()
  })

  const account = main.getByRole('region', { name: /^账户/ })
  await test.step('3. 开盘前：委托挂着，没有成交。', async () => {
    await account.getByRole('tab', { name: /^当前委托/ }).click()
    await expect(account.getByRole('row', { name: /004998/ })).toHaveCount(1)
    await account.getByRole('tab', { name: /^成交/ }).click()
    await expect(account.getByRole('row', { name: /004998/ })).toHaveCount(0)
  })

  await test.step('4. 拨过第二天 9:30：按开盘集合竞价价加 10 bp 成交，成交表写清依据，悬停价格看到滑点前的价与费用逐项。', async () => {
    // 车道的时钟一步步走过 9:30：行情每秒推一笔（车道时间），集合竞价期间与越过 9:30 那一刻都收得到
    const row = account.getByRole('row', { name: /004998/ })
    let now = OPEN_AUCTION
    await setTime(page, lane, now)
    await expect(async () => {
      now += 2_000
      await setTime(page, lane, now)
      await expect(row).toHaveCount(1, { timeout: 1_500 })
    }).toPass({ timeout: 40_000 })
    await expect(row).toContainText('开盘集合竞价价 · 滑点 10 bp')
    // 成交价格（与「成交价依据」格）的悬停：滑点前的价、挪到多少、每股差、费用逐项
    await expect(
      row
        .getByTitle(/^按开盘集合竞价价 [\d.]+ 成交，滑点 10 bp 挪到 [\d.]+（每股 \+[\d.]+）；佣金 [\d.]+ CNY · 过户费/)
        .first(),
    ).toBeVisible()
    await page.screenshot({ path: info.outputPath('auction-filled.png') })
  })
  expect(errors).toEqual([])
})
