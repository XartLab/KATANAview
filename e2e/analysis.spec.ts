// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import { querySimDataset } from '../packages/market/src/sim/dataset'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 分析组件（决策记录 0011）：两份内置工具接模拟行情，2026-10-08 03:00 UTC 这一刻的数。时间固定时模拟行情不动，画面每次一样；
// 「数跟着行情变」那一条把时间往后拨，看读数换了。点表里一行，面板发出换品种（联动组跟着换）。

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM']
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
  // browser-practice-allow fixed-wait: 证明数据到了以后 800 ms 内骨架从没出现过（MutationObserver 记下的负向断言），没有「没发生」的状态可等
  await page.waitForTimeout(800)
  expect(await page.evaluate(() => (window as unknown as { skeletonSeen?: boolean }).skeletonSeen ?? false)).toBe(false)
  await expect(page.locator('.k-loading')).toHaveCount(0)
  await expect(page.locator('.is-reveal')).toHaveCount(0)
})

// 加载态的其余规则（#1234，states.md）：500ms 骨架 + caption「加载 X · 来源」、2s「仍在加载」、10s 琥珀条加重试、点重试重新取数；写了列的先画真表头。
// 时间用 page.clock.fastForward 拨：每个到期的定时器只响一次，正好一段一段往前走。
const headedTool = {
  title: 'Movers',
  components: [
    { id: 'root', component: 'Column', children: ['table'] },
    {
      id: 'table',
      component: 'Table',
      columns: [
        { key: 'symbol', label: 'Symbol', format: 'text' },
        { key: 'name', label: 'Name', format: 'text' },
        { key: 'last', label: 'Last', format: 'price' },
      ],
      rows: { call: 'query', args: { dataset: 'sim.movers', params: { count: 3 } } },
    },
  ],
}
const headedPanel = { ...slowPanel, settings: { definition: JSON.stringify(headedTool) } } as const

/** 同一个 CSS 值在页面里算出来的颜色（拿探针比，不写死颜色）。 */
const computedColor = (page: Page, value: string) =>
  page.evaluate((css) => {
    const node = document.createElement('div')
    node.style.background = css
    document.body.append(node)
    const out = getComputedStyle(node).backgroundColor
    node.remove()
    return out
  }, value)

test('analysis-loading-states', async ({ page }) => {
  await page.clock.install()
  const gate = await holdQueries(page)
  await openPanel(page, headedPanel)
  await expect.poll(gate.count).toBe(1)
  const caption = page.locator('.k-loading-caption')
  const led = caption.locator('.k-led')
  const orange = await computedColor(page, 'var(--signal-orange)')

  // 500ms：顶上一行 caption（LED on 橙、不呼吸），真表头，骨架只占行区。
  await page.clock.fastForward(600)
  await expect(caption).toBeVisible()
  await expect(caption).toHaveText(/^加载 .+ · .+$/)
  await expect(led).toHaveClass(/\bon\b/)
  expect(await led.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe(orange)
  expect(await led.evaluate((node) => node.getAnimations().length)).toBe(0)
  await expect(page.locator('.kc-an-table thead th')).toHaveText(['Symbol', 'Name', 'Last'])
  await expect(page.locator('.kc-an-table tbody')).toHaveCount(0)
  await expect(page.locator('.k-loading-line')).toHaveCount(3)
  const source = (await caption.innerText()).split(' · ').slice(1).join(' · ')
  const headBox = await page.locator('.kc-an-table thead').boundingBox()
  const skeletonBox = await page.locator('.k-loading').boundingBox()
  expect(headBox!.y + headBox!.height).toBeLessThanOrEqual(skeletonBox!.y + 1)

  // 2s：caption 换成「仍在加载 · 来源」，LED 与骨架不变。
  await page.clock.fastForward(2000)
  await expect(caption).toHaveText(`仍在加载 · ${source}`)
  expect(await led.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe(orange)
  expect(await led.evaluate((node) => node.getAnimations().length)).toBe(0)
  await expect(page.locator('.k-loading-line')).toHaveCount(3)
  await expect(page.locator('.k-loading-bar')).toHaveCount(0)

  // 10s：琥珀条（LED warn、文案、重试），骨架留着、变淡。
  await page.clock.fastForward(8000)
  const bar = page.locator('.k-loading-bar')
  await expect(bar).toBeVisible()
  await expect(bar.locator('.k-loading-text')).toHaveText(`点重试 · ${source} 10 秒无回应`)
  expect(await bar.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe(
    await computedColor(page, 'color-mix(in srgb, var(--signal-amber) 10%, transparent)'),
  )
  // LED 的底色有 60ms 的过渡（同一个灯从 on 换成 warn），等它走完再比。
  const amber = await computedColor(page, 'var(--signal-amber)')
  await expect.poll(() => bar.locator('.k-led').evaluate((node) => getComputedStyle(node).backgroundColor)).toBe(amber)
  await expect(bar.locator('.k-led')).toHaveClass(/\bwarn\b/)
  await expect(page.locator('.k-loading-caption')).toHaveCount(0)
  await expect(page.locator('.k-loading-line')).toHaveCount(3)
  expect(await page.locator('.k-loading').evaluate((node) => getComputedStyle(node).opacity)).toBe('0.5')
  await expect(page.locator('.kc-an-table thead th')).toHaveCount(3)

  // 点重试：整块重建，query 又发出一次，回到 0ms（什么也不画），重新计时。
  await bar.getByRole('button', { name: '重试' }).click()
  await expect.poll(gate.count).toBe(2)
  await expect(page.locator('.k-loading-bar')).toHaveCount(0)
  await expect(page.locator('.k-loading')).toHaveCount(0)
  await page.clock.fastForward(600)
  await expect(page.locator('.k-loading-caption')).toHaveText(/^加载 /)

  // 放行：表格从模糊揭示出来，骨架与 caption 都没了。
  gate.release()
  await expect(page.locator('.kc-an-table tbody tr')).toHaveCount(3)
  await expect(page.locator('.k-loading')).toHaveCount(0)
  await expect(page.locator('.k-loading-caption')).toHaveCount(0)
})

test('analysis-loading-late', async ({ page }) => {
  // 超时转了错误态以后数据才到：照样显示，先清掉琥珀条（错误说的是慢，不是坏）。
  await page.clock.install()
  const gate = await holdQueries(page)
  await openPanel(page, headedPanel)
  await expect.poll(gate.count).toBe(1)
  await page.clock.fastForward(600)
  await page.clock.fastForward(2000)
  await page.clock.fastForward(8000)
  await expect(page.locator('.k-loading-bar')).toBeVisible()
  gate.release()
  await expect(page.locator('.kc-an-table tbody tr')).toHaveCount(3)
  await expect(page.locator('.k-loading-bar')).toHaveCount(0)
  await expect(page.locator('.k-loading')).toHaveCount(0)
  await expect(page.locator('.k-loading-content', { has: page.locator('.kc-an-table') }).last()).toHaveClass(
    /is-reveal/,
  )
})

test('analysis-loading-fill', async ({ page }) => {
  // 撑满面板主体的骨架（等分析组件的代码）：行数 = floor(行区高 / 行高)，行高是当前密度的 --row-base。
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(/AnalysisSurface/, async (route) => {
    await held
    await route.continue()
  })
  await openPanel(page, { ...slowPanel, height: 420 })
  const lines = page.locator('.k-loading-line')
  await expect(lines.first()).toBeVisible()
  const measured = await page.evaluate(() => {
    const area = document.querySelector('.k-loading-area')!
    return {
      height: area.getBoundingClientRect().height,
      row: parseFloat(getComputedStyle(area).getPropertyValue('--row-base')),
      count: area.querySelectorAll('.k-loading-line').length,
      pitch: (() => {
        const [a, b] = Array.from(area.querySelectorAll('.k-loading-line')).map((node) => node.getBoundingClientRect())
        return b.y - a.y
      })(),
    }
  })
  expect(measured.row).toBeGreaterThan(0)
  expect(measured.count).toBeGreaterThan(3)
  expect(measured.count).toBe(Math.floor(measured.height / measured.row))
  expect(measured.pitch).toBeCloseTo(measured.row, 0)
  release()
  await expect(page.locator('.kc-an-table tbody tr')).toHaveCount(3)
})

// 界面语言切了，分析组件的结论句跟着换（不用重开面板）：切到英文，句子变成英文。
// 工具条（工具名）不在 openPanel 的面板里，它的重算由 AnalysisToolPicker 的语言订阅保证，这条不覆盖。
test('analysis-language-switch', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: SIM1,
    group: 'A',
    width: 560,
    height: 360,
    settings: { tool: 'return-histogram' },
  })
  const headline = page.locator('.kc-an-headline')
  await expect(headline).toContainText('最近收盘一根')
  // 测试台没有主菜单，换语言用 panelHarness.setLanguage（应用里是设置 › 外观的界面语言，两者都经 activateLocale）。
  await page.evaluate(() => window.panelHarness.setLanguage('en'))
  await expect(headline).toContainText('Latest bar')
  await expect(headline).not.toContainText('最近收盘')
})

// 时段统计（#2153）：Worker 里的引擎按联动品种的 K 线算，六个问题一张表。看用户看到的：每行的样本天数是整数、命中率就是命中天数 / 样本天数、
// 区间包住命中率；小时线上六个问题都有答案，日线上要小时线的两个问题写明原因、数是「—」。
test('analysis-session-stats', async ({ page }) => {
  test.setTimeout(60_000)
  await openPanel(page, {
    kind: 'analysis',
    symbol: SIM1,
    width: 1100,
    height: 360,
    settings: { tool: 'session-stats', interval: 'H1', count: 400 },
  })
  const rows = page.locator('.kc-an-table tbody tr')
  await expect(rows).toHaveCount(6, { timeout: 45_000 })
  const cells = async (row: number) => (await rows.nth(row).locator('td').allTextContents()).map((text) => text.trim())
  // 列：问题、样本天数、命中天数、命中率、区间下限、区间上限、较早一半、较晚一半、说明。
  const dayUp = await cells(1)
  expect(dayUp[0]).toBe('当天收阳')
  const [n, hits] = [Number(dayUp[1]), Number(dayUp[2])]
  expect(n).toBeGreaterThan(5)
  expect(hits).toBeLessThanOrEqual(n)
  const percent = (text: string) => Number(text.replace('%', ''))
  expect(percent(dayUp[3])).toBeCloseTo((hits / n) * 100, 1)
  expect(percent(dayUp[4])).toBeLessThanOrEqual(percent(dayUp[3]))
  expect(percent(dayUp[5])).toBeGreaterThanOrEqual(percent(dayUp[3]))
  // 小时线：第一根的高低被破的两个问题也有样本。
  for (const row of [4, 5]) expect(Number((await cells(row))[1])).toBeGreaterThan(0)

  // 日线：要小时线的两个问题没有数、写原因。
  await openPanel(page, {
    kind: 'analysis',
    symbol: SIM1,
    width: 1100,
    height: 360,
    settings: { tool: 'session-stats', interval: 'D', count: 100 },
  })
  await expect(rows).toHaveCount(6, { timeout: 45_000 })
  for (const row of [4, 5]) {
    const cell = await cells(row)
    expect(cell[1]).toBe('—')
    expect(cell[8]).toContain('小时线')
  }
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})
