// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'
import { FIXED_TIME } from './support'

// 开屏页（#1350，规格 #1328）：打开根路径先见锦鲤池和一块状态面板，回车进最近的工作区。走整个应用，本机服务是测试车道。
// 断言用户看到的：画布上真的有像素、灯真的有颜色、读数不是空的、停掉服务后文案变、回车后开屏页和画布都卸载。没有截图。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1440, height: 900 } })

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const made = new WeakMap<Page, Lane>()

test.afterEach(async ({ page }) => {
  const lane = made.get(page)
  if (lane) await lanes.remove(lane).catch(() => {})
})

/** 经桌面外壳的桥把一条车道交给页面（跟 a11y-regression 同一个做法）；不带 lane 就是没有本机服务。 */
async function openGate(page: Page, { service }: { service: boolean }) {
  if (service) {
    const lane = await lanes.create(FIXED_TIME)
    made.set(page, lane)
    await page.addInitScript((endpoint) => {
      Object.assign(window, {
        katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
      })
    }, lane.endpoint)
  } else {
    await page.addInitScript(() => {
      Object.assign(window, {
        katanaDesktop: { service: () => Promise.resolve(null), onServiceChanged: () => () => {} },
      })
    })
  }
  await page.goto('/')
  await expect(page.locator('.kc-gate')).toBeVisible()
}

const status = (page: Page) => page.locator('.kc-gate-status')
const ledColor = (page: Page) =>
  status(page)
    .locator('.k-led')
    .evaluate((el) => getComputedStyle(el).backgroundColor)

/** 一个 token 在当前主题下的颜色，写成 getComputedStyle 的 rgb 形式。 */
const tokenColor = (page: Page, name: string) =>
  page.evaluate((variable) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${variable})`
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, name)

/** 开屏画布上画了字符的像素个数（透明底，所以有 alpha 的就是鱼、涟漪、尾流）。 */
const paintedPixels = (page: Page) =>
  page.locator('canvas.k-koi-pond').evaluate((canvas: HTMLCanvasElement) => {
    // 取一份快照再数：willReadFrequently 的上下文拿不到已有的 2d 上下文，所以复制到一块临时画布上。
    const copy = document.createElement('canvas')
    copy.width = canvas.width
    copy.height = canvas.height
    const context = copy.getContext('2d', { willReadFrequently: true })!
    context.drawImage(canvas, 0, 0)
    const { data } = context.getImageData(0, 0, copy.width, copy.height)
    let painted = 0
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) painted++
    return painted
  })

test('打开根路径先见开屏页：KATANA 字标、锦鲤池画上了像素、画布对读屏隐藏', async ({ page }) => {
  await openGate(page, { service: true })
  await expect(page.getByRole('heading', { name: 'KATANA' })).toBeVisible()
  const canvas = page.locator('canvas.k-koi-pond')
  await expect(canvas).toHaveAttribute('aria-hidden', 'true')
  const box = (await canvas.boundingBox())!
  expect(box.width).toBeGreaterThan(1000)
  expect(box.height).toBeGreaterThan(700)
  await expect.poll(() => paintedPixels(page), { timeout: 10_000 }).toBeGreaterThan(3000)
})

test('文字动效：字标先跳一阵乱码再落定成 KATANA，状态一句逐字浮现，播完是原文', async ({ page }) => {
  // 在页面脚本跑之前装好观察器，记下字标出现过的每一种文字、状态一句被拆成过几个字。
  await page.addInitScript(() => {
    const seen = { mark: new Set<string>(), maxChars: 0 }
    Object.assign(window, { textFx: seen })
    new MutationObserver(() => {
      const mark = document.querySelector('.kc-gate-mark')
      if (mark?.textContent) seen.mark.add(mark.textContent)
      const title = document.getElementById('kc-gate-title')
      if (title) seen.maxChars = Math.max(seen.maxChars, title.querySelectorAll('div, span').length)
    }).observe(document, { subtree: true, childList: true, characterData: true })
  })
  await openGate(page, { service: true })
  const mark = page.locator('.kc-gate-mark [data-effect]')
  await expect(mark).toHaveAttribute('data-effect', 'done')
  await expect(mark).toHaveText('KATANA')
  const title = page.locator('#kc-gate-title')
  await expect(title).toHaveText('已连接本机服务', { timeout: 15_000 })
  await expect(title.locator('[data-effect]')).toHaveAttribute('data-effect', 'done')
  const seen = await page.evaluate(() => {
    const fx = (window as unknown as { textFx: { mark: Set<string>; maxChars: number } }).textFx
    return { marks: [...fx.mark], maxChars: fx.maxChars }
  })
  // 乱码真的跳过：出现过不是 KATANA 的六个字；逐字真的拆过：状态一句至少拆成过 4 个字。
  expect(seen.marks.some((text) => text !== 'KATANA' && text.length > 0)).toBe(true)
  expect(seen.maxChars).toBeGreaterThanOrEqual(4)
})

test('连上后：灯是连接色、读数两格都有内容；面板标着让鱼绕开', async ({ page }) => {
  await openGate(page, { service: true })
  await expect(status(page)).toContainText('已连接本机服务', { timeout: 15_000 })
  expect(await ledColor(page)).toBe(await tokenColor(page, '--signal-green'))
  const lcds = page.locator('.kc-gate-readout .k-lcd')
  await expect(lcds).toHaveCount(2)
  await expect(lcds.nth(0).locator('.v')).toHaveText(/^127\.0\.0\.1:\d+$/)
  await expect(lcds.nth(1).locator('.v')).toHaveText(/^\d+ ms$/)
  await expect(lcds.locator('.v')).not.toHaveText(['—', '—'])
  await expect(page.locator('#kc-gate-panel[data-koi-avoid]')).toBeVisible()
})

test('没有本机服务：空态，读数两格是「—」，不画假数据，灯不是连接色', async ({ page }) => {
  await openGate(page, { service: false })
  await expect(status(page)).toContainText('没有本机服务', { timeout: 15_000 })
  await expect(page.locator('.kc-gate-readout .k-lcd.is-empty')).toHaveCount(2)
  expect(await ledColor(page)).not.toBe(await tokenColor(page, '--signal-green'))
})

test('停掉本机服务：文案变「本机服务断了」，灯变红，出现重试', async ({ page }) => {
  await openGate(page, { service: true })
  await expect(status(page)).toContainText('已连接本机服务', { timeout: 15_000 })
  await lanes.remove(made.get(page)!)
  await expect(status(page)).toContainText('本机服务断了', { timeout: 15_000 })
  expect(await ledColor(page)).toBe(await tokenColor(page, '--signal-red'))
  await expect(page.getByRole('button', { name: '重试' })).toBeVisible()
  await expect(page.locator('.kc-gate-command')).toHaveText('katana-console')
  await expect(page.getByText('在终端里运行：')).toBeVisible()
  await expect(page.locator('.kc-gate-readout .k-lcd.is-empty')).toHaveCount(2)
})

test('读数两格在连上和断开时宽度不变，空态的「—」居中，面板不跳', async ({ page }) => {
  await openGate(page, { service: true })
  await expect(status(page)).toContainText('已连接本机服务', { timeout: 15_000 })
  // 读数格的最小宽度按 ch 写，跟着 LCD 字体走：字体还没到时量出来窄几像素（实测 187 → 194px）。等字体都到了再量，比的才是状态切换本身。
  const measure = () =>
    page.evaluate(async () => {
      await document.fonts.ready
      const cells = [...document.querySelectorAll('.kc-gate-readout .k-lcd')].map(
        (el) => el.getBoundingClientRect().width,
      )
      return { cells, panel: document.querySelector('#kc-gate-panel')!.getBoundingClientRect().width }
    })
  const connected = await measure()
  await lanes.remove(made.get(page)!)
  await expect(status(page)).toContainText('本机服务断了', { timeout: 15_000 })
  await expect(page.locator('.kc-gate-readout .k-lcd.is-empty')).toHaveCount(2)
  const broken = await measure()
  expect(broken.cells).toEqual(connected.cells)
  expect(broken.panel).toBe(connected.panel)
  const dash = page.locator('.kc-gate-readout .k-lcd.is-empty').first().locator('.v')
  const centred = await dash.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const text = range.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    return { left: text.left - box.left, right: box.right - text.right, align: getComputedStyle(el).textAlign }
  })
  expect(centred.align).toBe('center')
  expect(Math.abs(centred.left - centred.right)).toBeLessThan(2)
})

test('回车进工作区：路由变成 /w/…，开屏页与锦鲤池画布卸载；深链接刷新直达、不经开屏页', async ({ page }) => {
  await openGate(page, { service: true })
  await expect(status(page)).toContainText('已连接本机服务', { timeout: 15_000 })
  await expect(page.locator('canvas.k-koi-pond')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/w\/[^/]+$/)
  await expect(page.getByRole('region', { name: /^自选/ })).toBeVisible()
  await expect(page.locator('.kc-gate')).toHaveCount(0)
  await expect(page.locator('canvas.k-koi-pond')).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('region', { name: /^自选/ })).toBeVisible()
  await expect(page.locator('.kc-gate')).toHaveCount(0)
})

test('点「进入工作台」按钮也能进', async ({ page }) => {
  await openGate(page, { service: false })
  await page.getByRole('button', { name: /进入工作台/ }).click()
  await expect(page).toHaveURL(/#\/w\//)
  await expect(page.locator('.kc-gate')).toHaveCount(0)
})
