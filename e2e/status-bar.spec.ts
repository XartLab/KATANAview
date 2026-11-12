// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { expect, openAndConnect, test } from './journeys/app'
import { openApp } from './enter-app'
import { tokenColor } from './token-color'

// 底部状态栏（#749，对齐表 ATAS X 第 11 节第 40、41 行）：外壳最底下一条 24px 的栏，本机服务一颗灯、每个开着的连接一颗灯加名字，
// 点灯打开连接窗；右边是按显示时区走的时钟与版本号。走完整界面，断言用户看到的。

const version = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string })
  .version

test('status-bar-shell: 状态栏贴着窗口底边、高 24px，写着本机服务的状态、时钟与版本号；没连模拟行情时没有它那一项', async ({
  page,
  lane,
}) => {
  void lane
  await openApp(page)
  const bar = page.getByRole('contentinfo', { name: '状态栏' })
  await expect(bar).toBeVisible()
  const box = await bar.boundingBox()
  const viewport = page.viewportSize()!
  expect(box?.height).toBe(24)
  expect(box?.x).toBe(0)
  expect(box?.width).toBe(viewport.width)
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBe(viewport.height)
  const pill = page.locator('.kc-service-status')
  const service = bar.locator('.kc-statusbar-item').first()
  await expect(service).toBeVisible()
  // 还没连模拟行情：没有它那一项。
  await expect(bar.locator('.kc-statusbar-item').filter({ hasText: 'sim' })).toHaveCount(0)
  // 本机服务那一项只说本机服务（顶栏药丸说的是所有连接里最差的那个，两处各说各的，判断是同一份）。
  await expect(service).toHaveText('已连接本机服务')
  await expect(service).toHaveAttribute('data-tone', 'ok')
  // 测试环境里默认开着的币安公开行情连不上：状态栏照实亮红灯、字也是红的（tokens.css 的 --signal-red，按当前主题取），顶栏药丸也说有一个出错。
  const broken = bar.locator('.kc-statusbar-item').filter({ hasText: '币安' })
  await expect(broken).toHaveAttribute('data-tone', 'danger')
  await expect(broken).toHaveCSS('color', await tokenColor(page, '--signal-red'))
  await expect(pill).toContainText('出错')
  // 时钟：时:分:秒 加时区偏移；数字等宽，秒跳的时候不挤旁边的东西。
  const clock = bar.getByLabel('当前时间')
  await expect(clock).toHaveText(/^\d{2}:\d{2}:\d{2} UTC([+-]\d{1,2}(:\d{2})?)?$/)
  await expect(clock).toHaveCSS('font-variant-numeric', 'tabular-nums')
  await expect(bar.getByLabel('版本')).toHaveText(`v${version}`)
})

test('status-bar-connection: 连上模拟行情，状态栏多一颗绿灯写着它的名字；点它打开连接窗', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const bar = page.getByRole('contentinfo', { name: '状态栏' })
  const item = bar.locator('.kc-statusbar-item').filter({ hasText: 'sim' })
  await expect(item).toHaveCount(1)
  await expect(item).toHaveAttribute('data-tone', 'ok')
  // 灯是绿的（tokens.css 的 --signal-green，按当前主题取），有大小。
  const led = item.locator('.k-led')
  await expect(led).toHaveCSS('background-color', await tokenColor(page, '--signal-green'))
  const ledBox = await led.boundingBox()
  expect(ledBox?.width).toBeGreaterThan(0)
  const name = (await item.locator('.kc-statusbar-name').innerText()).trim()

  await item.click()
  const dialog = page.getByRole('dialog').filter({ hasText: name })
  await expect(dialog).toBeVisible()
})
