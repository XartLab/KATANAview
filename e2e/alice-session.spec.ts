// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, expectPanel, openPanel } from './support'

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

test('alice-session-questions', async ({ page }) => {
  // 提问卡（#1071）：模拟 Agent 一口气问两题。卡上有键位标；卡聚焦时按 B 再回车，回答第二个选项，卡切到第 2 题；
  // 第 2 题的「其他…」选中后输入框里打字不触发选项键，回车发出 optionId 为空的文字回答。
  await openChat(page)
  await input(page).fill('来两个提问')
  await page.keyboard.press('Enter')
  const card = page.getByRole('group', { name: '先看哪个周期的走势？' })
  await expect(card).toBeVisible({ timeout: 10_000 })
  await expect(card).toContainText('第 1 题，共 2 题')
  const keys = card.locator('.kc-chat-request-key')
  await expect(keys).toHaveText(['A', 'B', 'C'])
  await expect(keys.first()).toBeVisible()
  expect((await keys.first().boundingBox())?.width).toBe(20)
  // 此刻焦点在 body 不是发送的常态，而是已知的小问题（#1230）：第一句话开出会话时输入框重新挂载、丢了焦点。
  // 什么都没聚焦，提问卡才自己拿焦点；权限卡不拿、输入框聚焦时也都不抢（见下面的用例）。
  await expect(card).toBeFocused()
  await page.keyboard.press('b')
  await expect(card.getByRole('button', { name: '4 小时' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Enter')
  // 切到第 2 题：标题与计数都变了；答掉的那题已从快照里消失，计数仍是第 2 题，共 2 题。
  const second = page.getByRole('group', { name: '要不要把成交量也画上？' })
  await expect(second).toBeVisible()
  await expect(second).toContainText('第 2 题，共 2 题')
  await expect(page.getByRole('group', { name: '先看哪个周期的走势？' })).toHaveCount(0)
  // 只剩一题：没有「先跳过」；允许自己写的这题多一行「其他…」，键位 C。
  await expect(second.getByRole('button', { name: '先跳过' })).toHaveCount(0)
  await expect(second.locator('.kc-chat-request-key')).toHaveText(['A', 'B', 'C'])
  await expect(second).toBeFocused()
  await page.keyboard.press('c')
  const text = second.getByRole('textbox', { name: '其他回答' })
  await expect(text).toBeFocused()
  // 输入框里字母是打字，不选选项。
  await page.keyboard.type('ab')
  await expect(text).toHaveValue('ab')
  await expect(second.getByRole('button', { name: '不画' })).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Enter')
  await expect(second).toHaveCount(0)
  await expect(page.locator('.kc-chat-text').last()).toContainText('（自己写的）ab')
  await expect(page.locator('.kc-chat-text').last()).toContainText('4 小时')
})

test('alice-session-questions-skip', async ({ page }) => {
  // 「先跳过」是卡里的本地操作：把这一题挪到队尾，什么也不发（第 1 题仍是第 1 题，共 2 题）。
  await openChat(page)
  await input(page).fill('来两个提问')
  await page.keyboard.press('Enter')
  const first = page.getByRole('group', { name: '先看哪个周期的走势？' })
  await expect(first).toBeVisible({ timeout: 10_000 })
  await first.getByRole('button', { name: '先跳过' }).click()
  const second = page.getByRole('group', { name: '要不要把成交量也画上？' })
  await expect(second).toContainText('第 1 题，共 2 题')
  // 轮到最后一题（原来的第 1 题回到眼前）时，Agent 那边还停在两题上，什么也没收到。
  await second.getByRole('button', { name: '先跳过' }).click()
  await expect(page.getByRole('group', { name: '先看哪个周期的走势？' })).toContainText('第 1 题，共 2 题')
})

test('alice-session-permission-does-not-steal-focus', async ({ page }) => {
  // 人在对话输入框里正要打字，Agent 弹出权限卡：卡不抢焦点，字母进输入框，回车也批不了权限（#1071）。
  await openChat(page)
  await input(page).fill('需要确认一下：看看自选')
  await page.keyboard.press('Enter')
  const card = page.getByRole('group', { name: '读取你的自选列表' })
  await expect(card).toBeVisible()
  await input(page).focus()
  await expect(input(page)).toBeFocused()
  await page.keyboard.type('are you sure')
  await expect(input(page)).toHaveValue('are you sure')
  await page.keyboard.press('Enter')
  await expect(card).toBeVisible()
  await expect(card.getByRole('button', { name: '允许' })).toHaveAttribute('aria-pressed', 'false')
  await expect(card).not.toBeFocused()
})
