// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel } from './support'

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

test('alice-session-halo: 话发出去时一圈光扫过对话面板；一轮在走时输入框的边上有光在转，停了就没了', async ({
  page,
}) => {
  await openChat(page)
  const composer = page.locator('.kc-chat-composer')
  const halo = page.locator('.kc-chat-halo')
  // 流光是输入框里的一圈遮罩，里面一块圆盘在转；只转 transform（不重画渐变）。
  const disc = composer.locator('.kc-chat-rim i')
  // 没发话：没有光环，边上也没有光。
  await expect(halo).toHaveCount(0)
  await expect(composer).not.toHaveAttribute('data-running')
  await expect(disc).toHaveCount(0)

  // 这句话让模拟 Agent 停在权限卡上：一轮一直在走，量得稳。
  await input(page).fill('需要确认一下：看看自选')
  await page.keyboard.press('Enter')
  const card = page.getByRole('group', { name: '读取你的自选列表' })
  await expect(card).toBeVisible()
  // 光环：铺满整个对话面板的一层，圆心在底边中间（输入框那头），放的是 kc-chat-halo。
  await expect(halo).toHaveCount(1)
  const [chatBox, haloBox] = await Promise.all([page.locator('.kc-chat').boundingBox(), halo.boundingBox()])
  expect(haloBox).toEqual(chatBox)
  expect(await halo.evaluate((el) => getComputedStyle(el, '::before').animationName)).toBe('kc-chat-halo')
  // 光环不挡操作：卡上的按钮照常点得到（下面就点）。
  await expect(halo).toHaveCSS('pointer-events', 'none')
  // 流光：一轮在走，输入框边上的光在转。
  await expect(composer).toHaveAttribute('data-running', '')
  await expect(disc).toHaveCSS('animation-name', 'kc-chat-rim')
  const spin = () => disc.evaluate((el) => getComputedStyle(el).transform)
  const before = await spin()
  await expect.poll(spin).not.toBe(before)
  await expect(disc).toHaveCSS('background-image', /conic-gradient/)
  if (process.env.AGENT_HALO_SHOT) await page.screenshot({ path: process.env.AGENT_HALO_SHOT })

  // 这一轮走完：光停了；光环还是那一个，没有重放。
  await card.getByRole('button', { name: '允许' }).click()
  await expect(page.getByRole('button', { name: '发送' })).toBeVisible({ timeout: 10_000 })
  await expect(composer).not.toHaveAttribute('data-running')
  await expect(disc).toHaveCount(0)
  await expect(halo).toHaveAttribute('data-run', '1')

  // 接着再问一句：流光照常转，光环不再放（那只是「发送」，不是「唤起」）。
  await input(page).fill('需要确认一下：再看一次')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('group', { name: '读取你的自选列表' })).toBeVisible()
  await expect(disc).toHaveCount(1)
  await expect(halo).toHaveAttribute('data-run', '1')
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
})

test('alice-session-composer-keeps-focus', async ({ page }) => {
  // 发第一句话开出会话时，输入框不能被换掉或禁用：焦点一直在同一个输入框里，第二句也一样（#1230）。
  await openChat(page)
  await input(page).focus()
  await input(page).fill('你好')
  // 给输入框打记号并监视它：记号还在才是同一个元素；监视 disabled，等快照那一小段被禁用的元素也会丢焦点。
  await page.evaluate(() => {
    const el = document.querySelector('.kc-chat-input')!
    el.setAttribute('data-probe', 'first')
    const seen: string[] = []
    Object.assign(window, { probeDisabled: seen })
    new MutationObserver(() => {
      if ((el as HTMLTextAreaElement).disabled) seen.push('disabled')
    }).observe(el, { attributes: true, attributeFilter: ['disabled'] })
    window.addEventListener('focusout', (event) => {
      if (event.target === el) seen.push('focusout')
    })
  })
  await page.keyboard.press('Enter')
  await expect.poll(() => sessions(page)).toHaveLength(1)
  await expect(page.locator('.kc-chat-user')).toHaveText('你好')
  await expect(input(page)).toHaveAttribute('data-probe', 'first')
  await expect(input(page)).toBeFocused()
  // 等第一轮回完（按钮换回「发送」），第二句直接接着打。
  await expect(page.getByRole('button', { name: '发送' })).toBeVisible({ timeout: 15_000 })
  await expect(input(page)).toBeFocused()
  await page.keyboard.type('再问一句')
  await page.keyboard.press('Enter')
  await expect(page.locator('.kc-chat-user')).toHaveText(['你好', '再问一句'])
  await expect(input(page)).toHaveAttribute('data-probe', 'first')
  await expect(input(page)).toBeFocused()
  expect(await page.evaluate(() => (window as unknown as { probeDisabled: string[] }).probeDisabled)).toEqual([])
})

test('alice-session-new-chat-resets', async ({ page }) => {
  // 去掉重建兜底后（#1230），点「新对话」靠会话键切换：旧消息不再显示、欢迎页回来、没发的字清掉；再开的新会话里也看不到上一个会话。
  await page.addInitScript((agent) => {
    Object.assign(window, { harnessAgent: agent })
  }, SIM_AGENT)
  await openPanel(page, { kind: 'aliceSession', symbol: null, width: 520, height: 520, toolbar: true })
  await input(page).fill('第一个会话')
  await page.keyboard.press('Enter')
  await expect(page.locator('.kc-chat-user')).toHaveText('第一个会话')
  await expect(page.getByRole('button', { name: '发送' })).toBeVisible({ timeout: 15_000 })
  await page.evaluate(() => document.querySelector('.kc-chat-input')!.setAttribute('data-probe', 'same'))
  await page.keyboard.type('没发的字')
  await expect(input(page)).toHaveValue('没发的字')
  await page.getByRole('button', { name: '新对话' }).click()
  await expect(page.getByRole('heading', { name: '问 模拟 Agent 点什么' })).toBeVisible()
  await expect(page.locator('.kc-chat-user')).toHaveCount(0)
  await expect(page.locator('.kc-chat-text')).toHaveCount(0)
  await expect(input(page)).toHaveValue('')
  // 输入框没有被重建。
  await expect(input(page)).toHaveAttribute('data-probe', 'same')
  await input(page).fill('第二个会话')
  await page.keyboard.press('Enter')
  await expect.poll(() => sessions(page)).toHaveLength(3)
  await expect(page.locator('.kc-chat-user')).toHaveText('第二个会话')
  await expect(page.getByText('第一个会话')).toHaveCount(0)
})

test('alice-session-waiting-snapshot', async ({ page }) => {
  // 第一份快照到之前（会话还在打开）：回车不发、字留在框里、发送钮置灰、输入框没被禁用；快照到了以后回车能发（#1230）。
  // 用真的 OpenAlice 客户端，把它的 HTTP 接口接到 Playwright 的路由上，快照扣住等放行。
  const base = 'http://127.0.0.1:47331'
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': '*',
  }
  const snapshot = (messages: unknown[], revision: number) => ({
    agent: 'claude',
    phase: 'idle',
    messages,
    streamingMessage: null,
    requests: [],
    error: null,
    revision,
  })
  const prompts: string[] = []
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(`${base}/**`, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const json = (body: unknown) => route.fulfill({ json: body, headers: cors })
    if (url.pathname === '/api/workspaces/quick-chat')
      return json({ workspace: { id: 'ws1' }, session: { wsId: 'ws1', sessionId: 's1' } })
    if (url.pathname.endsWith('/web/prompt')) {
      prompts.push((request.postDataJSON() as { message: string }).message)
      return json({
        ok: true,
        snapshot: snapshot(
          prompts.map((text) => ({ role: 'user', content: text })),
          2,
        ),
      })
    }
    if (url.pathname.endsWith('/web')) {
      await held
      return json(url.searchParams.has('revision') ? { unchanged: true, revision: 1 } : { snapshot: snapshot([], 1) })
    }
    return route.fulfill({ status: 404, json: { error: 'not_found' }, headers: cors })
  })
  await page.addInitScript(
    (agent) => {
      Object.assign(window, { harnessAgent: agent })
    },
    { connected: 'openalice', url: base },
  )
  await openPanel(page, { kind: 'aliceSession', symbol: null, width: 520, height: 520 })
  await input(page).fill('开场')
  await page.keyboard.press('Enter')
  await expect.poll(() => sessions(page)).toHaveLength(1)
  await expect(page.getByText('正在打开会话…')).toBeVisible()
  await input(page).focus()
  await page.keyboard.type('等一下')
  await page.keyboard.press('Enter')
  await expect(input(page)).toHaveValue('等一下')
  await expect(input(page)).toBeFocused()
  await expect(input(page)).toBeEnabled()
  await expect(page.getByRole('button', { name: '发送' })).toBeDisabled()
  expect(prompts).toEqual([])
  release()
  await expect(page.getByText('正在打开会话…')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '发送' })).toBeEnabled()
  await page.keyboard.press('Enter')
  await expect.poll(() => prompts).toEqual(['等一下'])
  await expect(input(page)).toBeFocused()
})

test('alice-session-questions', async ({ page }) => {
  // 提问卡（#1071）：模拟 Agent 一口气问两题。卡上有键位标；卡聚焦时按 B 再回车，回答第二个选项，卡切到第 2 题；
  // 第 2 题的「其他…」选中后输入框里打字不触发选项键，回车发出 optionId 为空的文字回答。
  await openChat(page)
  await input(page).fill('来两个提问')
  // 提问卡只在什么都没聚焦时才自己拿焦点（发完话焦点本来在输入框里，#1230）：提交时先让输入框失焦，卡一出来就是这个情形。
  await page.evaluate(() => {
    document.addEventListener('submit', () => (document.activeElement as HTMLElement | null)?.blur(), { once: true })
  })
  await page.keyboard.press('Enter')
  const card = page.getByRole('group', { name: '先看哪个周期的走势？' })
  await expect(card).toBeVisible({ timeout: 10_000 })
  await expect(card).toContainText('第 1 题，共 2 题')
  const keys = card.locator('.kc-chat-request-key')
  await expect(keys).toHaveText(['A', 'B', 'C'])
  await expect(keys.first()).toBeVisible()
  expect((await keys.first().boundingBox())?.width).toBe(20)
  // 权限卡不拿、输入框聚焦时也都不抢（见下面的用例）。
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
