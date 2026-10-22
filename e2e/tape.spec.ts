// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { expectPanel, openPanel, setTime } from './support'

// 逐笔成交带：固定时刻最近的 500 笔模拟成交，看行的画法（价格按方向上色，打在价差里、扫穿的另上色；强度条、大单加粗、
// 右对齐的数量与时间）。

test('tape', async ({ page }) => {
  await openPanel(page, { kind: 'smartTape' })
  await expect(page.locator('.kc-canvas-table-status')).toContainText('笔/秒')
  await expect(page.locator('#pane .kc-panel-state')).toHaveCount(0)
  await expectPanel(page, 'tape.png')
})

test('tape-disconnected', async ({ page }) => {
  await openPanel(page, { kind: 'smartTape', connect: false })
  await expect(page.getByText('没有行情')).toBeVisible()
  await expectPanel(page, 'tape-disconnected.png')
})

// 第二批（#36）：2026-10-08 03:03:00 UTC 这一刻，看得见的十几笔里有打在价差里的、扫穿的，还有同一毫秒拆开的单。
const AT = Date.UTC(2026, 9, 8, 3, 3)
const column = (id: string, width: number, visible = true) => ({ id, visible, width })

test('tape-level1', async ({ page }) => {
  // 价差内、价差外的价格另上色；买一、卖一、挂单量、+/- 列；量不小于 0.1 个币的单笔铺底色。
  await openPanel(page, {
    kind: 'smartTape',
    time: AT,
    width: 640,
    settings: { units: 'base', separatedMin: 0.1 },
    columns: [
      column('bar', 28),
      column('price', 90),
      column('size', 70),
      column('time', 80),
      column('tick', 40),
      column('bids', 90),
      column('asks', 90),
      column('sizes', 110),
      column('avg', 70, false),
    ],
  })
  await expect(page.locator('.kc-canvas-table-status')).toContainText('笔/秒')
  await expectPanel(page, 'tape-level1.png')
})

test('tape-cumulative', async ({ page }) => {
  // 累计成交：同一毫秒拆开的几笔合成一行，平均量列看得出拆成了几笔。
  await openPanel(page, {
    kind: 'smartTape',
    time: AT,
    width: 640,
    settings: { units: 'base', cumulative: true },
    columns: [
      column('bar', 28),
      column('price', 90),
      column('size', 80),
      column('avg', 80),
      column('time', 80),
      column('tick', 40),
    ],
  })
  await expect(page.locator('.kc-canvas-table-status')).toContainText('笔/秒')
  await expectPanel(page, 'tape-cumulative.png')
})

test('tape-freeze-and-clear', async ({ page }) => {
  await openPanel(page, { kind: 'smartTape', time: AT })
  const status = page.locator('.kc-canvas-table-status')
  const canvas = page.locator('#pane canvas')
  await expect(status).toContainText('笔/秒')
  // 冻结（右键菜单）：时间往前走五秒、成交照收，画面不动。
  await page.locator('.kc-canvas-table-rows').click({ button: 'right', position: { x: 100, y: 40 } })
  await page.getByRole('menuitemcheckbox', { name: '冻结' }).click()
  await expect(status).toContainText('已冻结')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.mouse.move(0, 0)
  await page.evaluate(() => window.panelHarness.settle())
  const frozen = await canvas.screenshot()
  await setTime(page, AT + 5000)
  await page.waitForTimeout(500)
  expect((await canvas.screenshot()).equals(frozen)).toBe(true)
  // 解冻：接上这五秒里的成交。
  await page.locator('.kc-canvas-table-rows').click({ button: 'right', position: { x: 100, y: 40 } })
  await page.getByRole('menuitemcheckbox', { name: '冻结' }).click()
  await expect(status).not.toContainText('已冻结')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.evaluate(() => window.panelHarness.settle())
  expect((await canvas.screenshot()).equals(frozen)).toBe(false)
  // Ctrl+R 清空，页面不刷新。
  await page.evaluate(() => {
    ;(window as unknown as { marker: boolean }).marker = true
  })
  await page.getByRole('group', { name: /逐笔成交/ }).focus()
  await page.keyboard.press('Control+r')
  await expect(status).toHaveText('等成交…')
  expect(await page.evaluate(() => (window as unknown as { marker?: boolean }).marker)).toBe(true)
})

test('tape-alerts', async ({ page }) => {
  // 两条提醒：一单合成后不小于 0.1 个币的整行铺 amber；成交时（成交前）买一挂单量不小于 1 个币的只铺数量那一格（蓝）。
  // 挂单量列也显示成交前的，跟提醒看的是同一份。顶上有买方强弱。
  await openPanel(page, {
    kind: 'smartTape',
    time: AT,
    width: 640,
    settings: { units: 'base', previousLevel1: true },
    columns: [column('bar', 28), column('price', 90), column('size', 80), column('time', 80), column('sizes', 110)],
    layers: [
      { id: 'big', ref: 'alert', hidden: false, params: { mode: 'cumulative', min: 0.1 } },
      { id: 'bid', ref: 'alert', hidden: false, params: { mode: 'bestBid', min: 1, color: '#3c86d8', row: false } },
    ],
  })
  await expect(page.locator('.kc-canvas-table-status')).toContainText('笔/秒')
  await expect(page.locator('.kc-strength')).toContainText('买 ')
  await expectPanel(page, 'tape-alerts.png')
})

test('tape-alert-sound', async ({ page }) => {
  // 声音只验证放了（不听）：换掉 AudioContext，数一数起了几个音。打开时拉的历史不响，之后进来的成交合了提醒才响。
  await page.addInitScript(() => {
    const counter = window as unknown as { tones: number; AudioContext: unknown }
    counter.tones = 0
    const node = { connect: (next: unknown) => next }
    counter.AudioContext = class {
      state = 'running'
      currentTime = 0
      destination = {}
      resume() {
        return Promise.resolve()
      }
      createOscillator() {
        return {
          ...node,
          type: '',
          frequency: { value: 0 },
          start: () => {
            counter.tones += 1
          },
          stop() {},
        }
      }
      createGain() {
        return { ...node, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } }
      }
    }
  })
  await openPanel(page, {
    kind: 'smartTape',
    time: AT,
    settings: { units: 'base' },
    layers: [
      { id: 'buys', ref: 'alert', hidden: false, params: { mode: 'ask', min: 0.0001, sound: true, tone: 'high' } },
    ],
  })
  await expect(page.locator('.kc-canvas-table-status')).toContainText('笔/秒')
  await page.waitForTimeout(300)
  const tones = () => page.evaluate(() => (window as unknown as { tones: number }).tones)
  expect(await tones()).toBe(0)
  await setTime(page, AT + 10_000)
  await expect.poll(tones).toBeGreaterThan(0)
})
