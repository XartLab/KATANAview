// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import { querySimDataset } from '../packages/market/src/sim/dataset'
import { FIXED_TIME, SIM1, expectPanel, openPanel, setTime } from './support'

// 分析组件（决策记录 0011）：两份内置工具接模拟行情，2026-10-08 03:00 UTC 这一刻的数。时间固定时模拟行情不动，画面每次一样；
// 「数跟着行情变」那一条把时间往后拨，看读数换了。点表里一行，面板发出换品种（联动组跟着换）。

const SIMS = ['SIM1USDT.P@sim', 'SIM2USDT.P@sim', 'SIM3USDT@sim', 'SIM4USDT@sim']
const lists = [{ id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort: null }]
const readout = (page: Page, label: string) =>
  page.locator('.kc-an-readout').filter({ hasText: label }).locator('.kc-an-readout-value')
const opened = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness.actions.flatMap((action) => (action.type === 'symbol' ? [action.symbol] : [])),
  )

test('analysis-returns', async ({ page }) => {
  await openPanel(page, { kind: 'analysis', symbol: SIM1, group: 'A', width: 560, height: 360 })
  for (const label of ['最新价', '24 小时涨跌', '区间涨跌', '每根收益的波动', '最大回撤'])
    await expect(readout(page, label)).not.toHaveText('—')
  // 用户看到的：最大回撤是负的、红的；波动不带正负号、不上色；分布有红有绿、标了 0。
  await expect(readout(page, '最大回撤')).toHaveText(/^−\d+\.\d\d%$/)
  await expect(readout(page, '最大回撤')).toHaveClass(/is-down/)
  await expect(readout(page, '每根收益的波动')).toHaveText(/^\d+\.\d\d%$/)
  await expect(page.locator('.kc-an-hist rect.is-up')).not.toHaveCount(0)
  await expect(page.locator('.kc-an-hist rect.is-down')).not.toHaveCount(0)
  await expect(page.locator('.kc-an-hist-zero')).toHaveCount(1)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
  await expectPanel(page, 'analysis-returns.png')
})

test('analysis-live', async ({ page }) => {
  await openPanel(page, { kind: 'analysis', symbol: SIM1, group: 'A' })
  const price = readout(page, '最新价')
  await expect(price).not.toHaveText('—')
  const before = await price.textContent()
  await setTime(page, FIXED_TIME + 120_000)
  await expect(price).not.toHaveText(before!)
})

test('analysis-watchlist', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: SIM1,
    group: 'A',
    width: 560,
    height: 220,
    watchlists: lists,
    settings: { tool: 'watchlist-risk' },
  })
  const rows = page.locator('.kc-an-table tbody tr.is-link')
  await expect(rows).toHaveCount(4)
  await expect(rows.first().locator('td.is-num').first()).not.toHaveText('—')
  // 按每根波动从大到小。
  const vols = await rows.locator('td:nth-child(4)').allTextContents()
  expect(vols.map(parseFloat)).toEqual(vols.map(parseFloat).sort((a, b) => b - a))
  await expectPanel(page, 'analysis-watchlist.png')
  // 点一行、回车：同一联动组换到那个品种。
  const third = (await rows.nth(2).locator('td').first().textContent())!
  await rows.nth(2).click()
  expect((await opened(page)).at(-1)).toBe(third)
  await rows.nth(0).focus()
  await page.keyboard.press('Enter')
  expect((await opened(page)).at(-1)).toBe((await rows.nth(0).locator('td').first().textContent())!)
})

test('analysis-empty', async ({ page }) => {
  // 没连接：不显示任何数字。
  await openPanel(page, { kind: 'analysis', symbol: SIM1, connect: false })
  await expect(page.getByRole('status')).toContainText('没有行情')
  await expect(page.locator('.kc-an')).toHaveCount(0)
  // 工具要品种、没选品种：未激活。
  await openPanel(page, { kind: 'analysis', symbol: null })
  await expect(page.getByRole('status')).toContainText('选择一个品种看「收益与波动」')
  // 自选列表是空的。
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    settings: { tool: 'watchlist-risk' },
    watchlists: [{ id: 'w-main', name: '主力', items: [], sort: null }],
  })
  await expect(page.getByRole('status')).toContainText('自选列表「主力」里还没有品种')
})

// 对话里 Agent 交、人点了「放到工作区」的工具：定义存在面板设置里（#182），数照样由平台函数现算；坏了的照实说原因。
const agentTool = {
  title: '只看涨跌',
  components: [
    { id: 'root', component: 'Column', children: ['day'] },
    {
      id: 'day',
      component: 'Readout',
      label: '24 小时涨跌',
      format: 'percent',
      value: { call: 'quote', args: { symbol: { path: '/symbol' }, field: 'change24h' } },
    },
  ],
}

test('analysis-agent-tool', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: SIM1,
    group: 'A',
    settings: { definition: JSON.stringify(agentTool) },
  })
  await expect(readout(page, '24 小时涨跌')).toHaveText(/^[+−]\d+\.\d\d%$/)
  await expect(page.locator('.kc-an-readout')).toHaveCount(1)
})

test('analysis-agent-tool-broken', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: SIM1,
    group: 'A',
    settings: { definition: '{"title":"x","components":[{"id":"root","component":"Iframe"}]}' },
  })
  await expect(page.getByRole('status')).toContainText('组件 root 的类型不在目录里：Iframe')
  await expect(page.locator('.kc-an-readout')).toHaveCount(0)
})

// 只用 query 加表格的工具（#442）：取服务测试车道里的模拟数据集「涨跌排行」，不写列，按字段说明出列；断开数据源后照实说缺哪个连接。
const moversTool = {
  title: 'Movers',
  components: [
    { id: 'root', component: 'Column', children: ['table'] },
    { id: 'table', component: 'Table', rows: { call: 'query', args: { dataset: 'sim.movers', params: { count: 3 } } } },
  ],
}

test('analysis-dataset', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 560,
    height: 220,
    settings: { definition: JSON.stringify(moversTool) },
  })
  const table = page.locator('.kc-an-table')
  await expect(table.locator('thead th')).toHaveText(['Symbol', 'Name', 'Last', 'Change'])
  const expected = (await querySimDataset({ now: () => FIXED_TIME }, 'sim.movers', { count: 3 })).rows
  const rows = table.locator('tbody tr')
  await expect(rows).toHaveCount(3)
  await expect(rows.first().locator('td').first()).toHaveText(String(expected[0].symbol))
  const change = expected[0].changePercent as number
  await expect(rows.first().locator('td').nth(3)).toHaveText(
    `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change).toFixed(2)}%`,
  )
  await page.evaluate(() => window.panelHarness.setConnection('service:sim', false))
  await expect(page.getByRole('status')).toContainText('没有连接提供「Simulated movers」')
  await expect(page.locator('.kc-an-table')).toHaveCount(0)
})

// 取数的「加载中」（#1221）：query 慢于 500ms 才出骨架，出过骨架的表格到了从 2px 模糊揭示到清晰；快到的全程没有骨架。
// 造慢的办法：在浏览器与本机服务之间的 WebSocket 上，把页面发出的 query.get 请求扣住，测试说放才放（其余帧原样转发）。
async function holdQueries(page: Page) {
  const held: string[] = []
  let server: WebSocketRoute | null = null
  let holding = true
  await page.routeWebSocket(/\/ws$/, (route) => {
    server = route.connectToServer()
    route.onMessage((message) => {
      if (holding && typeof message === 'string' && message.includes('"query.get"')) held.push(message)
      else server!.send(message)
    })
  })
  return {
    count: () => held.length,
    release() {
      holding = false
      for (const message of held.splice(0)) server!.send(message)
    },
  }
}

const luminance = (color: string) => {
  const [r, g, b] = (color.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).map((part) => {
    const c = Number(part) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const slowPanel = {
  kind: 'analysis',
  symbol: null,
  width: 560,
  height: 220,
  settings: { definition: JSON.stringify(moversTool) },
} as const

test('analysis-loading-slow', async ({ page }) => {
  const gate = await holdQueries(page)
  await openPanel(page, slowPanel)
  // 请求发出去了、没回来，过了 500ms：骨架出现，表格还没有。
  await expect.poll(gate.count).toBe(1)
  const skeleton = page.locator('.k-loading')
  await expect(skeleton).toBeVisible()
  await expect(skeleton).toHaveAttribute('aria-busy', 'true')
  await expect(skeleton).toContainText('正在载入表格')
  await expect(page.locator('.kc-an-table')).toHaveCount(0)
  const lines = skeleton.locator('.k-loading-line')
  await expect(lines).toHaveCount(3)
  const boxes = await lines.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()))
  for (const box of boxes) {
    expect(box.width).toBeGreaterThan(0)
    expect(box.height).toBeCloseTo(12, 0)
  }
  // 宽度 40% / 100% / 70%，行距 8px。
  expect(boxes[0].width / boxes[1].width).toBeCloseTo(0.4, 1)
  expect(boxes[2].width / boxes[1].width).toBeCloseTo(0.7, 1)
  expect(boxes[1].y - (boxes[0].y + boxes[0].height)).toBeCloseTo(8, 0)
  // 底色的计算值就是 bg-200、边是 line-200（states.md 加载态；拿同色的探针比，不写死颜色）。
  const look = await page.evaluate(() => {
    const probe = (value: string, prop: 'backgroundColor' | 'borderTopColor') => {
      const node = document.createElement('div')
      node.style.background = value
      node.style.border = `1px solid ${value}`
      document.body.append(node)
      const out = getComputedStyle(node)[prop]
      node.remove()
      return out
    }
    const line = document.querySelector('.k-loading-line')!
    const style = getComputedStyle(line)
    // 它所在容器：向上找第一个不透明的背景。
    let host: Element | null = line.parentElement
    while (host && /rgba\(.*, 0\)$|transparent/.test(getComputedStyle(host).backgroundColor)) host = host.parentElement
    return {
      fill: style.backgroundColor,
      expectedFill: probe('var(--bg-200)', 'backgroundColor'),
      border: style.borderTopColor,
      expectedBorder: probe('var(--line-200)', 'borderTopColor'),
      borderWidth: parseFloat(style.borderTopWidth),
      host: host ? getComputedStyle(host).backgroundColor : 'rgb(0, 0, 0)',
    }
  })
  // 肉眼看得见：骨架条的底色与容器的底色要有亮度差，边框非零宽，边与容器的反差更明显。
  // 阈值是 WCAG 相对亮度的对比度比值（(亮+0.05)/(暗+0.05)）：底色两套深色背景本身相差很小，取 > 1.015（bg-100 落在 bg-100 上是 1.0，过不了）；
  // 边（line-200）是主要的轮廓，要求 >= 1.3。
  expect(look.borderWidth).toBeGreaterThan(0)
  expect(contrast(look.fill, look.host)).toBeGreaterThan(1.015)
  expect(contrast(look.border, look.host)).toBeGreaterThanOrEqual(1.3)
  expect(look.fill).toBe(look.expectedFill)
  expect(look.border).toBe(look.expectedBorder)
  // 数据到了：骨架消失、表格有行；表格外面那层从模糊回到清晰（逐帧记下见过的 filter）。
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(window, { seenFilters: seen })
    const tick = () => {
      const wrap = document.querySelector('.kc-an-table')?.closest('.k-loading-content')
      if (wrap) seen.push(getComputedStyle(wrap).filter)
      requestAnimationFrame(tick)
    }
    tick()
  })
  gate.release()
  await expect(page.locator('.kc-an-table tbody tr')).toHaveCount(3)
  await expect(skeleton).toHaveCount(0)
  const wrap = page.locator('.k-loading-content', { has: page.locator('.kc-an-table') }).last()
  await expect(wrap).toHaveClass(/is-reveal/)
  await expect.poll(() => wrap.evaluate((node) => getComputedStyle(node).filter)).toBe('none')
  const seen = await page.evaluate(() => (window as unknown as { seenFilters: string[] }).seenFilters)
  const blurs = seen.flatMap((filter) => (filter.startsWith('blur(') ? [parseFloat(filter.slice(5))] : []))
  expect(Math.max(...blurs)).toBeGreaterThan(0)
  expect(Math.max(...blurs)).toBeLessThanOrEqual(2)
})

test('analysis-loading-fast', async ({ page }) => {
  // 请求照常回得很快：全程不出骨架，表格直接出现，不揭示。
  await page.addInitScript(() => {
    const record = () => {
      if (document.querySelector('.k-loading')) Object.assign(window, { skeletonSeen: true })
    }
    new MutationObserver(record).observe(document, { childList: true, subtree: true })
  })
  await openPanel(page, slowPanel)
  await expect(page.locator('.kc-an-table tbody tr')).toHaveCount(3)
  await page.waitForTimeout(800)
  expect(await page.evaluate(() => (window as unknown as { skeletonSeen?: boolean }).skeletonSeen ?? false)).toBe(false)
  await expect(page.locator('.k-loading')).toHaveCount(0)
  await expect(page.locator('.is-reveal')).toHaveCount(0)
})
