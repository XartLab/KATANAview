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

// 「A 股盘面」模板（#782）：整个应用连一个真的服务进程，A 股连接器指向本机的假上游（dev/fake-ashare.ts）。
// 走的是用户的路：「新建 › 从模板新建 › A 股盘面」，得到一块看板，再从格子里连上 A 股公开数据（一个面板里的组件网格，十格），
// 十格都在一屏里；假上游给得出数的三格有数；放大、编辑布局（移除、加页签）、组件库（搜索、添加）都真的改了看板。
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

// 七格：顶上的状态条、主区两格、右边的异动流、下面三格（各叠着两三个页签，名字是当前那个页签的工具）。
const TILES = ['市场状态', '板块热度', '连板梯队', '盘中异动', '市场广度', '涨幅榜', '成交额榜']

test('ashare-first-screen: 从模板新建「A 股盘面」，一块看板分三层都在一屏里，有数，放大、编辑布局、组件库都能用', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openWithService(page, await startService())

  // 新建 › 从模板新建 › A 股盘面。
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: 'A 股盘面' }).click()

  // 标签名是模板的名字（不是「工作区 N」）。
  const tabs = page.getByRole('navigation', { name: '工作区' })
  await expect(tabs.getByRole('link', { name: /A 股盘面/ })).toHaveAttribute('aria-current', 'page')

  // 整个工作区只有一个面板，它是一块看板：七格，每格的名字是当前那个工具的名字。
  await expect(page.locator('.kc-pane')).toHaveCount(1)
  const board = page.locator('.kc-board')
  const tiles = board.locator('.kc-board-tile')
  const tile = (name: string) => board.locator(`.kc-board-tile[aria-label="${name}"]`)
  await expect(tiles).toHaveCount(7)
  for (const name of TILES) await expect(tile(name)).toBeVisible()
  // 看板的工具条上是「添加组件」「编辑布局」，没有单个工具才有的「工具」下拉。
  const pane = page.locator('.kc-pane')
  await expect(pane.getByRole('button', { name: '编辑布局' })).toBeVisible()
  await expect(pane.getByRole('button', { name: '添加组件' })).toBeVisible()

  // 还没连 A 股数据：各格停在「没有连接提供数据集」，网格照样排好了（看板的样式不跟着按需加载的分析组件走；
  // 2026-11-11 在没连服务的应用里看到过格子散成一列）。异动那一格在右边一条、从状态条下面到底。
  await expect(tile('板块热度').getByText(/没有连接提供/)).toBeVisible()
  const feed = (await tile('盘中异动').boundingBox())!
  expect(feed.x).toBeGreaterThan(1000)
  expect(feed.width).toBeLessThan(420)
  expect(feed.height).toBeGreaterThan(600)
  // 从格子里的「连接…」连上 A 股公开数据。
  await tile('板块热度').getByRole('button', { name: '连接…' }).click()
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

  // 没有一格停在「没有连接提供数据集」：各格的数据集服务都认。
  await expect(page.getByText('没有连接提供数据集')).toHaveCount(0, { timeout: 60_000 })
  // 假上游给得出数的，画出来了：状态条上有上证指数的点位，板块热度有居中条的行，涨幅榜有行。
  const strip = tile('市场状态')
  await expect(strip.getByText('上证指数')).toBeVisible({ timeout: 30_000 })
  await expect(strip.locator('.kc-an-headline-value').first()).toHaveText(/^\d,\d{3}\.\d{2}$/, { timeout: 30_000 })
  await expect(tile('板块热度').locator('.kc-an-barlist-name').first()).toContainText('Fake board', { timeout: 30_000 })
  await expect(tile('涨幅榜').getByText('贵州茅台').first()).toBeVisible({ timeout: 30_000 })
  // 没验证的（涨跌家数、涨停炸板、情绪、连板梯队、盘中异动）：假上游只给固定某一天的涨停池与涨跌分布、不给异动接口，
  // 在整个应用里（服务按真实的今天取）出不了数，这里只断言它们在、没有报「没有数据集」。它们的画法在面板测试台里
  // 用固定的日子测过（e2e/analysis-views.spec.ts）；连真的东方财富时出不出数，要用户在自己电脑上看（未验证）。
  if (process.env.ASHARE_SCREEN_SHOT) await page.screenshot({ path: process.env.ASHARE_SCREEN_SHOT })

  // 三层的层级，看得见的：
  // 1 状态条在最上面占满一行，不带格头，数是这块看板里最大的字（16px），名字是 11px 的小字。
  const stripBox = (await strip.boundingBox())!
  const boardBox = (await board.boundingBox())!
  expect(Math.round(stripBox.y)).toBe(Math.round(boardBox.y))
  expect(stripBox.width).toBeGreaterThan(boardBox.width - 2)
  await expect(strip.locator('.kc-board-tile-head')).toBeHidden()
  await expect(strip.locator('.kc-an-headline').first()).toHaveCSS('font-size', '16px')
  await expect(strip.locator('.kc-an-text').first()).toHaveCSS('font-size', '11px')
  // 状态条上取不到的数是一条短横，不是 0：涨平跌家数假上游在今天给不出。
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
  // 2 主区（板块热度、连板梯队）的格头是 12px、600 的字重；普通格是 11px 的灰字。
  await expect(tile('板块热度').locator('.kc-board-tile-title')).toHaveCSS('font-weight', '600')
  await expect(tile('板块热度').locator('.kc-board-tile-head')).toHaveCSS('font-size', '12px')
  await expect(tile('盘中异动').locator('.kc-board-tile-head')).toHaveCSS('font-size', '11px')
  await expect(tile('盘中异动').locator('.kc-board-tile-title')).toHaveCSS('font-weight', '500')
  // 3 连续的台面：格子没有圆角，相邻两格之间没有缝（板块热度的右边就是连板梯队的左边）。
  await expect(tile('板块热度')).toHaveCSS('border-radius', '0px')
  const left = (await tile('板块热度').boundingBox())!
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

  // 紧凑画法：看板里表格一行 22px；10 列宽的榜单格里「成交额」一列露得全，「换手」「量比」收掉，放大后回来。
  const gainers = tile('涨幅榜')
  const row = (await gainers.locator('tbody tr').first().boundingBox())!
  expect(Math.round(row.height)).toBe(22)
  const amount = (await gainers.getByRole('columnheader', { name: '成交额' }).boundingBox())!
  const gainersBox = (await gainers.boundingBox())!
  expect(amount.x + amount.width).toBeLessThanOrEqual(gainersBox.x + gainersBox.width)
  await expect(gainers.getByRole('columnheader', { name: '换手' })).toBeHidden()

  // 放大一格：它盖满整块看板；再点还原，回到原来的大小。
  await gainers.hover()
  await gainers.getByRole('button', { name: '放大「涨幅榜」' }).click()
  await expect.poll(async () => (await gainers.boundingBox())!.width).toBeGreaterThan(boardBox.width - 20)
  await expect(gainers.getByRole('columnheader', { name: '换手' })).toBeVisible()
  await gainers.getByRole('button', { name: '还原「涨幅榜」' }).click()
  await expect.poll(async () => Math.round((await gainers.boundingBox())!.width)).toBe(Math.round(gainersBox.width))

  // 一格里的页签：涨幅榜这一格叠着跌幅榜，点过去是另一份榜。
  await gainers.getByRole('tab', { name: '跌幅榜' }).click()
  await expect(tile('跌幅榜').getByRole('tab', { name: '跌幅榜' })).toHaveAttribute('aria-selected', 'true')
  await tile('跌幅榜').getByRole('tab', { name: '涨幅榜' }).click()
  await expect(gainers).toBeVisible()

  // 编辑布局：状态条的格头这时出来（好移除、换位）。关掉「成交额榜」这个页签，这一格只剩换手榜；再移除它，剩六格。
  await pane.getByRole('button', { name: '编辑布局' }).click()
  await expect(strip.locator('.kc-board-tile-head')).toBeVisible()

  // 拖格头换位置（react-grid-layout，照参照仓库 order-flow-screener 的接法）：把「成交额榜」那一格拖到最左边，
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
  const amountTile = tile('成交额榜')
  const amountBefore = (await amountTile.boundingBox())!
  const head = (await amountTile.locator('.kc-board-tile-head').boundingBox())!
  // 抓格头中间的空处（左边是页签、右边是按钮，按钮上不起拖）。
  await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2)
  await page.mouse.down()
  await page.mouse.move(head.x + head.width / 2 - 200, head.y + head.height / 2 + 4, { steps: 8 })
  await page.mouse.move(boardBox.x + 120, head.y + head.height / 2 + 4, { steps: 12 })
  await page.mouse.up()
  await expect.poll(async () => (await amountTile.boundingBox())!.x).toBeLessThan(amountBefore.x - 300)
  await expect.poll(async () => overlapping(await boxes())).toEqual([])

  // 拖右下角改大小：把「盘中异动」拉窄，它变窄了，别的格子还是不重叠。
  const feedTile = tile('盘中异动')
  const feedBefore = (await feedTile.boundingBox())!
  const handle = board
    .locator('.kc-board-cell')
    .filter({ has: page.locator('.kc-board-tile[aria-label="盘中异动"]') })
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
  await pane.getByRole('button', { name: '编辑布局' }).click()
  await tile('成交额榜').getByRole('button', { name: '关掉页签「成交额榜」' }).click()
  await expect(tile('换手榜')).toBeVisible()
  await expect(tiles).toHaveCount(7)
  await tile('换手榜').getByRole('button', { name: '移除「换手榜」' }).click()
  await expect(tiles).toHaveCount(6)

  // 给「涨幅榜」这一格加页签：组件库里搜「换手」，点「换手榜」，这一格多一个页签、当前是换手榜。
  await gainers.getByRole('button', { name: '给「涨幅榜」这一格加页签' }).click()
  const library = board.getByRole('complementary', { name: '组件库' })
  await library.getByRole('textbox', { name: '搜索组件' }).fill('换手')
  await expect(library.getByRole('listitem')).toHaveCount(1)
  await library.getByRole('button', { name: /^换手榜/ }).click()
  await expect(library).toHaveCount(0)
  const stacked = board.locator('.kc-board-tile').filter({ has: page.getByRole('tab', { name: '涨幅榜' }) })
  await expect(stacked.getByRole('tab')).toHaveCount(3)
  await expect(stacked.getByRole('tab', { name: '换手榜' })).toHaveAttribute('aria-selected', 'true')
  await expect(tiles).toHaveCount(6)
  // 切回涨幅榜这个页签，还是那份有数的榜。
  await stacked.getByRole('tab', { name: '涨幅榜' }).click()
  await expect(stacked.getByText('贵州茅台').first()).toBeVisible({ timeout: 30_000 })

  // 组件库新开一格：点「添加组件」，加一个「A 股指数」，变七格。
  await pane.getByRole('button', { name: '添加组件' }).click()
  await library.getByRole('textbox', { name: '搜索组件' }).fill('A 股指数')
  await library.getByRole('button', { name: /^A 股指数/ }).click()
  await expect(tiles).toHaveCount(7)
  await library.getByRole('button', { name: '关闭组件库' }).click()
  await expect(library).toHaveCount(0)
  // 完成布局后，改过的看板还在一屏里。
  await pane.getByRole('button', { name: '编辑布局' }).click()
  for (const item of await tiles.all()) {
    const box = (await item.boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual(900)
  }
  expect(errors).toEqual([])
})
