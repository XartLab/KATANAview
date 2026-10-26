// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, expectPanel, openPanel } from './support'

// OpenAlice 会话面板（#181），接模拟 Agent：它在页面里按脚本回话（思考、工具调用、流式写字，话里有「确认」时停在权限卡上）。
// 截图只截停住的样子（等回答、写完），写字的过程用断言看。

const SIM_AGENT = { connected: 'sim', url: 'http://127.0.0.1:47331' }
const input = (page: Page) => page.getByRole('textbox', { name: '给 Agent 的话' })
const sessions = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness.actions.flatMap((action) =>
      action.type === 'set' && action.key === 'session' ? [String(action.value)] : [],
    ),
  )

async function openChat(page: Page) {
  await page.addInitScript((agent) => {
    Object.assign(window, { harnessAgent: agent })
  }, SIM_AGENT)
  await openPanel(page, { kind: 'aliceSession', symbol: null, width: 520, height: 520 })
}

test('alice-session-not-connected', async ({ page }) => {
  await openPanel(page, { kind: 'aliceSession', symbol: null })
  await expect(page.getByRole('status')).toContainText('没有连 Agent')
  await expect(input(page)).toHaveCount(0)
})

test('alice-session-request', async ({ page }) => {
  await openChat(page)
  await expect(page.getByRole('heading', { name: '问 模拟 Agent 点什么' })).toBeVisible()
  // 没写字时发不出去。
  await expect(page.getByRole('button', { name: '发送' })).toBeDisabled()
  await input(page).fill('需要确认一下：看看自选')
  await page.keyboard.press('Enter')
  // 第一句话开出新会话，面板记下它。
  await expect.poll(() => sessions(page)).toEqual(['{"agent":"sim","wsId":"sim","sessionId":"sim-1"}'])
  const card = page.getByRole('group', { name: '读取你的自选列表' })
  await expect(card).toBeVisible()
  // 等回答时还在一轮里：按钮是「停止」，不是「发送」。
  await expect(page.getByRole('button', { name: '停止' })).toBeVisible()
  await expect(page.locator('.kc-chat-user')).toHaveText('需要确认一下：看看自选')
  await expectPanel(page, 'alice-session-request.png')

  await card.getByRole('button', { name: '允许' }).click()
  await expect(card).toHaveCount(0)
  // 字是一段一段写出来的：先看到写了一半（带光标），再看到写完。
  await expect(page.locator('.kc-chat-caret')).toHaveCount(1)
  await expect(page.locator('.kc-chat-text').last()).toContainText('真正的分析要连上本机的 OpenAlice。', {
    timeout: 10_000,
  })
  await expect(page.locator('.kc-chat-caret')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '发送' })).toBeVisible()
  // 工具调用收成一行，点开看到参数与结果。
  const step = page.locator('.kc-chat-step.is-done')
  await expect(step).toContainText('调用 katana.describe')
  await step.locator('summary').click()
  await expect(step).toContainText('模拟的工具结果')
  await expectPanel(page, 'alice-session.png')
})

test('alice-session-deny-and-stop', async ({ page }) => {
  await openChat(page)
  await input(page).fill('需要确认')
  await page.keyboard.press('Enter')
  await page.getByRole('group', { name: '读取你的自选列表' }).getByRole('button', { name: '拒绝' }).click()
  await expect(page.locator('.kc-chat-notice')).toHaveText('你拒绝了这次读取，模拟 Agent 不读自选列表了。')
  await expect(page.locator('.kc-chat-text').last()).toContainText('真正的分析', { timeout: 10_000 })
  // 最后一段字出来时这一轮还没收尾（还在写），这时回车不发；等回到「发送」再问。
  await expect(page.getByRole('button', { name: '发送' })).toBeVisible()
  // 再问一句，停在权限卡上时按停止：留一条提示，卡收掉，回到能发的样子。
  // 停在卡上是为了不跟写字赛跑：模拟 Agent 按真时间写字，CI 慢时点到「停止」那一刻这一轮可能已经写完。写到一半停下不留半截字由单测管（时钟手拨）。
  await input(page).fill('再确认一下')
  await page.keyboard.press('Enter')
  const card = page.getByRole('group', { name: '读取你的自选列表' })
  await expect(card).toBeVisible()
  await page.getByRole('button', { name: '停止' }).click()
  await expect(page.locator('.kc-chat-notice').last()).toHaveText('这一轮被你停下了。')
  await expect(card).toHaveCount(0)
  await expect(page.getByRole('button', { name: '发送' })).toBeVisible()
  await expect(page.locator('.kc-chat-user')).toHaveCount(2)
})

test('alice-session-tool', async ({ page }) => {
  // 回复里的 a2ui 代码块画成工具卡（#182）：写清数从哪些平台函数来，点「放到工作区」才请求开面板，定义原样带过去。
  await openChat(page)
  await input(page).fill('做一个看涨跌的工具')
  await page.keyboard.press('Enter')
  const card = page.getByRole('group', { name: '涨跌与成交额' })
  await expect(card).toBeVisible({ timeout: 10_000 })
  // 第一句话后面附的格式说明不画出来。
  await expect(page.locator('.kc-chat-user')).toHaveText('做一个看涨跌的工具')
  await expect(card).toContainText('数来自平台函数 quote、change、closes')
  await expect(card).toContainText('quote.field = change24h')
  // JSON 原文收着，不摊在对话里。
  await expect(card.locator('pre')).not.toBeVisible()
  const placed = () => page.evaluate(() => window.panelHarness.placedPanels)
  expect(await placed()).toEqual([])
  await card.getByRole('button', { name: '放到工作区' }).click()
  await expect(card.getByRole('button', { name: '已放到工作区' })).toBeDisabled()
  const [request] = await placed()
  expect(request).toMatchObject({ beside: expect.any(String), kind: 'analysis' })
  expect(JSON.parse(String(request.settings.definition)).title).toBe('涨跌与成交额')
})

test('alice-session-script', async ({ page }) => {
  // 回复里的 katana-script 代码块画成脚本卡（决策记录 0036）：写清画什么，点「加到图上」，工作区里那张图加一个脚本图层、真的画出来。
  await page.addInitScript((agent) => {
    Object.assign(window, { harnessAgent: agent })
  }, SIM_AGENT)
  await openPanel(page, {
    kind: 'aliceSession',
    symbol: null,
    width: 520,
    height: 520,
    peer: { kind: 'chart', symbol: SIM1 },
  })
  await input(page).fill('画一个均线指标')
  await page.keyboard.press('Enter')
  const card = page.getByRole('group', { name: '模拟 EMA' })
  await expect(card).toBeVisible({ timeout: 10_000 })
  await expect(card).toContainText('叠在主图上')
  await expect(card).toContainText('EMA · line')
  await expect(card).toContainText('长度 = 10')
  // 源码收着，不摊在对话里。
  await expect(card.locator('pre')).not.toBeVisible()
  const drawn = () =>
    page.evaluate(
      () =>
        window.panelHarness
          .chart('harness2')
          ?.studyData()
          .some((study) => study.id === 'added-1' && study.plots[0]?.values.some((value) => value !== null)) ?? false,
    )
  expect(await drawn()).toBe(false)
  // 「已加到图上」看的是工作区里那张图存没存着这份脚本。
  await card.getByRole('button', { name: '加到图上' }).click()
  await expect(card.getByRole('button', { name: '已加到图上' })).toBeDisabled()
  // 图上真的算出了这条线（第一次要下载编译器，给足时间）。
  await expect.poll(drawn, { timeout: 30_000 }).toBe(true)
})

test('alice-session-my-scripts', async ({ page }) => {
  // 我的脚本（#182）：对话里的脚本卡「存为我的脚本」存进个人偏好；图表的指标库「我的脚本」里列出来，点一下加到图上，能改名、删。
  await page.addInitScript((agent) => {
    Object.assign(window, { harnessAgent: agent })
  }, SIM_AGENT)
  await openPanel(page, {
    kind: 'aliceSession',
    symbol: null,
    width: 520,
    height: 520,
    peer: { kind: 'chart', symbol: SIM1 },
  })
  await input(page).fill('画一个均线指标')
  await page.keyboard.press('Enter')
  const card = page.getByRole('group', { name: '模拟 EMA' })
  await expect(card).toBeVisible({ timeout: 10_000 })
  await card.getByRole('button', { name: '存为我的脚本' }).click()
  await expect(card.getByRole('button', { name: '已存进我的脚本' })).toBeDisabled()
  expect(await page.evaluate(() => window.panelHarness.scripts().map((item) => item.name))).toEqual(['模拟 EMA'])

  // 旁边那张图上按 / 打开指标库，切到「我的脚本」。
  await page.locator('#pane2 .kc-chart-plot').focus()
  await page.keyboard.press('/')
  const library = page.getByRole('dialog', { name: '指标' })
  await library.getByRole('group', { name: '来源' }).getByRole('button', { name: '我的脚本' }).click()
  const row = library.getByRole('option', { name: '模拟 EMA' })
  await expect(row).toContainText('叠主图 · 1 个输出 · 1 个参数')
  await row.click()
  await expect(library.getByRole('status')).toHaveText('已添加 模拟 EMA')
  await expect(row).toContainText('图上 1')
  // 改名：就地改，回车存。
  await row.getByRole('button', { name: '改名：模拟 EMA' }).click()
  await library.getByRole('textbox', { name: '新名字' }).fill('我的快线')
  await page.keyboard.press('Enter')
  const renamed = library.getByRole('option', { name: '我的快线' })
  await expect(renamed).toBeVisible()
  // 删：点一下变成「确认删除」，再点才删。
  await renamed.getByRole('button', { name: '删除：我的快线' }).click()
  await renamed.getByRole('button', { name: '确认删除' }).click()
  await expect(library.getByRole('option')).toHaveCount(0)
  expect(await page.evaluate(() => window.panelHarness.scripts())).toEqual([])
  // 删了的只是存着的那份，图上的不动。
  await page.keyboard.press('Escape')
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            window.panelHarness
              .chart('harness2')
              ?.studyData()
              .some((study) => study.plots[0]?.values.some((value) => value !== null)) ?? false,
        ),
      // 第一次要下载编译器，给足时间。
      { timeout: 30_000 },
    )
    .toBe(true)
})

/**
 * 让页面里的时间往前走：测试台把页面的 Date.now() 定在 FIXED_TIME，模拟 Agent 打的时间戳和时间线的「现在」都读它，
 * 不拨就全是 0 时长。每 40ms 拨一次到「定点 + 已过的真实时间」。返回停止函数。
 */
function runClock(page: Page): () => void {
  const began = Date.now()
  const timer = setInterval(() => void page.clock.setFixedTime(FIXED_TIME + (Date.now() - began)).catch(() => {}), 40)
  return () => clearInterval(timer)
}

test('alice-session-trace', async ({ page }) => {
  // 运行时间线（#1068）：每轮回复下方的「这一轮」。模拟 Agent 的「时间线」场景：3 次工具调用，第 2 次失败、第 3 次最慢；
  // 有失败的步骤默认展开。进行中的条随时间变宽、画 now 线；跑完后失败条是 signal-red，点条开详情，里面有输入原文。
  await openChat(page)
  const stopClock = runClock(page)
  await input(page).fill('跑一遍时间线')
  await page.keyboard.press('Enter')
  const trace = page.locator('.kc-chat-trace')
  const toolRows = trace.locator('[data-trace-row][data-kind="tool"]')
  // 第 2 次调用失败后，这一轮的时间线自己展开（人没点过时听数据的）。
  await expect(trace).toHaveAttribute('open', '', { timeout: 10_000 })

  // 第 3 次调用还在跑：条宽随时间增长（取多次，等到比第一次宽；时轴放大时中间会有一次变窄，不拿单次比较），并且画着 now 线。
  const running = trace.locator('[data-trace-row][data-kind="tool"][data-status="running"] [data-trace-bar]')
  await expect(running).toBeVisible({ timeout: 10_000 })
  await expect(trace.locator('.kc-trace-now')).toHaveCount(1)
  const widthOf = async () => (await running.boundingBox())?.width ?? 0
  const first = await widthOf()
  await expect.poll(widthOf, { timeout: 3000 }).toBeGreaterThan(first + 1)

  // 跑完：回到可以发的状态，3 个工具行、1 个失败，now 线收掉。
  await expect(page.getByRole('button', { name: '发送' })).toBeVisible({ timeout: 15_000 })
  await expect(toolRows).toHaveCount(3)
  await expect(trace.locator('.kc-trace-now')).toHaveCount(0)
  const summary = trace.locator('.k-lcd')
  await expect(summary.filter({ hasText: '工具调用' }).locator('.v')).toHaveText('3')
  await expect(summary.filter({ hasText: '错误' }).locator('.v')).toHaveText('1')

  // 失败条的计算颜色是 signal-red（拿 token 自己算出来比，不写死色值）。
  const failedBar = trace.locator('[data-trace-row][data-status="failed"] [data-trace-bar]')
  await expect(failedBar).toHaveCount(1)
  const colors = await failedBar.evaluate((bar) => {
    const probe = document.createElement('i')
    probe.style.color = 'var(--signal-red)'
    document.body.append(probe)
    const red = getComputedStyle(probe).color
    probe.remove()
    return { bar: getComputedStyle(bar).backgroundColor, red }
  })
  expect(colors.bar).toBe(colors.red)
  expect((await failedBar.boundingBox())?.width ?? 0).toBeGreaterThan(3)
  // 最慢的是第 3 次调用，条最宽。
  const widths = await toolRows
    .locator('[data-trace-bar]')
    .evaluateAll((bars) => bars.map((bar) => bar.getBoundingClientRect().width))
  expect(widths[2]).toBeGreaterThan(Math.max(widths[0], widths[1]))

  // 点失败条开详情：名字、失败状态、输入原文、出错原文。
  await failedBar.click()
  const detail = page.getByRole('dialog', { name: 'market.history' })
  await expect(detail).toBeVisible()
  await expect(detail).toContainText('失败')
  await expect(detail).toContainText('"symbol": "SIM-1"')
  await expect(detail).toContainText('模拟的失败：数据源没有这个品种。')
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)
  stopClock()
  await expectPanel(page, 'alice-session-trace.png')
})
