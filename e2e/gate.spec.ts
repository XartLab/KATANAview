// SPDX-License-Identifier: AGPL-3.0-only
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Page } from '@playwright/test'
import { chart, expect, openAndConnect, test } from './journeys/app'
import {
  closeConnections,
  issueAndConnect,
  openPaperAccountAndGrant,
  pendingDialog,
  pendingEntry,
  submitOrder,
} from './journeys/agent-kit'
import { APP_ORIGIN } from './local-service-support'
import { openGate } from './enter-app'

// 开屏页交班（#2353，规格 #2351 M-A）：开屏页回答「我不在的时候发生了什么、现在要我处理什么」，三种去向。
// 参照：ATAS / Quantower 的启动先看连接；这里的交班清单只读已有的数（待确认、收件箱未读、运行中心、账户），没有的不显示。
// 断言的都是用户看到的：开屏页上的标题与清单、点一条以后到的面板、停掉服务以后的诊断。

const gateTitle = (page: Page) => page.locator('#kc-gate-title')
const serviceLine = (page: Page) => page.getByText(/^本机服务 · /)

test('开屏页：没事直接进工作区，有事列交班清单，点一条跳到面板；服务连不上才显示诊断', async ({
  page,
  lane,
  browser,
}) => {
  test.setTimeout(240_000)
  const agents: Client[] = []

  try {
    await test.step('1. 服务正常、离开期间没事：打开就进上次的工作区，不用点「进入工作台」。', async () => {
      await openGate(page)
      await expect(page).toHaveURL(/#\/w\//, { timeout: 30_000 })
      await expect(chart(page).getByRole('button', { name: '连接模拟行情' })).toBeVisible()
    })

    await test.step('2. 造两件事：Agent 提了一笔单（先问），收件箱来了一条价格告警。', async () => {
      await openAndConnect(page)
      const { agent } = await issueAndConnect(page)
      agents.push(agent)
      await closeConnections(page)
      await openPaperAccountAndGrant(page)
      const submitted = await submitOrder(agent, 'buy', '0.01')
      expect(submitted.isError).toBe(false)
      await expect(pendingEntry(page)).toHaveText('待确认 1')
      // 价格告警触发时本机服务往收件箱写的就是这样一条（来源 alerts）；这里用同样的请求造一条。
      const posted = await page.request.post(`${lane.endpoint.url}/inbox`, {
        headers: { Authorization: `Bearer ${lane.endpoint.token}`, Origin: APP_ORIGIN },
        data: { source: 'alerts', title: 'SIM1USDT 上穿 100', body: '价格告警触发', key: 'gate-e2e-1' },
      })
      expect(posted.ok()).toBe(true)
    })

    await test.step('3. 回到开屏页：标题是「你不在的时候」，两类各一条，没有被直接放进工作区。', async () => {
      await page.evaluate(() => {
        window.location.hash = '#/'
      })
      await expect(gateTitle(page)).toHaveText(/^你不在的时候/, { timeout: 30_000 })
      // 清单亮出来，焦点在「进入工作台」上（回车仍是进入；读屏的人不用从页面顶上找起）。
      await expect(page.getByRole('button', { name: /进入工作台/ })).toBeFocused()
      const pending = page.getByRole('region', { name: '待确认' })
      await expect(pending).toContainText('1 条')
      await expect(pending.getByRole('button')).toContainText('买入 0.01 SIM1USDT-PERP.SIM')
      const inbox = page.getByRole('region', { name: '收件箱' })
      await expect(inbox).toContainText('1 条未读')
      await expect(inbox.getByRole('button', { name: /SIM1USDT 上穿 100/ })).toBeVisible()
      // 地址、延迟收成底部一行灰字，点开才有细节。
      await expect(serviceLine(page)).toBeVisible()
      await expect(page.getByRole('main').getByText('延迟', { exact: true })).toBeHidden()
      await serviceLine(page).click()
      await expect(page.getByRole('main').getByText('延迟', { exact: true })).toBeVisible()
    })

    await test.step('4. 点告警那一条：进工作台，收件箱面板在前台，条目在里面。', async () => {
      await page
        .getByRole('main')
        .getByRole('button', { name: /SIM1USDT 上穿 100/ })
        .click()
      await expect(page).toHaveURL(/#\/w\//)
      const inbox = page.getByRole('main').getByRole('region', { name: /^收件箱/ })
      await expect(inbox).toBeVisible()
      await expect(inbox.getByRole('list', { name: '收件箱' })).toContainText('SIM1USDT 上穿 100')
    })

    await test.step('5. 点待确认那一条：进工作台，待确认对话框自己打开，卡片是 Agent 提的那笔单。', async () => {
      await page.evaluate(() => {
        window.location.hash = '#/'
      })
      await expect(gateTitle(page)).toHaveText(/^你不在的时候/, { timeout: 30_000 })
      await page.getByRole('region', { name: '待确认' }).getByRole('button').click()
      await expect(page).toHaveURL(/#\/w\//)
      await expect(pendingDialog(page)).toBeVisible()
      await expect(pendingDialog(page).getByRole('listitem')).toContainText('买入 0.01 SIM1USDT-PERP.SIM')
    })

    await test.step('6. 收件箱读不回来（服务回 500）≠ 没事：停在交班页，那一组写「读不到」，照样能进工作台。', async () => {
      const context = await browser.newContext({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })
      try {
        const broken = await context.newPage()
        await broken.addInitScript((endpoint) => {
          Object.assign(window, {
            katanaDesktop: {
              service: () => Promise.resolve(endpoint),
              onServiceChanged: () => () => {},
              setAppearance: () => {},
            },
          })
        }, lane.endpoint)
        await broken.route(/\/inbox(\?|$)/, (route) => route.fulfill({ status: 500, body: 'boom' }))
        await openGate(broken)
        await expect(gateTitle(broken)).toHaveText(/^你不在的时候/, { timeout: 30_000 })
        await expect(broken).not.toHaveURL(/#\/w\//)
        await expect(broken.getByRole('region', { name: '收件箱' })).toContainText('读不到')
        await broken.getByRole('button', { name: /进入工作台/ }).click()
        await expect(broken).toHaveURL(/#\/w\//)
      } finally {
        await context.close()
      }
    })

    await test.step('7. 服务连不上：开屏页还是原来的连接诊断，写着怎么修，回车仍能进工作台。', async () => {
      const context = await browser.newContext({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })
      try {
        const down = await context.newPage()
        await down.addInitScript(() => {
          // 一个没人听的端口：本机服务「找得到地址、连不上」。
          Object.assign(window, {
            katanaDesktop: {
              service: () => Promise.resolve({ url: 'http://127.0.0.1:1', token: 'x' }),
              onServiceChanged: () => () => {},
              setAppearance: () => {},
            },
          })
        })
        await openGate(down)
        await expect(gateTitle(down)).toHaveText('连不上本机服务', { timeout: 30_000 })
        await expect(down.getByText('在终端里运行：')).toBeVisible()
        await expect(down.getByRole('button', { name: '重试' })).toBeVisible()
        await expect(down).not.toHaveURL(/#\/w\//)
        await down.getByRole('button', { name: /进入工作台/ }).click()
        await expect(down).toHaveURL(/#\/w\//)
      } finally {
        await context.close()
      }
    })
  } finally {
    await Promise.all(agents.map((agent) => agent.close().catch(() => {})))
  }
})
