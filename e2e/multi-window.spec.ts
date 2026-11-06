// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { enterApp } from './enter-app'
import { emptyWorkspaceState, serializeWorkspaceState } from '../src/workspace/model'

// 多窗口第 1 步（#399，决策记录 0028）：一个窗口看一个工作区，窗口之间不互相覆盖，联动跨窗口。
// 走完整界面（playwright.config.ts 的第三个 webServer）；同一个 browser context 里开两个 page 就是同一个浏览器里的两个窗口
// （共用存储、锁和广播通道）。没有截图，只断言用户看到的与存档里的。
// 后台的 page 不出帧：切到哪个窗口操作就先 bringToFront。
test.use({ baseURL: APP_ORIGIN })
// 两个窗口、冷启动的开发服务器：比默认的 30 秒宽一点。
test.setTimeout(60_000)

const ARCHIVE_KEY = 'katana.console.workspace.v1'
const PREFS_KEY = 'katana.console.prefs.v1'

// 首屏默认是五个面板的默认工作区（没有「选择一个面板」的空格；按钮原叫「选择一个小部件」，已改名）；这里的用例要从空格子加面板，所以先存一份两个空格子的存档
// （跟控制台单测的 setup 一样）。只在还没有存档时放，别的窗口写过以后不覆盖。默认工作区自己的首屏另有用例（store.test.ts）。
test.beforeEach(async ({ context }) => {
  await context.addInitScript(
    ([key, raw]) => {
      // 「新窗口」先开出 about:blank，那一页不许读存储（会抛错，记成页面异常）；只在应用的页面上放
      if (location.protocol !== 'http:') return
      if (localStorage.getItem(key) === null) localStorage.setItem(key, raw)
    },
    [ARCHIVE_KEY, serializeWorkspaceState(emptyWorkspaceState())] as const,
  )
})

// 没人接住的异常：每个用例结束时断言一个也没有。
const pageErrors: string[] = []
test.beforeEach(() => {
  pageErrors.length = 0
})
test.afterEach(() => {
  expect(pageErrors).toEqual([])
})

/** 打开一个窗口：直接开应用（没指定工作区）或者开指定的工作区网址。 */
async function openWindow(context: BrowserContext, url = '/', { deaf = false } = {}): Promise<Page> {
  const page = await context.newPage()
  // deaf：这个窗口的应用听不到存储事件（应用在页面加载前登记的 storage 监听被丢掉），模拟别的窗口刚写的那一份还在路上。
  if (deaf)
    await page.addInitScript(() => {
      const add = window.addEventListener.bind(window)
      window.addEventListener = ((type: string, ...rest: unknown[]) =>
        type === 'storage' ? undefined : (add as (...args: unknown[]) => void)(type, ...rest)) as typeof add
    })
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(url)
  // 根路径先是开屏页：进最近没被别的窗口占着的工作区。
  if (url === '/') await enterApp(page)
  await page.bringToFront()
  // 界面（或「已在另一个窗口打开」）出来以后才算开好：工作区的锁在这之前已经拿过了（或被拦下了）。
  await expect(page.getByRole('button', { name: '打开菜单' }).or(page.getByRole('alert'))).toBeVisible()
  return page
}

type Saved = {
  activeWorkspaceId: string
  workspaces: {
    id: string
    name: string
    layout: { panes: { widgets: { kind: string; id: string; symbol: string | null }[] }[] }
  }[]
}
const archive = (page: Page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null') as Saved | null, ARCHIVE_KEY)
const kindsIn = (saved: Saved | null, workspaceId: string) =>
  saved?.workspaces
    .find((item) => item.id === workspaceId)
    ?.layout.panes.flatMap((pane) => pane.widgets.map((w) => w.kind)) ?? []
const workspaceOf = (page: Page) => new URL(page.url()).hash.replace('#/w/', '')

async function addPanel(page: Page, name: string) {
  await page.bringToFront()
  await page.getByRole('button', { name: '选择一个面板' }).first().click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}

test('multi-window-layouts-survive-reload', async ({ context }) => {
  const a = await openWindow(context)
  const idA = workspaceOf(a)
  // 第二个窗口直接开应用：第一个窗口占着的工作区它不碰，落到一个新的。
  const b = await openWindow(context)
  const idB = workspaceOf(b)
  expect(idB).not.toBe(idA)
  await expect(b.getByRole('heading', { name: '这个工作区已在另一个窗口打开' })).toHaveCount(0)

  // 两个窗口各改自己工作区的布局（交替改，谁也不盖谁）。
  await addPanel(a, '图表')
  await addPanel(b, '市场深度')
  await a.bringToFront()
  await a.getByRole('button', { name: '选择一个面板' }).first().click()
  await a.getByRole('menuitem', { name: '热力图', exact: true }).click()
  await addPanel(b, 'All Prices')

  // 存档里两边的改动都在。
  const saved = await archive(a)
  expect(kindsIn(saved, idA).sort()).toEqual(['chart', 'heatmap'])
  expect(kindsIn(saved, idB).sort()).toEqual(['allPrices', 'dom'])

  // 刷新以后各自回到自己的工作区，两边的改动都还在（用户看到的）。
  await a.reload()
  await b.reload()
  await expect(a).toHaveURL(new RegExp(`#/w/${idA}$`))
  await a.bringToFront()
  await expect(a.getByRole('heading', { name: '这个工作区已在另一个窗口打开' })).toHaveCount(0)
  await expect(a.getByText('未选品种').first()).toBeVisible()
  expect(kindsIn(await archive(a), idA).sort()).toEqual(['chart', 'heatmap'])
  await expect(b).toHaveURL(new RegExp(`#/w/${idB}$`))
  expect(kindsIn(await archive(b), idB).sort()).toEqual(['allPrices', 'dom'])
  // 两个窗口的标签栏里都看得到两个工作区（新建的同步过来了）。
  for (const page of [a, b]) {
    await page.bringToFront()
    const tabs = page.getByRole('navigation', { name: '工作区' })
    await expect(tabs.getByText('工作区 1')).toBeVisible()
    await expect(tabs.getByText('工作区 2')).toBeVisible()
  }
})

// 存档不整份覆盖：b 窗口听不到存储事件（模拟 a 刚写的那一份还在路上，两边几乎同时写；见 openWindow 的 deaf），b 改自己的工作区时存档里 a 刚写的改动不能被盖掉；
// 收到事件以后两边也一致。
test('multi-window-stale-write-keeps-other-edits', async ({ context }) => {
  const a = await openWindow(context)
  const b = await openWindow(context, '/', { deaf: true })
  const [idA, idB] = [workspaceOf(a), workspaceOf(b)]

  await addPanel(a, '图表')
  await addPanel(b, '市场深度')
  // b 没听见 a 的改动，但写的时候读的是存储里最新的一份：两个工作区的改动都在存档里。
  const saved = await archive(b)
  expect(kindsIn(saved, idA)).toEqual(['chart'])
  expect(kindsIn(saved, idB)).toEqual(['dom'])
  // 刷新 b：它读到的就是合并后的存档，a 的图表在。
  await b.reload()
  await expect(b.getByRole('button', { name: '打开菜单' })).toBeVisible()
  expect(kindsIn(await archive(b), idA)).toEqual(['chart'])
  // a 听得到 b 写的：a 的内存里也有 b 的工作区的改动，a 再改自己的时不会把它盖掉。
  await a.bringToFront()
  await a.getByRole('button', { name: '选择一个面板' }).first().click()
  await a.getByRole('menuitem', { name: '热力图', exact: true }).click()
  const final = await archive(a)
  expect(kindsIn(final, idA).sort()).toEqual(['chart', 'heatmap'])
  expect(kindsIn(final, idB)).toEqual(['dom'])
})

// 联动跨窗口：两个窗口各有一张联动组 A 的图，一边换品种，另一边同组的图跟着换。
// 面板用 window.katana 加（新连上的脚本 Agent 默认只能读，这里在存储里预先放开「改面板」，跟用户在设置里放开是同一份数据），
// 改品种走 panelAction，跟界面上选品种是同一个入口；看的是另一个窗口里图表头部用户看得到的品种名。
test('multi-window-linked-symbol', async ({ context }) => {
  await context.addInitScript((key) => {
    if (location.protocol !== 'http:' || localStorage.getItem(key) !== null) return
    const grant = { name: 'e2e', kind: 'script', levels: { panels: 'allow' }, scope: 'all', createdAt: 1 }
    localStorage.setItem(key, JSON.stringify({ agentPermissions: { version: 1, agents: { 'script:e2e': grant } } }))
  }, PREFS_KEY)
  const a = await openWindow(context)
  const b = await openWindow(context)
  expect(workspaceOf(b)).not.toBe(workspaceOf(a))

  /** 在这个窗口的工作区里加一张联动组 A 的图，返回面板 id。 */
  const addLinkedChart = (page: Page) =>
    page.evaluate(() => {
      const agent = window.katana!.connect({ kind: 'script', name: 'e2e' })
      const added = agent.addPanel('chart') as { ok: boolean; widgetId?: string }
      agent.exec(added.widgetId!, { type: 'group', group: 'A' })
      return added.widgetId!
    })
  const idA = await addLinkedChart(a)
  const idB = await addLinkedChart(b)
  const symbolButton = (page: Page) => page.getByRole('button', { name: /选择品种|BTCUSDT|ETHUSDT/ }).first()
  await b.bringToFront()
  await expect(symbolButton(b)).toContainText('选择品种')

  // a 窗口换品种：b 窗口同组的图头部跟着换，b 的存档里那张图的品种也换了。
  await a.bringToFront()
  const changed = await a.evaluate(
    (id) =>
      window.katana!.connect({ kind: 'script', name: 'e2e' }).exec(id, { type: 'symbol', symbol: 'BTCUSDT.BINANCE' }),
    idA,
  )
  expect(changed).toMatchObject({ ok: true })
  await b.bringToFront()
  await expect(symbolButton(b)).toContainText('BTCUSDT')
  await expect.poll(async () => symbolOfWidget(await archive(b), idB)).toBe('BTCUSDT.BINANCE')

  // 反过来：b 换，a 跟着换。
  await b.evaluate(
    (id) =>
      window.katana!.connect({ kind: 'script', name: 'e2e' }).exec(id, { type: 'symbol', symbol: 'ETHUSDT.BINANCE' }),
    idB,
  )
  await a.bringToFront()
  await expect(symbolButton(a)).toContainText('ETHUSDT')
})

function symbolOfWidget(saved: Saved | null, widgetId: string): string | null | undefined {
  return saved?.workspaces
    .flatMap((item) => item.layout.panes.flatMap((pane) => pane.widgets))
    .find((widget) => widget.id === widgetId)?.symbol
}

// 第二个窗口要开已经被占着的工作区：被拦下并提示，存档没被覆盖；它给的出路能用。
test('multi-window-same-workspace-blocked', async ({ context }) => {
  const a = await openWindow(context)
  const idA = workspaceOf(a)
  await addPanel(a, '图表')
  const before = await archive(a)
  expect(kindsIn(before, idA)).toEqual(['chart'])

  // b 直接打开 a 正在看的工作区的网址。
  const b = await openWindow(context, a.url())
  await expect(b.getByRole('heading', { name: '这个工作区已在另一个窗口打开' })).toBeVisible()
  await expect(b.getByText('正在另一个窗口里看')).toBeVisible()
  // 没有激活它：工作区界面（顶栏菜单）没出来，存档原样。
  await expect(b.getByRole('button', { name: '打开菜单' })).toHaveCount(0)
  expect(await archive(b)).toEqual(before)
  // 没有别的空闲工作区：出路只有「新建工作区」。
  await expect(b.getByRole('button', { name: /^打开「/ })).toHaveCount(0)

  // 出路：新建工作区，落到一个新的工作区里；a 的图还在存档里，a 窗口也没变。
  await b.getByRole('button', { name: '新建工作区' }).click()
  await expect(b.getByRole('button', { name: '打开菜单' })).toBeVisible()
  expect(workspaceOf(b)).not.toBe(idA)
  const after = await archive(b)
  expect(kindsIn(after, idA)).toEqual(['chart'])
  expect(after?.workspaces).toHaveLength(2)
  await a.bringToFront()
  await expect(a).toHaveURL(new RegExp(`#/w/${idA}$`))
  await expect(a.getByText('未选品种').first()).toBeVisible()
  await expect(a.getByRole('navigation', { name: '工作区' }).getByText('工作区 2')).toBeVisible()

  // a 窗口关掉以后，工作区放出来，另一个窗口再要就拿得到。
  await a.close()
  const c = await context.newPage()
  await c.setViewportSize({ width: 1280, height: 800 })
  await c.goto(`/#/w/${idA}`)
  await expect(c.getByRole('button', { name: '打开菜单' })).toBeVisible()
  await expect(c.getByRole('heading', { name: '这个工作区已在另一个窗口打开' })).toHaveCount(0)
})

// 顶栏「+ › 新窗口」：新开的窗口落到另一个工作区（不是把同一个工作区再开一遍，那会被「已在另一个窗口打开」拦下）。
test('multi-window-new-window-menu', async ({ context }) => {
  const a = await openWindow(context)
  const idA = workspaceOf(a)
  const opened = context.waitForEvent('page')
  await a.getByRole('button', { name: '新建', exact: true }).click()
  await a.getByRole('menuitem', { name: '新窗口' }).click()
  const b = await opened
  b.on('pageerror', (error) => pageErrors.push(error.message))
  await b.waitForURL(/#\/w\//)
  await expect(b.getByRole('button', { name: '打开菜单' })).toBeVisible()
  await expect(b.getByRole('heading', { name: '这个工作区已在另一个窗口打开' })).toHaveCount(0)
  expect(workspaceOf(b)).not.toBe(idA)
})

// 被拦下的窗口给的出路：每个当前没人占着的工作区一个按钮，再加「新建工作区」；点一个就进那个工作区。
test('multi-window-blocked-lists-free-workspaces', async ({ context }) => {
  const a = await openWindow(context)
  const first = workspaceOf(a)
  // a 再建一个标签：a 切到第二个，第一个放出来（先拿新的再放旧的）。
  await a.getByRole('button', { name: '新建', exact: true }).click()
  await a.getByRole('menuitem', { name: '新标签' }).click()
  await expect.poll(() => workspaceOf(a)).not.toBe(first)
  const second = workspaceOf(a)
  await expect(a.getByRole('button', { name: '打开菜单' })).toBeVisible()

  const b = await openWindow(context, `/#/w/${second}`)
  await expect(b.getByRole('heading', { name: '这个工作区已在另一个窗口打开' })).toBeVisible()
  await expect(b.getByRole('button', { name: '打开「工作区 1」' })).toBeVisible()
  await expect(b.getByRole('button', { name: '打开「工作区 2」' })).toHaveCount(0)
  await expect(b.getByRole('button', { name: '新建工作区' })).toBeVisible()
  await b.getByRole('button', { name: '打开「工作区 1」' }).click()
  await expect(b.getByRole('button', { name: '打开菜单' })).toBeVisible()
  expect(workspaceOf(b)).toBe(first)
})

// 主菜单 › 工作区：别的窗口占着的工作区标出来，点它不切换并说明原因，它的「在新窗口打开」置灰；当前的和空闲的不受影响。
test('multi-window-workspace-menu-marks-busy', async ({ context }) => {
  const a = await openWindow(context)
  const b = await openWindow(context)
  const idA = workspaceOf(a)
  const idB = workspaceOf(b)
  expect(idB).not.toBe(idA)
  await b.bringToFront()
  await b.getByRole('button', { name: '打开菜单' }).click()
  await b.getByRole('menuitem', { name: '工作区', exact: true }).click()
  const submenu = b.getByRole('menu', { name: '工作区' })
  const busy = submenu.getByRole('menuitemcheckbox', { name: /工作区 1/ })
  const mine = submenu.getByRole('menuitemcheckbox', { name: /工作区 2/ })
  await expect(busy).toContainText('在其他窗口')
  await expect(mine).not.toContainText('在其他窗口')
  await expect(submenu.getByRole('menuitem', { name: '在新窗口打开：工作区 1' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await expect(submenu.getByRole('menuitem', { name: '在新窗口打开：工作区 2' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  )

  // 点被占着的：不切换，菜单还开着，提示说原因。
  await busy.click()
  await expect(submenu.getByRole('status')).toHaveText('这个工作区已在另一个窗口打开')
  await expect(b).toHaveURL(new RegExp(`#/w/${idB}$`))
  await expect(busy).toBeVisible()

  // a 关掉以后工作区放出来：重新打开菜单，标记没了，点它能切过去。
  await a.close()
  await b.keyboard.press('Escape')
  await b.keyboard.press('Escape')
  await b.getByRole('button', { name: '打开菜单' }).click()
  await b.getByRole('menuitem', { name: '工作区', exact: true }).click()
  await expect(submenu.getByRole('menuitemcheckbox', { name: /工作区 1/ })).not.toContainText('在其他窗口')
  await submenu.getByRole('menuitemcheckbox', { name: /工作区 1/ }).click()
  await expect(b).toHaveURL(new RegExp(`#/w/${idA}$`))
})
