// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { startFakeAshare, type FakeAshare } from '../packages/service/src/dev/fake-ashare.ts'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

// 「综合看盘」模板（#782 起头，#1801 照复盘吧看盘工作台补齐）：整个应用连一个真的服务进程，A 股连接器指向本机的假上游（dev/fake-ashare.ts）。
// 走的是用户的路：「新建 › 从模板新建 › A 股 · 盘中盯盘 › 综合看盘」，得到一块看板，再从格子里连上 A 股公开数据（一个面板里的组件网格，十格叠着页签，共十四个模块），
// 十格都在一屏里；假上游给得出数的几格（状态条的指数、指数表、题材热点、最新涨停，#1801 接上的资金流向、人气榜、大盘直播、分时）有数；
// 放大、编辑布局（移除、加页签）、组件库（搜索、添加）都真的改了看板。
// 假上游只证明我们按这些接口取、按这些字段画；真的东方财富、同花顺、腾讯没有测（沙箱连不上，未验证）。

test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

let upstream: FakeAshare | null = null
let service: ChildProcess | null = null
let dir = ''

async function startService(): Promise<Handoff> {
  upstream = await startFakeAshare()
  dir = join(tmpdir(), `katana-e2e-ashare-screen-${randomUUID()}`)
  await mkdir(dir, { mode: 0o700 })
  await mkdir(join(dir, 'data'))
  const handoffFile = join(dir, 'service.json')
  const spawned = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: handoffFile,
        KATANA_SERVICE_ORIGINS: APP_ORIGIN,
        KATANA_DATA_DIR: join(dir, 'data'),
        KATANA_ASHARE: JSON.stringify({ endpoints: upstream.endpoints }),
        KATANA_BINANCE: 'off',
        KATANA_MACRO: 'off',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  service = spawned
  await new Promise<void>((resolve, reject) => {
    spawned.stdout!.on('data', (chunk: Buffer) => chunk.toString('utf8').includes('地址与 token 写在') && resolve())
    spawned.once('exit', (code) => reject(new Error(`服务进程退出了（${code}）`)))
  })
  const handoff = await readHandoff(handoffFile)
  if (!handoff) throw new Error('服务没写交接文件')
  return handoff
}

test.afterEach(async () => {
  const running = service
  service = null
  if (running && running.exitCode === null) {
    const exited = new Promise((resolve) => running.once('exit', resolve))
    running.kill('SIGKILL')
    await exited
  }
  await upstream?.close()
  upstream = null
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = ''
})

async function openWithService(page: Page, handoff: Handoff) {
  await page.addInitScript(
    (endpoint) => {
      Object.assign(window, {
        katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
      })
    },
    { url: handoff.url, token: handoff.token },
  )
  await openApp(page)
}

// 十格：顶上的状态条（市场全景），上一排情绪、涨跌结构、题材、连板梯队，右边一条最新涨停，下一排指数、炸板、亏钱效应、短时异动。
// 叠着页签的格，名字是当前那个页签的工具。
const TILES = [
  '市场状态',
  '市场情绪',
  '市场广度',
  '题材热点',
  '连板梯队',
  '最新涨停',
  'A 股指数',
  '炸板',
  '跌停',
  '涨速',
]

test('ashare-first-screen: 从模板新建「综合看盘」，复盘吧看盘工作台的十四个模块都在一屏里，有数，放大、编辑布局、组件库都能用', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openWithService(page, await startService())
  // 涨平跌家数要取不到（下面断言「取不到是一条短横」）：假上游在交易日 09:25 之后其实给得出涨跌分布与家数，
  // 以前靠东方财富一个请求口排队慢、断言时还没回来才过；#1801 分开请求口后它回得快，所以直接让家数的接口（ulist.np）失败。
  upstream!.fail('emulist', 502)

  // 新建 › 从模板新建 › A 股 · 盘中盯盘 › 综合看盘。
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  // 模板按复盘吧的页面分组，一组一个子菜单。
  await page
    .getByRole('menu', { name: '从模板新建' })
    .getByRole('menuitem', { name: /^A 股 · 盘中盯盘/ })
    .click()
  await page.getByRole('menu', { name: 'A 股 · 盘中盯盘' }).getByRole('menuitem', { name: '综合看盘' }).click()

  // 标签名是模板的名字（不是「工作区 N」）。
  const tabs = page.getByRole('navigation', { name: '工作区' })
  await expect(tabs.getByRole('link', { name: /综合看盘/ })).toHaveAttribute('aria-current', 'page')

  // 整个工作区只有一个面板，它是一块看板：十格，每格的名字是当前那个工具的名字。
  await expect(page.locator('.kc-pane')).toHaveCount(1)
  const board = page.locator('.kc-board')
  const tiles = board.locator('.kc-board-tile')
  const tile = (name: string) => board.locator(`.kc-board-tile[aria-label="${name}"]`)
  await expect(tiles).toHaveCount(10)
  for (const name of TILES) await expect(tile(name)).toBeVisible()
  // 复盘吧看盘工作台的十四个模块都在：十格加叠着的页签（板块排行、资金流向、人气榜、龙虎榜、大盘直播、分时、回封、炸板回落、跌速）。
  for (const [name, tabsOf] of [
    ['题材热点', ['题材热点', '板块排行', '资金流向', '人气榜']],
    ['最新涨停', ['最新涨停', '龙虎榜', '大盘直播']],
    ['A 股指数', ['A 股指数', '分时']],
    ['炸板', ['炸板', '回封']],
    ['跌停', ['跌停', '炸板回落']],
    ['涨速', ['涨速', '跌速', '盘中异动']],
  ] as const)
    await expect(tile(name).getByRole('tab')).toHaveText([...tabsOf])
  // 看板的工具条上是「添加组件」「编辑布局」，没有单个工具才有的「工具」下拉。
  const pane = page.locator('.kc-pane')
  await expect(pane.getByRole('button', { name: '编辑布局' })).toBeVisible()
  await expect(pane.getByRole('button', { name: '添加组件' })).toBeVisible()

  // 还没连 A 股数据：各格停在「没有连接提供数据集」，网格照样排好了。最新涨停那一格在右边一条、从状态条下面到底。
  await expect(tile('题材热点').getByText(/没有连接提供/)).toBeVisible()
  const feed = (await tile('最新涨停').boundingBox())!
  expect(feed.x).toBeGreaterThan(1200)
  expect(feed.width).toBeLessThan(360)
  expect(feed.height).toBeGreaterThan(600)
  // 从格子里的「连接…」连上 A 股公开数据。
  await tile('题材热点').getByRole('button', { name: '连接…' }).click()
  await page
    .getByRole('dialog', { name: /连接/ })
    .getByRole('button', { name: '添加', exact: true })
    .click()
  await page
    .getByRole('dialog', { name: /连接/ })
    .getByRole('button', { name: /^A 股/ })
    .first()
    .click()
  await page.keyboard.press('Escape')

  // 没有一格停在「没有连接提供数据集」：各格的数据集服务都认（题材热点 cn.themes 是这一版新加的）。
  await expect(page.getByText('没有连接提供数据集')).toHaveCount(0, { timeout: 60_000 })
  // 假上游给得出数的，画出来了：状态条上有上证指数的点位，指数表有行。
  const strip = tile('市场状态')
  await expect(strip.getByText('上证指数')).toBeVisible({ timeout: 30_000 })
  await expect(strip.locator('.kc-an-headline-value').first()).toHaveText(/^\d,\d{3}\.\d{2}$/, { timeout: 30_000 })
  await expect(tile('A 股指数').getByText('上证指数')).toBeVisible({ timeout: 30_000 })
  // 题材热点：假同花顺给两只涨停（茅台「Liquor+Price hike」2/2 板 09:25 封、宁德「Solid-state battery+Q3 growth」首板 10:01 封），
  // 拆成四个题材、各 1 只；同数首封早的在前，所以前两行是茅台的两个题材，龙头是茅台、最高 2 板。
  const themeRows = tile('题材热点').locator('tbody tr')
  await expect(themeRows).toHaveCount(4, { timeout: 30_000 })
  await expect(themeRows.first().locator('td')).toHaveText(['Liquor', '1', '2', '贵州茅台'])
  await expect(themeRows.nth(2).locator('td')).toHaveText(['Q3 growth', '1', '1', '宁德时代'])
  // 最新涨停：新的在上面（宁德 10:01 在茅台 09:25 上面），第二行是涨停原因原文。
  const limitUps = tile('最新涨停').locator('.kc-an-feed > li')
  await expect(limitUps).toHaveCount(2, { timeout: 30_000 })
  await expect(limitUps.first().locator('.kc-an-feed-name')).toHaveText('宁德时代')
  await expect(limitUps.first().locator('.kc-an-feed-detail')).toHaveText('Solid-state battery+Q3 growth')
  await expect(limitUps.nth(1).locator('.kc-an-feed-type')).toHaveText('2/2')
  const twoLines = (await limitUps.first().boundingBox())!
  expect(twoLines.height).toBeGreaterThan(40)
  // 资金流向（#1801 接上新浪资金流向）：假新浪给三个行业，按净流入从多到少；第一行净流入最多、领涨股茅台，最后一行是净流出。
  await tile('题材热点').getByRole('tab', { name: '资金流向' }).click()
  const fundFlow = tile('资金流向')
  const flowRows = fundFlow.locator('tbody tr')
  await expect(flowRows).toHaveCount(3, { timeout: 30_000 })
  await expect(flowRows.first().locator('td').first()).toHaveText('Fake industry new_fake1')
  await expect(flowRows.first().locator('td').last()).toHaveText('贵州茅台')
  await expect(flowRows.last().locator('td').first()).toHaveText('Fake industry new_fake3')
  await expect(fundFlow.getByText('未接数据源')).toHaveCount(0)
  // 人气榜（同花顺热榜）：按名次，第一名宁德时代带「2 days 2 boards」标签和两个概念。
  await fundFlow.getByRole('tab', { name: '人气榜' }).click()
  const popularRows = tile('人气榜').locator('tbody tr')
  await expect(popularRows).toHaveCount(3, { timeout: 30_000 })
  await expect(popularRows.first().locator('td').nth(0)).toHaveText('1')
  await expect(popularRows.first().locator('td').nth(1)).toHaveText('宁德时代')
  await expect(popularRows.first().locator('td').nth(3)).toHaveText('2 days 2 boards')
  await expect(popularRows.first().locator('td').nth(4)).toHaveText('Fake concept X、Fake concept Y')
  await tile('人气榜').getByRole('tab', { name: '题材热点' }).click()
  await expect(tile('题材热点')).toBeVisible()
  // 大盘直播（东方财富快讯）：新的在上面；标红的那条写「重要」，第二行是去掉重复标题的正文。
  await tile('最新涨停').getByRole('tab', { name: '大盘直播' }).click()
  const news = tile('大盘直播').locator('.kc-an-feed > li')
  await expect(news).toHaveCount(3, { timeout: 30_000 })
  await expect(news.locator('.kc-an-feed-name')).toHaveText(['Fake headline 3', 'Fake headline 2', 'Fake headline 1'])
  await expect(news.nth(1).locator('.kc-an-feed-type')).toHaveText('重要')
  await expect(news.nth(1).locator('.kc-an-feed-detail')).toHaveText('Fake body text 2.')
  await expect(news.first().locator('.kc-an-feed-type')).toHaveText('')
  await tile('大盘直播').getByRole('tab', { name: '最新涨停' }).click()
  // 分时（腾讯分时）：四个指数的涨跌画在一张图上，四条线都有点；下面两市累计成交额今天的线在昨天的上面（假上游今天放量两成）。
  await tile('A 股指数').getByRole('tab', { name: '分时' }).click()
  const charts = tile('分时').locator('.kc-an-series')
  await expect(charts).toHaveCount(2, { timeout: 30_000 })
  await expect(charts.first().locator('.kc-an-series-legend li')).toHaveText(['上证', '深成', '创业板', '科创 50'])
  await expect(charts.first().locator('.kc-an-hist-axis span').first()).toHaveText('09:30')
  const lines = charts.first().locator('polyline')
  await expect(lines).toHaveCount(4)
  for (const line of await lines.all())
    expect(((await line.getAttribute('points')) ?? '').split(' ').length).toBeGreaterThan(1)
  await expect(charts.nth(1).locator('.kc-an-series-legend li')).toHaveText(['今天', '昨天'])
  const lastY = async (index: number) =>
    Number(
      (await charts.nth(1).locator('polyline').nth(index).getAttribute('points'))!.split(' ').at(-1)!.split(',')[1],
    )
  // SVG 的 y 往下长：今天的线更高，y 更小。
  expect(await lastY(0)).toBeLessThan(await lastY(1))
  await tile('分时').getByRole('tab', { name: 'A 股指数' }).click()
  await expect(tile('A 股指数')).toBeVisible()
  // 连板梯队、炸板、跌停、涨速（#1801）：这几格和状态条、情绪格同时取同一组涨停池，服务里共用一次；原先在真上游下排在十几次重复请求后面，
  // 96 秒还没轮到。假上游：涨停 600519（2 板）、300750（首板），昨日涨停 920992（1 板，今天没接上），炸板 688981，跌停 000004。
  // 组名带档位：原先 Lingui 把模板里的 {value} 吃掉，每组都叫「板」。
  const ladder = tile('连板梯队')
  await expect(ladder.locator('.kc-an-group-title')).toHaveText(['2板', '1板'], { timeout: 30_000 })
  await expect(ladder.getByText('Fake 600519')).toBeVisible()
  await expect(ladder.getByText('Fake 300750')).toBeVisible()
  const brokenRows = tile('炸板').locator('tbody tr')
  await expect(brokenRows).toHaveCount(1, { timeout: 30_000 })
  await expect(brokenRows.first().locator('td').first()).toHaveText('Fake 688981')
  const downRows = tile('跌停').locator('tbody tr')
  await expect(downRows).toHaveCount(1, { timeout: 30_000 })
  await expect(downRows.first().locator('td').first()).toHaveText('*ST Fake 000004')
  // 涨速 = 火箭发射 + 快速反弹，新的在上面；假上游照真上游带了一条深市 B 股（200488），A 股的数据集跳过它，原先一条 B 股就让整张表报格式变了。
  const speedUp = tile('涨速').locator('.kc-an-feed > li')
  await expect(speedUp.locator('.kc-an-feed-name')).toHaveText(['Fake 600519', 'Fake 300750'], { timeout: 30_000 })
  await expect(speedUp.locator('.kc-an-feed-type')).toHaveText(['火箭发射', '快速反弹'])
  await tile('涨速').getByRole('tab', { name: '跌速' }).click()
  const speedDown = tile('跌速').locator('.kc-an-feed > li')
  await expect(speedDown.locator('.kc-an-feed-name')).toHaveText(['Fake 688981', '*ST Fake 000004'], {
    timeout: 30_000,
  })
  await tile('跌速').getByRole('tab', { name: '涨速' }).click()
  // 没验证的（涨跌家数、情绪）：家数的接口在这个用例里失败（见开头）。连真的东方财富时出不出数，要用户在自己电脑上看（未验证）。
  if (process.env.ASHARE_SCREEN_SHOT) await page.screenshot({ path: process.env.ASHARE_SCREEN_SHOT })

  // 一张看板只有一种空态（#1801）：取不到数的格，正文藏起来，格子正中一块铭牌「未接到数据」、原因、数据集编号。
  // 市场广度：涨平跌家数的接口在这个用例里失败（见开头），整格取不到数，盖这块铭牌（连板梯队 #1801 修好后有数了，不再拿它当空格）。
  // 断言用户看得到它：有大小、在格子里、在它的中点上取到的就是它（没被别的东西盖住），正文的表确实藏了。
  const idle = tile('市场广度')
  const plate = idle.locator('.kc-board-idle-plate')
  await expect(plate).toBeVisible({ timeout: 30_000 })
  await expect(plate.locator('b')).toHaveText('未接到数据')
  await expect(plate.locator('.kc-board-idle-reason')).toHaveText(/^(返回为空|报错：.+|取数中|超时：10 秒没有回应)$/)
  await expect(plate.locator('code')).toHaveText(/^cn\./)
  await expect(plate).toHaveCSS('opacity', '1')
  const plateBox = (await plate.boundingBox())!
  const idleBox = (await idle.boundingBox())!
  expect(plateBox.width).toBeGreaterThan(80)
  expect(plateBox.height).toBeGreaterThan(30)
  expect(plateBox.x).toBeGreaterThan(idleBox.x)
  expect(plateBox.x + plateBox.width).toBeLessThan(idleBox.x + idleBox.width)
  const onTop = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest('.kc-board-idle-plate') !== null,
    { x: plateBox.x + plateBox.width / 2, y: plateBox.y + plateBox.height / 2 },
  )
  expect(onTop).toBe(true)
  await expect(idle.locator('.kc-an')).toHaveCSS('visibility', 'hidden')
  // 取到数的格不盖铭牌。
  await expect(tile('A 股指数').locator('.kc-board-idle-plate')).toHaveCount(0)

  // 字的对比度（readability.md「对比够用就好」：对比 < 4.5:1 的不是文字）：看板上每段看得见的字，字色按自己与祖先的透明度
  // 跟往上叠出来的底色混，算 WCAG 对比度。渐变与图案底不算，按它下面的底色算。连板梯队里没接上的那段（假上游的 920992）
  // 原先整行半透明，跌幅掉到 2.3:1（2026-11-12 实测）。
  await expect(ladder.locator('tr.is-muted')).not.toHaveCount(0)
  const lowContrast = await board.evaluate((root) => {
    const rgba = (value: string) => (value.match(/[\d.]+/g) ?? []).map(Number)
    const linear = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)
    const luminance = ([r, g, b]: number[]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
    const mix = (top: number[], bottom: number[], alpha: number) =>
      bottom.map((channel, i) => top[i] * alpha + channel * (1 - alpha))
    const low: string[] = []
    const seen = new Set<Element>()
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const element = walker.currentNode.parentElement
      if (!element || seen.has(element) || !walker.currentNode.textContent?.trim()) continue
      seen.add(element)
      const style = getComputedStyle(element)
      const [r, g, b, alpha = 1] = rgba(style.color)
      if (element.getBoundingClientRect().width === 0 || style.visibility === 'hidden' || alpha === 0) continue
      let opacity = 1
      let opaque = false
      const layers: number[][] = []
      for (let node: Element | null = element; node; node = node.parentElement) {
        const nodeStyle = getComputedStyle(node)
        opacity *= Number(nodeStyle.opacity)
        const [br, bg, bb, ba = 1] = rgba(nodeStyle.backgroundColor)
        if (opaque || ba === 0) continue
        layers.push([br, bg, bb, ba])
        opaque = ba === 1
      }
      let base = [0, 0, 0]
      for (const [br, bg, bb, ba] of layers.reverse()) base = mix([br, bg, bb], base, ba)
      const [hi, lo] = [luminance(mix([r, g, b], base, alpha * opacity)), luminance(base)].sort((x, y) => y - x)
      const ratio = (hi + 0.05) / (lo + 0.05)
      if (ratio < 4.5) low.push(`${element.textContent!.trim().slice(0, 12)} ${ratio.toFixed(2)}:1`)
    }
    return low
  })
  expect(lowContrast).toEqual([])
  // 文头并进面板工具条那一行（用户 2026-11-12「占用屏幕宝贵信息」）：看板名在工具条最左边，单号、交易日、时刻在右组；
  // 看板正文从上到下就是网格，没有单独的文头与页脚（来源、色标）；窗口最底下也没有状态栏。
  const toolbar = page.locator('.kc-panel').filter({ has: board }).getByRole('toolbar', { name: '面板工具条' })
  await expect(toolbar.locator('.kc-board-group')).toHaveText('A 股 · 盘中盯盘')
  await expect(toolbar.locator('.kc-board-title')).toHaveText('综合看盘')
  // 「KATANA 交易台」跟左上角的 logo 重复、左边那个交易日框跟右边的交易日重复，都划掉了（用户 2026-11-12）。
  await expect(toolbar.getByText('KATANA 交易台')).toHaveCount(0)
  await expect(toolbar.locator('[data-tool="tradeDate"]')).toHaveCount(0)
  const boardBox = (await board.boundingBox())!
  const gridBox = (await board.locator('.kc-board-grid').boundingBox())!
  expect(Math.abs(gridBox.y - boardBox.y)).toBeLessThan(2)
  expect(Math.abs(gridBox.y + gridBox.height - (boardBox.y + boardBox.height))).toBeLessThan(2)
  await expect(page.getByRole('contentinfo', { name: '状态栏' })).toHaveCount(0)
  // 交易日是真的日子（A 股数据的 asOf 按上海时区折成日期），不写「最近交易日」这类字。
  const fields = toolbar.locator('.kc-board-fields').filter({ hasText: '交易日' })
  await expect(fields.getByText('交易日', { exact: true }).locator('xpath=following-sibling::dd')).toHaveText(
    /^\d{4}-\d{2}-\d{2}$/,
  )
  await expect(fields).not.toContainText('最近交易日')

  // 三层的层级，看得见的：
  // 1 状态条在网格的最上面占满一行（上面是面板工具条），不带格头，数是这块看板里最大的字（16px），名字是 11px 的小字。
  const stripBox = (await strip.boundingBox())!
  expect(Math.round(stripBox.y)).toBe(Math.round(gridBox.y))
  expect(stripBox.width).toBeGreaterThan(gridBox.width - 2)
  await expect(strip.locator('.kc-board-tile-head')).toBeHidden()
  await expect(strip.locator('.kc-an-headline').first()).toHaveCSS('font-size', '16px')
  await expect(strip.locator('.kc-an-text').first()).toHaveCSS('font-size', '11px')
  // 状态条上取不到的数是一条短横，不是 0：涨平跌家数的接口在这个用例里失败（见开头）。
  // 取不到有两种：数据集给了空（写「—」），或者说了原因（09:25 集合竞价出结果之前池子还没有数据）。状态条上两种都只占一条短横的宽度，
  // 原因不摊开（放大这一格才看得到）。哪一种取决于跑测试的钟点，所以两种都认。
  const breadthValues = await strip
    .locator('.kc-an-headline')
    .nth(3)
    .locator('.kc-an-headline-value')
    .evaluateAll((values) =>
      values.map((value) => ({
        dash: value.textContent === '—',
        reason: value.classList.contains('is-unavailable'),
        width: value.getBoundingClientRect().width,
      })),
    )
  expect(breadthValues).toHaveLength(3)
  for (const value of breadthValues) {
    expect(value.dash || value.reason).toBe(true)
    expect(value.width).toBeLessThan(20)
  }
  await expect(strip.getByText(/^0$/)).toHaveCount(0)
  // 2 主区（题材热点、连板梯队）的格头是 12px、600 的字重；普通格是 11px 的灰字（叠着页签的格头是页签，字重看单个工具的格）。
  await expect(tile('连板梯队').locator('.kc-board-tile-title')).toHaveCSS('font-weight', '600')
  await expect(tile('题材热点').locator('.kc-board-tile-head')).toHaveCSS('font-size', '12px')
  await expect(tile('A 股指数').locator('.kc-board-tile-head')).toHaveCSS('font-size', '11px')
  await expect(tile('市场情绪').locator('.kc-board-tile-title')).toHaveCSS('font-weight', '500')
  // 看板里不摊开说明（用户 2026-11-12：「说明都可以隐藏掉，不在这里」）：情绪分那一句「怎么算的」收进仪表的悬停提示。
  await expect(tile('市场情绪').locator('.kc-an-gauge-note')).toBeHidden()
  await expect(tile('市场情绪').locator('.kc-an-gauge')).toHaveAttribute('title', /情绪分/)
  // 3 连续的台面：格子没有圆角，相邻两格之间没有缝（题材热点的右边就是连板梯队的左边）。
  await expect(tile('题材热点')).toHaveCSS('border-radius', '0px')
  const left = (await tile('题材热点').boundingBox())!
  const right = (await tile('连板梯队').boundingBox())!
  expect(Math.abs(left.x + left.width - right.x)).toBeLessThanOrEqual(1)

  // 一屏放得下：每一格都完整在 1600×900 的视口里，页面没有整页滚动条。
  for (const item of await tiles.all()) {
    const box = await item.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.y + box!.height).toBeLessThanOrEqual(900)
    expect(box!.x + box!.width).toBeLessThanOrEqual(1600)
    expect(box!.height).toBeGreaterThan(50)
  }
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true)
  // 滚动条很细：看板里有滚动的那些块，滚动条占的宽度不超过 4px。
  const scrollbars = await board.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>('*')]
      .filter((element) => element.scrollHeight > element.clientHeight + 1 && element.offsetWidth > element.clientWidth)
      .map((element) => element.offsetWidth - element.clientWidth),
  )
  for (const width of scrollbars) expect(width).toBeLessThanOrEqual(4)

  // 紧凑画法：看板里表格一行 22px；7 列宽的指数格里「成交额」一列露得全。
  const indices = tile('A 股指数')
  const row = (await indices.locator('tbody tr').first().boundingBox())!
  expect(Math.round(row.height)).toBe(22)
  const amount = (await indices.getByRole('columnheader', { name: '成交额' }).boundingBox())!
  const indicesBox = (await indices.boundingBox())!
  expect(amount.x + amount.width).toBeLessThanOrEqual(indicesBox.x + indicesBox.width)

  // 放大一格：它盖满整块看板；再点还原，回到原来的大小。
  await indices.hover()
  await indices.getByRole('button', { name: '放大「A 股指数」' }).click()
  await expect.poll(async () => (await indices.boundingBox())!.width).toBeGreaterThan(boardBox.width - 20)
  await indices.getByRole('button', { name: '还原「A 股指数」' }).click()
  await expect.poll(async () => Math.round((await indices.boundingBox())!.width)).toBe(Math.round(indicesBox.width))

  // 一格里的页签：炸板这一格叠着回封，点过去是另一份表。
  await tile('炸板').getByRole('tab', { name: '回封' }).click()
  await expect(tile('回封').getByRole('tab', { name: '回封' })).toHaveAttribute('aria-selected', 'true')
  await tile('回封').getByRole('tab', { name: '炸板' }).click()
  await expect(tile('炸板')).toBeVisible()

  // 编辑布局：状态条的格头这时出来（好移除、换位）。
  await pane.getByRole('button', { name: '编辑布局' }).click()
  await expect(strip.locator('.kc-board-tile-head')).toBeVisible()

  // 拖格头换位置（react-grid-layout，照参照仓库 order-flow-screener 的接法）：把「跌停」那一格拖到最左边，
  // 它到了左边、原来在左边的被挤开；格子之间仍然互不重叠，都还在一屏里。
  const boxes = async () => {
    const all = await tiles.evaluateAll((items) =>
      items.map((item) => {
        const rect = item.getBoundingClientRect()
        return { name: item.getAttribute('aria-label'), x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom }
      }),
    )
    return all
  }
  const overlapping = (list: Awaited<ReturnType<typeof boxes>>) =>
    list.flatMap((one, i) =>
      list
        .slice(i + 1)
        .filter(
          (other) =>
            one.x < other.right - 1 && other.x < one.right - 1 && one.y < other.bottom - 1 && other.y < one.bottom - 1,
        )
        .map((other) => `${one.name} × ${other.name}`),
    )
  const lossTile = tile('跌停')
  const lossBefore = (await lossTile.boundingBox())!
  const head = (await lossTile.locator('.kc-board-tile-head').boundingBox())!
  // 抓格头中间偏右的空处（左边是页签、右边是按钮，按钮上不起拖）。
  const grabX = head.x + head.width * 0.6
  await page.mouse.move(grabX, head.y + head.height / 2)
  await page.mouse.down()
  await page.mouse.move(grabX - 200, head.y + head.height / 2 + 4, { steps: 8 })
  await page.mouse.move(boardBox.x + 120, head.y + head.height / 2 + 4, { steps: 12 })
  await page.mouse.up()
  await expect.poll(async () => (await lossTile.boundingBox())!.x).toBeLessThan(lossBefore.x - 300)
  await expect.poll(async () => overlapping(await boxes())).toEqual([])

  // 拖右下角改大小：把「最新涨停」拉窄，它变窄了，别的格子还是不重叠。
  const feedTile = tile('最新涨停')
  const feedBefore = (await feedTile.boundingBox())!
  const handle = board
    .locator('.kc-board-cell')
    .filter({ has: page.locator('.kc-board-tile[aria-label="最新涨停"]') })
    .locator('.react-resizable-handle-se')
  const grip = (await handle.boundingBox())!
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x - 160, grip.y - 100, { steps: 12 })
  await page.mouse.up()
  await expect.poll(async () => (await feedTile.boundingBox())!.width).toBeLessThan(feedBefore.width - 100)
  await expect.poll(async () => overlapping(await boxes())).toEqual([])
  // 完成布局再回到编辑：位置与大小是存下来的，不是只在拖的时候变。
  // 挪位、变大小有 200ms 的过渡（松手后格子还要吸到网格上）：等网格里的格子都不在过渡中了再记基准。
  const gridSettled = () =>
    board.evaluate((root) =>
      root
        .getAnimations({ subtree: true })
        .every(
          (animation) =>
            animation.playState !== 'running' ||
            !((animation.effect as KeyframeEffect | null)?.target as Element | null)?.classList.contains(
              'react-grid-item',
            ),
        ),
    )
  const rounded = async () =>
    (await boxes()).map((box) => ({
      ...box,
      x: Math.round(box.x),
      y: Math.round(box.y),
      right: Math.round(box.right),
      bottom: Math.round(box.bottom),
    }))
  await expect.poll(gridSettled).toBe(true)
  const kept = await rounded()
  await pane.getByRole('button', { name: '编辑布局' }).click()
  await expect(board.locator('.react-resizable-handle').first()).toBeHidden()
  await expect.poll(rounded).toEqual(kept)
  // 关掉「跌停」这个页签，这一格只剩炸板回落；再移除它，剩九格。
  await pane.getByRole('button', { name: '编辑布局' }).click()
  await tile('跌停').getByRole('button', { name: '关掉页签「跌停」' }).click()
  await expect(tile('炸板回落')).toBeVisible()
  await expect(tiles).toHaveCount(10)
  await tile('炸板回落').getByRole('button', { name: '移除「炸板回落」' }).click()
  await expect(tiles).toHaveCount(9)

  // 给「A 股指数」这一格加页签：组件库里搜「换手榜」，点「换手榜」，这一格多一个页签、当前是换手榜。
  await indices.getByRole('button', { name: '给「A 股指数」这一格加页签' }).click()
  const library = board.getByRole('complementary', { name: '组件库' })
  await library.getByRole('textbox', { name: '搜索组件' }).fill('换手榜')
  await expect(library.getByRole('listitem')).toHaveCount(1)
  await library.getByRole('button', { name: /^换手榜/ }).click()
  await expect(library).toHaveCount(0)
  const stacked = board.locator('.kc-board-tile').filter({ has: page.getByRole('tab', { name: 'A 股指数' }) })
  await expect(stacked.getByRole('tab')).toHaveCount(3)
  await expect(stacked.getByRole('tab', { name: '换手榜' })).toHaveAttribute('aria-selected', 'true')
  await expect(tiles).toHaveCount(9)
  // 切回 A 股指数这个页签，还是那份有数的表。
  await stacked.getByRole('tab', { name: 'A 股指数' }).click()
  await expect(stacked.getByText('上证指数').first()).toBeVisible({ timeout: 30_000 })

  // 组件库新开一格：点「添加组件」，加一个「涨幅榜」，变十格，里面是假上游快照里的票。
  await pane.getByRole('button', { name: '添加组件' }).click()
  await library.getByRole('textbox', { name: '搜索组件' }).fill('涨幅榜')
  await library.getByRole('button', { name: /^涨幅榜/ }).click()
  await expect(tiles).toHaveCount(10)
  await library.getByRole('button', { name: '关闭组件库' }).click()
  await expect(library).toHaveCount(0)
  await expect(tile('涨幅榜').getByText('贵州茅台').first()).toBeVisible({ timeout: 30_000 })
  // 完成布局后，改过的看板还在一屏里。
  await pane.getByRole('button', { name: '编辑布局' }).click()
  // 完成布局后，加了格子的看板：一行不矮于 22px（board-fit.ts 的 MIN_ROW_PX，原先压到 16px 字叠在一起）；
  // 一屏放不下就在看板里上下滚动，不压扁、不截掉（#1801）。
  const grid = board.locator('.kc-board-grid')
  const rowHeight = await grid.evaluate((element) =>
    parseFloat(getComputedStyle(element).getPropertyValue('--board-row')),
  )
  expect(rowHeight).toBeGreaterThanOrEqual(22)
  if (await grid.evaluate((element) => element.scrollHeight > element.clientHeight + 1))
    await expect(grid).toHaveClass(/\bis-scroll\b/)

  // 跟着面板大小排（#1801，board-fit.ts）：面板窄了合并成 20 列、再窄堆成一列，矮了行高不压扁、上下滚动。
  // 断言用户看到的：格子不重叠；表里与状态条上的数不被格子截掉，也不写成「3,65…」；排不下的滚得到。
  const layoutProblems = () =>
    page.evaluate(() => {
      const problems: string[] = []
      const cells = [...document.querySelectorAll('.kc-board-cell')].map((cell) => cell.getBoundingClientRect())
      for (const [i, a] of cells.entries())
        for (const b of cells.slice(i + 1))
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)
            problems.push('格子重叠')
      for (const item of document.querySelectorAll('.kc-board-tile')) {
        const box = item.getBoundingClientRect()
        for (const cell of item.querySelectorAll('td')) {
          if (!/[0-9]/.test(cell.textContent ?? '') || getComputedStyle(cell).display === 'none') continue
          const rect = cell.getBoundingClientRect()
          if (rect.width > 0 && rect.right > box.right + 1) problems.push(`被格子截掉：${cell.textContent}`)
          if (cell.scrollWidth > cell.clientWidth + 1) problems.push(`写不下：${cell.textContent}`)
        }
      }
      for (const slot of document.querySelectorAll('.kc-board-tile.is-strip .kc-an-slot'))
        if (slot.scrollWidth > slot.clientWidth + 1) problems.push(`状态条写不下：${slot.textContent}`)
      return problems
    })
  for (const [width, height, mode] of [
    [1024, 768, 'half'],
    [560, 900, 'stack'],
    [1600, 520, 'full'],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(grid).toHaveClass(new RegExp(`\\bis-${mode}\\b`))
    await expect(grid).toHaveClass(/\bis-scroll\b/)
    await expect(tile('A 股指数').getByText('上证指数').first()).toBeVisible()
    // 工具条窄了先收单号、机构与组名（spec.tsx 的 fold），反白的单名一直在。
    await expect(toolbar.locator('.kc-board-title')).toBeVisible()
    expect(await layoutProblems(), `${width}×${height}`).toEqual([])
    expect(await grid.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  }

  // 右边的交易日就是输入框：改一天，联动组的交易日跟着换、旁边出 ×；点 × 回到最近交易日（BoardFields）。
  await page.setViewportSize({ width: 1600, height: 900 })
  const shownDate = (await fields.getByRole('spinbutton', { name: /^日/ }).getAttribute('aria-valuenow'))!
  await fields.getByRole('spinbutton', { name: /^日/ }).click()
  await page.keyboard.press(Number(shownDate) > 1 ? 'ArrowDown' : 'ArrowUp')
  const reset = toolbar.getByRole('button', { name: '交易日回到最近一个' })
  await expect(reset).toBeVisible()
  await expect(fields.getByRole('spinbutton', { name: /^日/ })).not.toHaveAttribute('aria-valuenow', shownDate)
  await reset.click()
  await expect(reset).toHaveCount(0)
  await expect(fields.getByRole('spinbutton', { name: /^日/ })).toHaveAttribute('aria-valuenow', shownDate)
  expect(errors).toEqual([])
})
