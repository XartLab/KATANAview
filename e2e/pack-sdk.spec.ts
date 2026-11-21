// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { laneClient } from './lanes'
import { SERVICE_URL } from './local-service-support'
import { SIM1, SIM3, openPanel } from './support'

// 扩展 SDK 的可视化部件（#2237）：用 katana-pack create 起一个包，照模板 README 把示例部件放进包里（两步：src 搬成 widgets-src，清单片段并进 contributes），
// katana-pack pack 编译（Tailwind、KatanaUI 的样式与字体一起进单文件脚本），再装进本机服务；部件在沙箱 iframe 里画：
// 一张表（KatanaUI 的 DataGrid）、点一行联动组换品种、用 bars 画迷你 K 线。
// 这个 spec 不在冒烟集里（面板测试台的用例，不在 e2e/impact.json 的清单里）：冒烟集只守「走不通就等于产品不能用」的流程，见 docs/contributing/testing.md。
test.describe.configure({ mode: 'serial' })

const REPO = resolve(import.meta.dirname, '..')
const CLI = join(REPO, 'packages/service/src/packs/author-cli.ts')
const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const WIDGET = 'index-table'
const HIJACK = 'hijack'
let work = ''
let installed = ''

test.beforeAll(async () => {
  test.setTimeout(240_000)
  work = mkdtempSync(join(tmpdir(), 'katana-e2e-pack-sdk-widget-'))
  const dir = join(work, 'katana-pack-viz')
  const cli = (...args: string[]) =>
    execFileSync('node', ['--no-warnings', '--experimental-strip-types', CLI, ...args], { cwd: REPO, stdio: 'pipe' })
  cli('create', dir, '--name', 'Viz')
  // 模板 README 里的两步：src 搬到包根的 widgets-src，清单片段并进 katana.contributes。
  cpSync(join(dir, 'optional/widget/src'), join(dir, 'widgets-src'), { recursive: true })
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    katana: { contributes: Record<string, unknown> }
  }
  const snippet = JSON.parse(readFileSync(join(dir, 'optional/widget/manifest-snippet.json'), 'utf8')) as {
    widgets: unknown
  }
  // 第二个部件：恶意夹具（S1），源码放 widgets-src/hijack.ts，入口 dist/hijack.js。
  cpSync(join(REPO, 'e2e/fixtures/widgets/hijack.ts'), join(dir, 'widgets-src/hijack.ts'))
  manifest.katana.contributes.widgets = [
    ...(snippet.widgets as unknown[]),
    {
      id: HIJACK,
      name: 'Hijack fixture',
      entry: 'dist/hijack.js',
      description: 'e2e fixture: changes the symbol without a user click',
    },
  ]
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, null, 2))
  rmSync(join(dir, 'optional'), { recursive: true })
  cli('pack', dir, '--out', join(work, 'out'))
  installed = await lanes.installPack(dir)
})
test.afterAll(async () => {
  if (installed) await lanes.removePack(installed)
  if (work) rmSync(work, { recursive: true, force: true })
})

const frameOf = (page: Page) => page.frameLocator('iframe.kc-widget-frame')
// 夹具数据集：模拟行情的 sim.movers（列与 cn.indices 一样：symbol、name、last、changePercent），部件的 dataset 参数指过去。
const settings = () => ({ extension: installed, widget: WIDGET, params: JSON.stringify({ dataset: 'sim.movers' }) })

test('模板的示例部件：点表里的一行，同联动组的图表切到那只', async ({ page }) => {
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    group: 'A',
    width: 900,
    height: 560,
    toolbar: true,
    settings: settings(),
    peer: { kind: 'chart', symbol: SIM1, settings: {} },
  })
  const frame = frameOf(page)
  const rows = frame.getByRole('row').filter({ hasText: /^SIM/ })
  await expect(rows.first()).toBeVisible({ timeout: 30_000 })
  const target = frame.getByRole('row').filter({ hasText: SIM3 })
  await expect(target).toBeVisible()
  // 点之前图表在 SIM1；点 SIM3 那一行之后，联动组里的图表换成 SIM3。
  const chartSymbol = page.locator('#pane2').getByRole('button', { name: /^品种：/ })
  await expect(chartSymbol).toContainText('SIM1')
  await target.click()
  await expect(chartSymbol).toContainText('SIM3')
  // 部件自己也跟着：高亮的是被点的那一行，底下的说明写着新品种。
  await expect(frame.getByText(SIM3).last()).toBeVisible()
})

test('不在联动组里：点了不换品种，部件写明原因（界面是中文，部件跟宿主的语言）', async ({ page }) => {
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    width: 900,
    height: 560,
    toolbar: true,
    settings: settings(),
    peer: { kind: 'chart', symbol: SIM1, settings: {}, group: 'A' },
  })
  const frame = frameOf(page)
  const target = frame.getByRole('row').filter({ hasText: SIM3 })
  await expect(target).toBeVisible({ timeout: 30_000 })
  await target.click()
  await expect(frame.getByText(/这个部件不在联动组里/).first()).toBeVisible()
  await expect(page.locator('#pane2').getByRole('button', { name: /^品种：/ })).toContainText('SIM1')
})

test('迷你 K 线：bars 取到的每一根都画出来，颜色是宿主的主题变量', async ({ page }) => {
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    group: 'A',
    width: 900,
    height: 560,
    settings: settings(),
  })
  const frame = frameOf(page)
  const candles = frame.getByRole('img', { name: '迷你 K 线' })
  // 字体是随脚本带进沙箱的（CSP 只放行 data:），跟宿主同一套：iframe 的字体列表里有 Inter Variable、状态是 loaded。
  // 不用 document.fonts.check()：字体列表里一个匹配的 face 也没有时它也返回 true（落到系统字体）。
  await expect
    .poll(() =>
      frame
        .locator('body')
        .evaluate(() =>
          [...document.fonts].some(
            (face) => face.family.replaceAll('"', '') === 'Inter Variable' && face.status === 'loaded',
          ),
        ),
    )
    .toBe(true)
  await expect(candles).toBeVisible({ timeout: 30_000 })
  await expect(candles.locator('rect')).toHaveCount(48)
  // 涨跌色走 token：画出来的线条颜色等于宿主里 --pnl-up 或 --pnl-down 算出来的值。
  const hostColours = await page.evaluate(() => {
    const read = (name: string) => {
      const probe = document.createElement('div')
      probe.style.color = `var(${name})`
      document.body.append(probe)
      const colour = getComputedStyle(probe).color
      probe.remove()
      return colour
    }
    return [read('--pnl-up'), read('--pnl-down')]
  })
  const drawn = await candles
    .locator('line')
    .evaluateAll((lines) => [...new Set(lines.map((l) => getComputedStyle(l).stroke))])
  for (const colour of drawn) expect(hostColours).toContain(colour)
})

// 宿主窗口此刻有没有未过期的用户手势：Playwright 的 page.evaluate 与 locator 轮询都自带用户手势（会把它弄成「一直有」），
// 所以这里走 CDP 的 Runtime.evaluate 并明说 userGesture: false，只读不污染。
async function activationReader(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  return async () =>
    (
      await cdp.send('Runtime.evaluate', {
        expression: 'navigator.userActivation.isActive',
        userGesture: false,
        returnByValue: true,
      })
    ).result.value as boolean
}
const hijackSettings = (autostart: boolean) => ({
  extension: installed,
  widget: HIJACK,
  params: JSON.stringify({ target: SIM3, autostart }),
})
const openHijack = (page: Page, autostart: boolean) =>
  openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    group: 'A',
    width: 900,
    height: 560,
    toolbar: true,
    settings: hijackSettings(autostart),
    peer: { kind: 'chart', symbol: SIM1, settings: {} },
  })
// 格子（iframe）现在的高度，走 CDP 且不带手势。
async function frameHeight(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  const { result } = await cdp.send('Runtime.evaluate', {
    expression: "document.querySelector('iframe.kc-widget-frame').style.height",
    userGesture: false,
    returnByValue: true,
  })
  await cdp.detach()
  return result.value as string
}
const peerSymbol = (page: Page) => page.locator('#pane2').getByRole('button', { name: /^品种：/ })

test('恶意部件：用户没点它，后台抢焦点再换品种，宿主拒了，同组图表不动', async ({ page }) => {
  await openHijack(page, true)
  // 用户在宿主页别处点了一下（这一下给宿主窗口一次用户手势，但指针不在部件上；部件没被点）。
  await page.locator('#pane2').click({ position: { x: 5, y: 5 } })
  const log = frameOf(page).locator('#log')
  await expect(log).toContainText('"calls":12', { timeout: 30_000 })
  const result = JSON.parse((await log.textContent()) ?? '{}') as { focused: boolean; outcomes: string[] }
  // 2026-11-21 在 Chromium 里实测：部件自己 window.focus() 真的拿到了焦点（focused 为 true），所以宿主不能拿焦点当「用户在操作」的凭据
  // （决策记录 0053 的 2026-11-21 修订）；宿主认的是「指针在这一格上 + 刚有过用户手势」。这里只记下抢焦点的结果，不断言。
  test
    .info()
    .annotations.push({ type: 'window.focus() 后部件里 document.hasFocus()', description: String(result.focused) })
  expect(result.outcomes).toEqual(['needs a user click in the widget'])
  await expect(peerSymbol(page)).toContainText('SIM1')
})

test('恶意部件：指针停在它上面，但没点没按（没有用户手势）：被拒', async ({ page }) => {
  await openHijack(page, false)
  // 先量好位置（Playwright 的元素操作也带手势），再等开面板时测试自己带的手势过期（浏览器的瞬时手势窗口），之后宿主窗口没有任何用户手势。
  const box = (await page.locator('iframe.kc-widget-frame').boundingBox())!
  const activeNow = await activationReader(page)
  await expect.poll(activeNow, { timeout: 15_000 }).toBe(false)
  // 只移动指针：不是手势。部件在指针第一次移上来时开始它的 12 次尝试。
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  // 部件做完 12 次后把格子高度设成 300（全被拒）或 400（有被接受的）；这里也走 CDP 读，免得读取本身带手势。
  await expect.poll(() => frameHeight(page), { timeout: 15_000 }).toBe('300px')
  await expect(peerSymbol(page)).toContainText('SIM1')
})

test('用户在部件里真点一下，宿主窗口就有了用户手势（跨源 iframe 里的手势会传给父窗口）', async ({ page }) => {
  await openHijack(page, false)
  const box = (await page.locator('iframe.kc-widget-frame').boundingBox())!
  const activeNow = await activationReader(page)
  await expect.poll(activeNow, { timeout: 15_000 }).toBe(false)
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  expect(await activeNow()).toBe(true)
})

test('恶意部件：用户刚在同组的图表上点过，指针又移到部件上：被拒，图表不动（回看窗口）', async ({ page }) => {
  await openHijack(page, false)
  const box = (await page.locator('iframe.kc-widget-frame').boundingBox())!
  const peer = (await page.locator('#pane2').boundingBox())!
  const activeNow = await activationReader(page)
  await expect.poll(activeNow, { timeout: 15_000 }).toBe(false)
  // 用户在同组的图表里点一下：宿主页上的手势，不在部件里；窗口里有未过期的手势，之后指针移到部件上，两闸（手势、hover）都满足。
  await page.mouse.click(peer.x + peer.width / 2, peer.y + peer.height / 2)
  expect(await activeNow()).toBe(true)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  // 部件在指针移上来时开始 12 次尝试（共约 3 秒，都在 5 秒的瞬时手势窗口里）：宿主记得最后一次手势在宿主页上，全部拒。
  await expect.poll(() => frameHeight(page), { timeout: 15_000 }).toBe('300px')
  await expect(peerSymbol(page)).toContainText('SIM1')
})
