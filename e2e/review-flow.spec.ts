// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel, setTime } from './support'

// 复盘工作流（#2165，设计 #1802）。测试车道里有可拨的时钟与模拟的 A 股数据集，Agent 用夹具模型（提示词里写 reply:<报告全文> 就照这个写）。
// 数取模拟 A 股池里的 cn.sentiment（市场情绪，按交易日一行）：稿里没有一个数，数都是平台按引用填的。
// 第一条在运行中心里建任务、拨过国庆休市日，证明休市日不跑、交易日 15:30 才跑；
// 第二条走完盘后线：任务写报告 → 收件箱 → 放进看板当草稿 → 接受 → 刷新还在 → 写明日验证 → 第二天收盘后自动判对错，开盘后才写的标「事后」。
// 第三条判指数、板块、涨跌分布（#2755）：手写三类条件 → 拨过目标日 15:05 → 判出对错、写实际数与差多少；
// 再写一条涨跌分布、跳过它的目标日（服务那天收盘后没开着、没存下）→ 判「无法核对」并写原因。

const BUILTIN = { connected: 'builtin', url: 'http://127.0.0.1:47331' }
/** 北京时间的那一刻（毫秒）。 */
const beijing = (iso: string) => Date.parse(`${iso}+08:00`)

const cite = (date: string) => ({ dataset: 'cn.sentiment', params: { date }, key: date })
const recap = (date: string) => ({
  module: 'recap',
  tradeDate: date,
  cites: { s: cite(date) },
  sections: [
    {
      title: '情绪',
      sentences: [
        {
          text: '涨停 {up} 家、跌停 {down} 家，最高 {streak} 板。',
          slots: {
            up: { cite: 's', column: 'limitUp' },
            down: { cite: 's', column: 'limitDown' },
            streak: { cite: 's', column: 'maxStreak' },
          },
        },
        // 手写了数字、又引了来源：句式里写了数，不显示。
        { text: '涨停 99 家。', cites: ['s'] },
        // 没有来源：不显示。
        { text: '情绪偏暖。' },
      ],
    },
  ],
})
/** 相对今天的判断：阈值取今天那一行的数，稿里不写数。 */
const versus = (text: string, column: string, op: '>' | '<') => ({
  text,
  slots: { n: { threshold: true } },
  subject: { dataset: 'cn.sentiment', column },
  op,
  value: { cite: 's', column },
  basis: ['s'],
})
const nextDay = (date: string) => ({
  module: 'nextDay',
  tradeDate: date,
  cites: { s: cite(date) },
  checks: [versus('涨停家数多于今天的 {n} 家', 'limitUp', '>'), versus('炸板家数少于今天的 {n} 家', 'broken', '<')],
})
const fence = (doc: unknown) => `\`\`\`katana-brief\\n${JSON.stringify(doc)}\\n\`\`\``

/** 页面里连着自带助手（任务靠它跑；看板的「连接 Agent」空态要在没连时看，所以第二条测试不调这个）。 */
async function useBuiltin(page: Page) {
  await page.addInitScript((agent) => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      harnessAgent: agent,
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
    })
  }, BUILTIN)
}

const caps = { maxSteps: 10, maxTokens: 10_000, maxDurationSec: 60 }

/** 经页面（跟界面同一个来源与凭据）往服务建任务，等同在运行中心里填表保存。 */
async function createTask(page: Page, task: Record<string, unknown>) {
  const body = JSON.stringify({ missed: 'skip', caps, push: { mode: 'off', channels: [] }, ...task })
  const status = await page.evaluate(async (payload) => {
    const endpoint = await (
      window as unknown as { katanaDiscover: () => Promise<{ url: string; token: string }> }
    ).katanaDiscover()
    const reply = await fetch(`${endpoint.url}/tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${endpoint.token}`, 'Content-Type': 'application/json' },
      body: payload,
    })
    return reply.status
  }, body)
  expect(status).toBe(200)
}

test('休市日不跑：国庆休市日的 15:30 过了没有运行，节后第一个交易日的 15:30 才跑', async ({ page }) => {
  await useBuiltin(page)
  // 起点：2026-10-01（国庆第一天）晚上 20:00。
  await openPanel(page, {
    kind: 'runCenter',
    symbol: null,
    width: 760,
    height: 520,
    time: beijing('2026-10-01T20:00:00'),
  })
  // 任务单独一页：先切到「无人值守任务」。
  await page
    .getByRole('radio', { name: '无人值守任务' })
    .or(page.getByRole('tab', { name: '无人值守任务' }))
    .or(page.getByRole('button', { name: '无人值守任务', exact: true }))
    .first()
    .click()
  await page.getByRole('button', { name: '新建任务' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: '任务名称' }).fill('收盘后复盘')
  await dialog.getByRole('textbox', { name: '任务提示词' }).fill('reply:复盘')
  await dialog.getByRole('textbox', { name: 'cron 表达式' }).fill('30 15 * * 1-5')
  await dialog.getByRole('checkbox', { name: /只在 A 股交易日跑/ }).check()
  await dialog.getByRole('textbox', { name: '最多几步（工具调用）' }).fill('10')
  await dialog.getByRole('textbox', { name: '最多多少 token' }).fill('10000')
  await dialog.getByRole('textbox', { name: '最长几秒' }).fill('60')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('list', { name: '任务' })).toContainText('只在 A 股交易日')

  const runs = page.getByRole('list', { name: '任务运行' })
  // 10-02（周五，国庆休市）15:29 → 15:30 一分钟一分钟走过去（跳着拨会被当成服务停过、错过的窗口一律不补，证明不了什么）。
  await setTime(page, beijing('2026-10-02T15:29:00'))
  await setTime(page, beijing('2026-10-02T15:30:00'))
  // 服务每秒扫一次到点的任务（SCAN_MS）：等过两轮，到点的任务要是会跑，这时运行已经出现。
  // browser-practice-allow fixed-wait: 要证明的是「没有发生」，只能等够服务扫描两轮（SCAN_MS = 1 秒）；对照组在下面，扫不到会红
  await page.waitForTimeout(2_500)
  await expect(runs.getByRole('listitem')).toHaveCount(0)
  // 对照：节后第一个交易日 10-08 的 15:29 → 15:30 照样一分钟一分钟走，这次跑了，而且整个过程只有这一次运行。
  await setTime(page, beijing('2026-10-08T15:29:00'))
  await setTime(page, beijing('2026-10-08T15:30:00'))
  await expect(runs.getByRole('listitem').first()).toContainText('完成', { timeout: 20_000 })
  await expect(runs.getByRole('listitem')).toHaveCount(1)
})

test('盘后线：任务写复盘报告，放进看板成草稿，接受后刷新还在，写下明日验证，第二天收盘后自动判对错', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // React 开发版把无效的 HTML 嵌套报给控制台，不会触发 pageerror。
  page.on('console', (message) => {
    if (message.type() === 'error' && /cannot be a descendant of|cannot contain a nested/.test(message.text()))
      errors.push(message.text())
  })
  // 看板：复盘总结与明日验证两格，旁边是收件箱。稿存进真的 IndexedDB（测刷新后还在）。
  const board = JSON.stringify({
    tiles: [
      { id: 'recap', x: 0, y: 0, w: 20, h: 24, tools: ['cn-recap'], active: 0 },
      { id: 'next', x: 20, y: 0, w: 20, h: 24, tools: ['cn-next-day'], active: 0 },
    ],
  })
  // 看板与收件箱并排画，视口要放得下两个面板。
  await page.setViewportSize({ width: 1800, height: 1000 })
  const open = (time: number) =>
    openPanel(page, {
      kind: 'analysis',
      symbol: null,
      width: 880,
      height: 900,
      time,
      settings: { board },
      peer: { kind: 'inbox', symbol: null },
      persistBriefs: true,
    })
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
    })
  })
  await open(beijing('2026-11-12T15:20:00'))
  const tile = (name: string) => page.locator(`.kc-board-tile[aria-label="${name}"]`)
  const recapTile = tile('复盘总结')
  const nextTile = tile('明日验证')

  // 没连 Agent、还没有稿：格子是空态，只有「连接 Agent」，不放任何样本文字。
  await expect(recapTile.getByText('2026-11-12 还没有稿')).toBeVisible()
  await expect(recapTile.getByRole('button', { name: '连接 Agent' })).toBeVisible()
  await expect(recapTile.locator('[data-sentence]')).toHaveCount(0)

  // 每个交易日 15:30 写复盘的任务；车道钟 15:29 → 15:30，服务自己触发。
  await createTask(page, {
    name: '收盘后复盘',
    prompt: `reply:复盘[^dataset:cn.sentiment]\\n${fence(recap('2026-11-12'))}\\n${fence(nextDay('2026-11-12'))}`,
    // 时区照运行中心的表单默认写上海（TaskForm 的默认值）：不写是「服务所在机器的时区」，CI 的服务跑在 UTC，
    // 15:30 就成了北京 23:30，车道拨到北京 15:30 不会触发（#2215）。
    trigger: { kind: 'cron', cron: '30 15 * * 1-5', timezone: 'Asia/Shanghai', tradingDays: 'cn' },
  })
  await setTime(page, beijing('2026-11-12T15:29:00'))
  await setTime(page, beijing('2026-11-12T15:30:00'))
  const inboxList = page.getByRole('list', { name: '收件箱' })
  await inboxList.getByRole('button', { name: /收盘后复盘/ }).click({ timeout: 30_000 })
  const doc = page.getByRole('article', { name: /收盘后复盘/ })

  // 报告正文的数据集脚注：点开看到数据集（市场情绪）。
  await doc.locator('.k-cite').first().click()
  // 关闭中的上一张卡仍在 DOM 里，只核对当前展开的脚注。
  const pop = page.locator('.k-cite-pop[data-state="open"]')
  await expect(pop).toBeVisible()
  await expect(pop).toContainText(/市场情绪|Market sentiment/)
  await page.keyboard.press('Escape')

  // 报告里的稿件块：数由平台按引用填（跟看板的数据集同一行），手写了数字、没有来源的两句不显示并写明原因。
  const shown = doc.getByRole('region', { name: /稿/ }).first()
  await expect(shown).toContainText(/涨停 \d+ 家、跌停 \d+ 家，最高 \d+ 板。/)
  await expect(shown.getByText('涨停 99 家。').first()).toBeHidden()
  await shown.getByText('2 句没显示').click()
  await expect(shown).toContainText('涨停 99 家。：句式里写了数字')
  await expect(shown).toContainText('情绪偏暖。：没有引用')
  await shown.locator('.k-cite').first().click()
  await expect(pop).toBeVisible()
  await expect(pop).toContainText(/市场情绪|Market sentiment/)
  await expect(pop).toContainText('引的是 2026-11-12 这一行')
  await page.keyboard.press('Escape')
  // 还没点「放进看板」：看板格子里没有稿。
  await expect(recapTile.locator('[data-sentence]')).toHaveCount(0)

  // 放进看板：复盘总结格出现「草稿 · 未生效」，句子里的数与报告里那份一致；明日验证两条是草稿。
  await doc.getByRole('button', { name: '放进看板' }).first().click()
  await doc.getByRole('button', { name: '放进看板' }).first().click()
  await expect(recapTile.getByText(/^草稿 · .* · 未生效$/)).toBeVisible()
  const sentences = recapTile.locator('[data-sentence]')
  await expect(sentences).toHaveCount(1)
  // 数是模拟 A 股池 2026-11-12 那一行的值（涨停 2、跌停 1、最高 1 板，#1802 的金样例）。
  await expect(sentences.first()).toHaveText(/^涨停 2 家、跌停 1 家，最高 1 板。/)
  await expect(sentences.first().locator('.k-cite')).toBeVisible()
  await expect(nextTile.locator('[data-check]')).toHaveCount(2)

  // 接受：顶条变「已接受」；两条验证逐条接受。
  await recapTile.getByRole('button', { name: '接受', exact: true }).click()
  await expect(recapTile.getByText(/^已接受 · .* · 第 1 版/)).toBeVisible()
  await nextTile.getByRole('button', { name: '全部接受' }).click()
  await expect(nextTile.getByRole('img', { name: '待核' })).toHaveCount(2)
  const stored = () =>
    page.evaluate(
      () =>
        new Promise<{ checks: number; entries: number }>((resolve, reject) => {
          const request = indexedDB.open('katana.console.briefs')
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            const db = request.result
            const checks = db.transaction('checks').objectStore('checks').getAll()
            checks.onerror = () => reject(checks.error)
            checks.onsuccess = () => {
              const entries = db.transaction('entries').objectStore('entries').getAll()
              entries.onerror = () => reject(entries.error)
              entries.onsuccess = () => {
                db.close()
                const accepted = (rows: unknown[]) =>
                  rows.filter((row) => (row as { state: string }).state === 'accepted').length
                resolve({ checks: accepted(checks.result), entries: accepted(entries.result) })
              }
            }
          }
        }),
    )
  // 写库是异步的：等稿与条件都写进 IndexedDB 再刷新，不然刷新会丢掉还没提交的写入。
  await expect.poll(stored).toEqual({ checks: 2, entries: 1 })

  // 刷新：稿还在，仍是已接受。
  await open(beijing('2026-11-12T15:31:00'))
  await expect(recapTile.getByText(/^已接受 · .* · 第 1 版/)).toBeVisible({ timeout: 20_000 })
  await expect(recapTile.locator('[data-sentence]')).toHaveCount(1)
  await expect(nextTile.locator('[data-check]')).toHaveCount(2)

  // 第二天 09:40（开盘集合竞价 09:15 之后）才手写一条：它是事后的，照判、不计战绩。
  await setTime(page, beijing('2026-11-13T09:40:00'))
  await nextTile.getByRole('button', { name: '手写一条' }).click()
  const form = nextTile.getByRole('group', { name: '手写一条明日验证' })
  await form.getByRole('button', { name: '其他表', exact: true }).click()
  await form.getByRole('combobox', { name: '数据集' }).click()
  await page.getByRole('option', { name: /市场情绪|Market sentiment/ }).click()
  await form.getByRole('combobox', { name: '字段' }).click()
  await page.getByRole('option', { name: /涨停家数|Limit-ups/ }).click()
  await form.getByRole('spinbutton', { name: '阈值' }).fill('0')
  await form.getByRole('button', { name: '写下' }).click()
  await expect(form).toHaveCount(0)
  const rows = nextTile.locator('[data-check]')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(2)).toContainText('手写')

  // 第二天收盘定稿（北京 15:05）以后：格子自己判出对 / 错并写实际数；事后的那条标「事后 · 不计」，不进命中率。
  await setTime(page, beijing('2026-11-13T15:06:00'))
  await open(beijing('2026-11-13T15:06:00'))
  await expect(nextTile.locator('[data-verdict="pending"]')).toHaveCount(0, { timeout: 30_000 })
  for (const index of [0, 1, 2]) await expect(rows.nth(index)).toContainText(/实际 \d+/)
  await expect(rows.nth(2)).toContainText('事后 · 不计')
  // 命中率只算按时接受的两条；前两条一对一错或同对同错，总数必是 2，手写的事后条不在里面。
  await expect(nextTile.getByRole('status', { name: '战绩' })).toHaveText(/^命中\d \/ 2\s*Agent \d \/ 2 · 手写 0 \/ 0$/)
  const verdicts = await rows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-verdict')))
  expect(verdicts.every((verdict) => verdict === 'hit' || verdict === 'miss')).toBe(true)
  const hits = verdicts.slice(0, 2).filter((verdict) => verdict === 'hit').length
  await expect(nextTile.getByRole('status', { name: '战绩' })).toContainText(`命中${hits} / 2`)
  expect(errors).toEqual([])
})

/** 稿件库存进 IndexedDB 的已接受条件数（刷新前等写完）。 */
const storedChecks = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const request = indexedDB.open('katana.console.briefs')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const checks = db.transaction('checks').objectStore('checks').getAll()
          checks.onerror = () => reject(checks.error)
          checks.onsuccess = () => {
            db.close()
            resolve(checks.result.filter((row) => (row as { state: string }).state === 'accepted').length)
          }
        }
      }),
  )

test('明日验证判指数、板块、涨跌分布：写三类条件，拨过收盘定稿判出实际数；没存档的那天判「无法核对」', async ({
  page,
}) => {
  test.setTimeout(150_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const board = JSON.stringify({ tiles: [{ id: 'next', x: 0, y: 0, w: 40, h: 30, tools: ['cn-next-day'], active: 0 }] })
  const open = (time: number) =>
    openPanel(page, {
      kind: 'analysis',
      symbol: null,
      width: 900,
      height: 900,
      time,
      settings: { board },
      persistBriefs: true,
    })
  // 11-12（周四）收盘后写，判 11-13（周五）。
  await open(beijing('2026-11-12T15:20:00'))
  const nextTile = page.locator('.kc-board-tile[aria-label="明日验证"]')
  const form = nextTile.getByRole('group', { name: '手写一条明日验证' })
  const writeOne = async (fill: () => Promise<void>, preview: RegExp) => {
    await nextTile.getByRole('button', { name: '手写一条' }).click()
    await fill()
    // 写下之前就看得到那句话（阈值按单位写好）与判哪天。
    await expect(form).toContainText(preview)
    await form.getByRole('button', { name: '写下' }).click()
    await expect(form).toHaveCount(0)
  }
  const pick = async (name: string, option: string | RegExp) => {
    await form.getByRole('combobox', { name }).click()
    await page.getByRole('option', { name: option }).click()
  }

  // 指数：上证指数 收盘涨跌幅 ≥ -5%（模拟指数的日涨跌在 ±2% 以内，必对）。
  await writeOne(async () => {
    await form.getByRole('button', { name: '指数', exact: true }).click()
    await pick('指数', '上证指数')
    await pick('字段', '收盘涨跌幅')
    await pick('比较', /^≥/)
    await form.getByRole('spinbutton', { name: '阈值' }).fill('-5')
    await form.getByRole('spinbutton', { name: '阈值' }).press('Enter')
  }, /将写下\s*上证指数收盘涨跌幅不低于 −5\.00%\s*· 2026-11-13 收盘定稿/)
  // 板块：搜「半导体」选行业板块，涨幅排名 ≤ 3（模拟行业榜只有三个板块，必对）。
  await writeOne(async () => {
    await form.getByRole('button', { name: '板块', exact: true }).click()
    await form.getByRole('combobox', { name: '板块' }).click()
    await page.getByRole('combobox', { name: '板块' }).last().fill('半导体')
    await page.getByRole('option', { name: /半导体/ }).click()
    await pick('字段', '涨幅排名')
    await pick('比较', /^≤/)
    await form.getByRole('spinbutton', { name: '阈值' }).fill('3')
    await form.getByRole('spinbutton', { name: '阈值' }).press('Enter')
  }, /半导体（行业）涨幅排名 ≤ 3/)
  // 涨跌分布：上涨家数 ≥ 3000（模拟市场上涨约 1950 家，必错）。
  await writeOne(async () => {
    await form.getByRole('button', { name: '涨跌分布', exact: true }).click()
    await pick('字段', '上涨家数')
    await form.getByRole('spinbutton', { name: '阈值' }).fill('3000')
    await form.getByRole('spinbutton', { name: '阈值' }).press('Enter')
  }, /全市场上涨家数不低于 3000/)
  const rows = nextTile.locator('[data-check]')
  await expect(rows).toHaveCount(3)
  await expect(nextTile.getByRole('img', { name: '待核' })).toHaveCount(3)
  await expect.poll(() => storedChecks(page)).toBe(3)

  // 11-13 收盘定稿以后：三条都判出来，写实际数与差多少。指数取那天的日 K，板块与涨跌分布取服务那天 15:05 之后的那一份。
  await setTime(page, beijing('2026-11-13T15:06:00'))
  await open(beijing('2026-11-13T15:06:00'))
  await expect(nextTile.locator('[data-verdict="pending"]')).toHaveCount(0, { timeout: 30_000 })
  const [index, sector, breadth] = [rows.nth(0), rows.nth(1), rows.nth(2)]
  await expect(index).toHaveAttribute('data-verdict', 'hit')
  await expect(index).toContainText(/实际 [+−]?\d+\.\d{2}%/)
  await expect(index).toContainText(/比阈值高 \d+\.\d{2} 个百分点/)
  await expect(sector).toHaveAttribute('data-verdict', 'hit')
  await expect(sector).toContainText(/实际 [123]/)
  await expect(sector).toContainText(/比阈值靠前 [012] 名|跟阈值持平/)
  await expect(breadth).toHaveAttribute('data-verdict', 'miss')
  await expect(breadth).toContainText(/实际 1,?9\d\d/)
  await expect(breadth).toContainText(/比阈值少 1,?0\d\d 家/)
  await expect(nextTile.getByRole('img', { name: '对' })).toHaveCount(2)
  await expect(nextTile.getByRole('img', { name: '错' })).toHaveCount(1)
  await expect(nextTile.getByRole('status', { name: '战绩' })).toContainText('命中2 / 3')

  // 再写一条涨跌分布，判 11-16（下周一）；然后服务直接跳到 11-17 开盘前，11-16 收盘后没开着，那天的涨跌分布没存下。
  await writeOne(async () => {
    await form.getByRole('button', { name: '涨跌分布', exact: true }).click()
    await pick('字段', '跌停家数')
    await pick('比较', /^≤/)
    await form.getByRole('spinbutton', { name: '阈值' }).fill('5')
    await form.getByRole('spinbutton', { name: '阈值' }).press('Enter')
  }, /全市场跌停家数不高于 5\s*· 2026-11-16 收盘定稿/)
  await expect.poll(() => storedChecks(page)).toBe(4)
  await setTime(page, beijing('2026-11-17T09:00:00'))
  await open(beijing('2026-11-17T09:00:00'))
  const gap = nextTile.getByRole('region', { name: '今天的验证' }).locator('[data-check]')
  await expect(gap).toHaveCount(1)
  await expect(gap).toHaveAttribute('data-verdict', 'void', { timeout: 30_000 })
  await expect(gap.getByRole('img', { name: '无法核对' })).toBeVisible()
  await expect(gap).toContainText('2026-11-16 这一天没有存档')
  await expect(gap).not.toContainText('实际')
  expect(errors).toEqual([])
})
