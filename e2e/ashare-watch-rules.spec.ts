// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { laneClient } from './lanes'
import { expect, openAndConnect, setTime, test } from './journeys/app'
import { SERVICE_URL } from './local-service-support'

// A 股异动规则（#3038）：在「A 股异动规则」面板里建三条规则——机器人板块内任一只涨停（需要处理）、封单额不高于 1000 万元的炸板预警、
// 半导体板块跌幅达到 1%——测试车道拨到触发，规则行写「已触发」和对象，收件箱里有这几条（带依据），内置的「涨停」与自建的同一件事合成一条。
// 行情：模拟 A 股的 605990（模拟沪主板）10:15 封涨停，它在模拟板块「机器人」里；板块成分与封板盘口经车道的 dataset-override 随时间换。
// 判定都在本机服务里：页面上只建规则、看结论。

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')

/** 北京时间的那一刻；2026-10-22 是周四、交易日。 */
const beijing = (clock: string) => Date.parse(`2026-10-22T${clock}+08:00`)

/** 半导体（模拟行业 BK9102）的六只成分：给定的等权涨跌幅，六只都有行情（有效成分 ≥ 5、覆盖 100%）。 */
const semis = (mean: number) =>
  [-0.2, -0.1, 0, 0, 0.1, 0.2].map((offset, index) => ({
    rank: index + 1,
    symbol: `60070${index}.XSHG`,
    name: `半导体成分${index + 1}`,
    last: 10,
    changePercent: Math.round((mean + offset) * 100) / 100,
    amount: 1e8,
    turnoverRate: 1,
    marketCap: 1e10,
    floatMarketCap: 5e9,
    limitUp: false,
  }))

/** 605990 的封板盘口一行：封单额（元），首封 3000 万元。 */
const seal = (amount: number) => [
  {
    symbol: '605990.XSHG',
    name: '模拟沪主板',
    side: 'up',
    streak: 1,
    firstSealedAt: beijing('10:15'),
    industry: '机器人',
    status: 'real',
    reason: null,
    limitPrice: 33,
    qty: Math.round(amount / 33),
    amount,
    against: 0,
    depthAt: beijing('10:15'),
    lastEvent: 'seal',
    lastEventAt: beijing('10:15'),
    opens: 0,
    drops: 0,
    eventCount: 1,
    events: JSON.stringify([[beijing('10:15'), 'seal', 30_000_000, null]]),
    trail: null,
    poolSealAmount: amount,
  },
]

/** 「新建 › 新面板 › A 股异动规则」：加进市场深度那一格，切到它的页签。 */
async function openRules(page: Page) {
  await page.getByRole('tab', { name: /^市场深度/ }).click()
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '新面板' }).hover()
  await page.getByRole('menuitem', { name: 'A 股异动规则', exact: true }).click()
  await page.getByRole('tab', { name: /^A 股异动规则/ }).click()
  const panel = page.getByRole('tabpanel', { name: /^A 股异动规则/ })
  await expect(panel.getByRole('table', { name: 'A 股异动规则' })).toBeVisible({ timeout: 15_000 })
  return panel
}

/** 多选下拉里点几项（列表不收），按 Esc 收起。 */
async function pickMany(page: Page, trigger: string, names: string[]) {
  await page.getByRole('combobox', { name: trigger }).click()
  for (const name of names) await page.getByRole('option', { name, exact: true }).click()
  await page.keyboard.press('Escape')
}

test('A 股异动规则：建三条，拨到触发，规则行写已触发，收件箱有依据', async ({ page, lane }) => {
  // 默认窗口加上右侧图标栏的 46px：收件箱窄于 600px 会收成单栏，这条测的是双栏。
  await page.setViewportSize({ width: 1280 + 46, height: 800 })
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await lanes.overrideDataset(lane, 'cn.boardMembers', { board: 'BK9102' }, semis(-0.5))
  await lanes.overrideDataset(lane, 'cn.seals', {}, seal(15_000_000))
  await setTime(page, lane, beijing('10:00'))
  await openAndConnect(page)
  const panel = await openRules(page)
  const table = panel.getByRole('table', { name: 'A 股异动规则' })
  // 内置的五条：原来写死的涨停、炸板、回封、快速拉升、板块异动。
  await expect(table.getByRole('row')).toHaveCount(6)

  // 1. 机器人板块内任一只涨停，需要处理。
  await panel.getByRole('button', { name: '新建规则' }).click()
  await page.getByRole('menuitem', { name: '个股异动' }).click()
  const editor = panel.getByRole('form', { name: '新建 A 股异动规则' })
  await editor.getByRole('textbox', { name: '名称' }).fill('机器人涨停')
  await editor.getByRole('combobox', { name: '范围' }).click()
  await page.getByRole('option', { name: '板块成分' }).click()
  await pickMany(page, '范围里的板块', ['机器人'])
  await editor.getByRole('group', { name: '层级' }).getByRole('button', { name: '需要处理' }).click()
  await editor.getByRole('button', { name: '保存' }).click()
  await expect(panel.getByRole('status').filter({ hasText: '已新建「机器人涨停」' })).toBeVisible()

  // 2. 封单额不高于 1000 万元的炸板预警。
  await panel.getByRole('button', { name: '新建规则' }).click()
  await page.getByRole('menuitem', { name: '封单预警' }).click()
  await editor.getByRole('textbox', { name: '名称' }).fill('封单不足千万')
  await expect(editor.getByRole('spinbutton', { name: '封单阈值' })).toHaveValue('1000')
  await editor.getByRole('button', { name: '保存' }).click()
  await expect(panel.getByRole('status').filter({ hasText: '已新建「封单不足千万」' })).toBeVisible()

  // 3. 半导体板块跌幅达到 1%。
  await panel.getByRole('button', { name: '新建规则' }).click()
  await page.getByRole('menuitem', { name: '板块异动' }).click()
  await editor.getByRole('textbox', { name: '名称' }).fill('半导体跌 1%')
  await editor.getByRole('combobox', { name: '板块类别' }).click()
  await page.getByRole('option', { name: '行业', exact: true }).click()
  await pickMany(page, '选板块', ['半导体'])
  await editor.getByRole('group', { name: '方向' }).getByRole('button', { name: '下跌' }).click()
  await editor.getByRole('button', { name: '保存' }).click()
  await expect(table.getByRole('row')).toHaveCount(9)

  // 车道上这时判过一轮（规则一改服务就判）：板块规则记了基线。
  const row = (name: string) => table.getByRole('row').filter({ hasText: name })
  await expect(row('半导体跌 1%')).toContainText('记基线', { timeout: 15_000 })

  // 拨到 10:16：605990 10:15 封涨停；封单降到 800 万元；半导体跌到 −1.5%。
  await lanes.overrideDataset(lane, 'cn.boardMembers', { board: 'BK9102' }, semis(-1.5))
  await lanes.overrideDataset(lane, 'cn.seals', {}, seal(8_000_000))
  await setTime(page, lane, beijing('10:16'))
  await expect(row('机器人涨停')).toContainText('已触发', { timeout: 15_000 })
  await expect(row('机器人涨停')).toContainText('模拟沪主板')
  await expect(row('封单不足千万')).toContainText('已触发')
  await expect(row('半导体跌 1%')).toContainText('已触发')
  await expect(row('半导体跌 1%')).toContainText('半导体')

  // 收件箱：涨停一条（内置的与自建的合成一条，正文写两条规则），炸板预警与板块异动各一条，正文写依据。
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '新面板' }).hover()
  await page.getByRole('menuitem', { name: '收件箱', exact: true }).click()
  const list = page.getByRole('list', { name: '收件箱' })
  await expect(list.getByRole('button', { name: /涨停：模拟沪主板/ })).toHaveCount(1)
  await expect(list.getByRole('button', { name: /炸板预警：模拟沪主板/ })).toHaveCount(1)
  await expect(list.getByRole('button', { name: /板块异动：半导体/ })).toHaveCount(1)
  await list.getByRole('button', { name: /涨停：模拟沪主板/ }).click()
  await expect(page.getByRole('article', { name: /涨停：/ })).toContainText(
    '涨停（不冷却）、机器人涨停（冷却 60 分钟）',
  )
  await list.getByRole('button', { name: /炸板预警：/ }).click()
  await expect(page.getByRole('article', { name: /炸板预警：/ })).toContainText('封单额 800 万元 ≤ 1,000 万元')
  await list.getByRole('button', { name: /板块异动：/ }).click()
  await expect(page.getByRole('article', { name: /板块异动：/ })).toContainText('有效成分 6/6 只，覆盖 100%')
  expect(errors).toEqual([])
})
