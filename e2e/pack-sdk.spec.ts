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
  manifest.katana.contributes.widgets = snippet.widgets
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

test('不在联动组里：点了不换品种，部件写明原因', async ({ page }) => {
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
  await expect(frame.getByText(/not in a link group/).first()).toBeVisible()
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
  const candles = frame.getByRole('img', { name: 'Mini candlestick chart' })
  // 字体是随脚本带进沙箱的（CSP 只放行 data:），跟宿主同一套：Inter Variable 真的载进了 iframe。
  await expect
    .poll(() => frame.locator('body').evaluate(() => document.fonts.check('13px "Inter Variable"')))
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
