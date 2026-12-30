// SPDX-License-Identifier: AGPL-3.0-only
import { test as base } from '@playwright/test'
import { chart, chartBar, clickChartTool, expect, openAndConnect } from './journeys/app'
import { withAlertService, type SetTime } from './journeys/alert-service.mjs'
import { APP_ORIGIN } from './local-service-support'
import { FIXED_TIME } from './support'

// 指标提醒（#1991）：图上右键 RSI → 加提醒 → 收盘后由本机服务判，响了记在是哪根；图上改了参数，提醒跟着换。
// 服务用手动钟，一根一根往前拨；每次拨到收盘后 4 秒，那根已经重取确认过。

const test = base.extend<{ setTime: SetTime }>({
  baseURL: APP_ORIGIN,
  viewport: { width: 1600, height: 900 },
  setTime: async ({ page }, use) => {
    await withAlertService(APP_ORIGIN, FIXED_TIME, async (endpoint, advance) => {
      await page.addInitScript((service) => {
        Object.assign(window, {
          katanaDesktop: {
            service: () => Promise.resolve(service),
            onServiceChanged: () => () => {},
            setAppearance: () => {},
          },
        })
      }, endpoint)
      await page.clock.setFixedTime(FIXED_TIME)
      await use(async (time) => {
        await advance(time)
        await page.clock.setFixedTime(time)
      })
    })
  },
})

test('右键 RSI 加提醒：收盘后判定，响了记下是哪根；改参数后跟着换', async ({ page, setTime }) => {
  test.setTimeout(120_000)
  const legend = (text: string) => chart(page).locator('.kc-legend').filter({ hasText: text })
  const center = page.getByRole('region', { name: /^提醒/ })
  const mine = center.getByRole('grid', { name: '价格提醒' }).getByRole('row').filter({ hasText: 'SIM1USDT.P' })

  await openAndConnect(page)
  await chartBar(page)
    .getByRole('button', { name: /^指标( \d+)?$/ })
    .click()
  const picker = page.getByRole('dialog', { name: '指标' })
  // 打开就能直接打字，不用先点搜索框。
  await expect(picker.getByRole('textbox', { name: '搜索指标' })).toBeFocused()
  await page.keyboard.type('RSI')
  await expect(picker.getByRole('option').first()).toContainText('RSI')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(legend('RSI 14')).toHaveCount(1)

  await legend('RSI 14').getByText('RSI 14').click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^给「RSI 14 收盘」加提醒/ }).click()
  const dialog = page.getByRole('dialog', { name: '新建提醒' })
  await dialog.getByRole('spinbutton', { name: '数值' }).fill('50')
  await dialog.getByRole('spinbutton', { name: '数值' }).press('Tab')
  await dialog.getByRole('combobox', { name: '条件' }).click()
  await page.getByRole('option', { name: '穿越', exact: true }).click()
  await dialog.getByRole('button', { name: '创建提醒' }).click()
  await expect(dialog).toHaveCount(0)

  await page.getByRole('tab', { name: /^市场深度/ }).click()
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '提醒' }).click()
  await expect(mine).toContainText('RSI 14 收盘 穿越 50')
  await expect(mine).toContainText('收盘后')
  await expect(mine).toContainText('生效')

  // 每次拨过一根 K 线（图是 15 分钟的），直到弹出提示。
  const toast = page.locator('.kc-toasts').filter({ hasText: 'RSI 14' })
  await expect(async () => {
    const now = await page.evaluate(() => Date.now())
    const span = 15 * 60_000
    await setTime(Math.floor(now / span) * span + span + 4000)
    await expect(toast).toBeVisible({ timeout: 300 })
  }).toPass({ timeout: 90_000, intervals: [0] })
  await expect(mine).toContainText('已触发')
  await center.getByRole('button', { name: /^触发记录/ }).click()
  await expect(center.getByRole('grid', { name: '触发记录' }).getByRole('row', { name: /SIM1USDT\.P/ })).toBeVisible()
  await center.getByRole('button', { name: /^提醒 / }).click()

  await clickChartTool(page, /^设置(?:…|$)/)
  await page.locator('.kc-dock-object.is-menu').click()
  await page
    .getByRole('menu', { name: /^设置对象/ })
    .getByRole('menuitemcheckbox', { name: /RSI/ })
    .click()
  const length = page.locator('.kc-dock').getByRole('spinbutton', { name: '长度', exact: true })
  await length.fill('21')
  await length.press('Enter')
  await expect(legend('RSI 21')).toHaveCount(1)
  await expect(mine).toContainText('RSI 21 收盘 穿越 50')
  await expect(mine).toContainText('原来是 RSI 14')
})

test('提醒面板 460 宽时换成两段，原因整句看得到；1100 宽是表格', async ({ page, setTime }) => {
  const since = FIXED_TIME - 5 * 60_000
  const watch = {
    interval: 'M1',
    panel: 'p',
    left: { kind: 'price' },
    label: 'RSI 14 收盘',
    orphan: false,
    skipped: [],
  }
  const made = (id: string, timing: string) => ({
    id,
    symbol: 'BTCUSDT-PERP.OKX',
    condition: 'cross',
    price: 50,
    upper: null,
    window: null,
    repeat: 'every',
    status: 'active',
    createdAt: since,
    armedAt: since,
    expiresAt: null,
    note: '',
    triggeredAt: null,
    watch: { ...watch, timing, seen: null, firedBar: null, followed: null, changing: null },
  })
  const trigger = { ...made('t', 'close'), alert: 'gap', at: since, last: 49_458.3 }
  const late = { count: 1, from: since, to: since, hits: 1 }
  await page.route(/\/monitor\/alerts(\?|$)/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch({ url: route.request().url().split('?')[0]! })
    await route.fulfill({
      response,
      json: {
        rev: 'fixed',
        at: FIXED_TIME,
        alerts: [made('gap', 'live'), made('last', 'close'), made('poll', 'close')],
        log: [
          {
            ...trigger,
            watch: { label: 'RSI 14 收盘', interval: 'M1', timing: 'close', bar: since, value: 51, bound: 50, late },
          },
        ],
        escalated: [],
        unjudged: ['gap', 'last'],
        faults: { gap: { code: 'gap', since }, last: { code: 'settling' }, poll: { code: 'polling', since } },
      },
    })
  })
  await setTime(FIXED_TIME)
  await openAndConnect(page)
  await page.getByRole('tab', { name: /^市场深度/ }).click()
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '提醒' }).click()
  const panel = page.locator('.kc-alerts')
  const setWidth = (width: number) =>
    panel.evaluate((node, px) => {
      Object.assign(node.style, {
        position: 'fixed',
        inset: '80px 0 80px auto',
        height: 'auto',
        width: `${px}px`,
        zIndex: '50',
      })
      Object.assign(node.style, { background: 'var(--bg, #111)' })
    }, width)
  /** 从这段文字往外，每一层都没把它裁掉，也没有哪层要横着滚。 */
  const whole = async (text: string) => {
    const found = panel.getByText(text)
    await expect(found).toBeVisible()
    await expect
      .poll(() =>
        found.evaluate((node) => {
          const range = document.createRange()
          range.selectNodeContents(node)
          const box = range.getBoundingClientRect()
          for (let at: Element | null = node; at && !at.classList.contains('kc-alerts'); at = at.parentElement) {
            const outer = at.getBoundingClientRect()
            const clips = getComputedStyle(at).overflowX !== 'visible'
            if (clips && (box.left < outer.left - 1 || box.right > outer.right + 1 || box.bottom > outer.bottom + 1))
              return `被裁：${at.className}`
            if (clips && at.scrollWidth > at.clientWidth + 1) return `要横着滚：${at.className}`
          }
          return ''
        }),
      )
      .toBe('')
  }
  const reasons = [
    '中间缺了 K 线，补齐后再开始看',
    '已经到期，等后面几根收了把最后一根判完就停',
    '推送断了，靠定时取数，可能晚一会儿',
  ]

  await setWidth(460)
  await expect(panel.locator('.kc-alerts-card')).toHaveCount(3)
  for (const reason of reasons) await whole(reason)
  for (const text of ['盘中没在看', '等最后一次判定']) await whole(text)
  await panel.getByRole('button', { name: /^触发记录/ }).click()
  await whole('那根后来才到，按完整数据应响')

  await panel.getByRole('button', { name: /^提醒 / }).click()
  await setWidth(1100)
  await expect(panel.getByRole('columnheader', { name: '最近触发' })).toBeVisible()
  await expect(panel.locator('.kc-alerts-card')).toHaveCount(0)
  for (const reason of reasons) await whole(reason)
})
