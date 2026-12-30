// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openPanel } from './support'

// 写稿前填「特别关注的方向」、稿件历史按交易日回看（#3014，TSP R03）。Agent 是开发里的「模拟 Agent」（alice-sim），
// 行情是测试车道里的模拟 A 股池；稿存进真的 IndexedDB（换一天要重开页面，方向得从库里读回来，不是内存）。
// 走一遍：11-11 复盘填方向 → 请求里带「特别关注」→ 发给模拟 Agent → 放进看板 → 稿头显示方向 → 接受；
// 同一页里改方向「重写」（新开的会话）→ 新草稿带新方向、接受成第 2 版；
// 11-12 点「最近」的芯片复用、清掉、换新方向再写 → 稿头是新方向；格头「历史」列出两天（倒序、状态、几版、方向），
// 打开 11-11 只读看（方向、句子都在，没有接受 / 改 / 重写），「回到今天」回来；早报格没有稿，历史是空态。

const beijing = (iso: string) => Date.parse(`${iso}+08:00`)

const board = JSON.stringify({
  tiles: [
    { id: 'recap', x: 0, y: 0, w: 24, h: 24, tools: ['cn-recap'], active: 0 },
    { id: 'morning', x: 24, y: 0, w: 16, h: 24, tools: ['cn-morning-brief'], active: 0 },
  ],
})

/** 等稿件写进浏览器存储：同一个仓库的写事务按先后排队，这一笔空的完成时，前面的都落盘了。界面先变、存储后写，重开前不等会丢最后一步。 */
const briefsSaved = (page: Page) =>
  page.evaluate(async () => {
    const name = 'katana.console.briefs'
    if (!(await indexedDB.databases()).some((db) => db.name === name)) return
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction([...db.objectStoreNames], 'readwrite')
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onabort = () => reject(tx.error)
        tx.objectStore('entries').count()
      }
    })
  })

async function open(page: Page, time: number) {
  if (page.url().startsWith('http')) await briefsSaved(page)
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 900,
    height: 900,
    time,
    settings: { board },
    peer: { kind: 'aliceSession', symbol: null },
    persistBriefs: true,
  })
}

/** 点一下写稿的按钮，等它交给宿主的那段请求（先取新闻条数与竞价对照再发，不是点完就有）。应用里放进对话输入框，测试台只记下。 */
async function askBy(page: Page, button: Locator): Promise<string> {
  const asked = () =>
    page.evaluate(
      () => (window as unknown as { panelHarness: { askedAgent: (string | null)[] } }).panelHarness.askedAgent,
    )
  const before = (await asked()).length
  await button.click()
  await expect.poll(async () => (await asked()).length).toBe(before + 1)
  return (await asked()).at(-1) ?? ''
}

/** 把请求发给模拟 Agent，等它交稿，点复盘那份的「放进看板」。 */
async function sendAndPlace(page: Page, request: string) {
  const box = page.getByRole('textbox', { name: '给 Agent 的话' })
  await box.fill(request)
  await box.press('Enter')
  const card = page.locator('[data-brief="recap"]').last()
  const place = card.getByRole('button', { name: '放进看板' })
  await expect(place).toBeEnabled({ timeout: 30_000 })
  await place.click()
  await expect(card).toContainText('已放进')
}

test('复盘总结：填关注方向写稿，稿头显示方向；历史按交易日列出两天，打开前一天只读看，回到今天', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => Object.assign(window, { harnessAgent: { connected: 'sim' } }))
  await page.setViewportSize({ width: 1800, height: 1000 })
  await open(page, beijing('2026-11-11T15:20:00'))
  const recap = page.locator('.kc-board-tile[aria-label="复盘总结"]')
  const morning = page.locator('.kc-board-tile[aria-label="早报"]')
  const focus = recap.getByRole('textbox', { name: '特别关注' })

  // 11-11：还没有稿；填一个方向（前后带空白），清除钮出现。
  await expect(recap.getByText('2026-11-11 还没有稿')).toBeVisible()
  await expect(focus).toHaveAttribute('placeholder', /半导体能否持续/)
  await focus.fill('  半导体能否持续 ')
  await expect(recap.getByRole('button', { name: '清除关注方向' })).toBeVisible()
  const first = await askBy(page, recap.getByRole('button', { name: '让 Agent 写' }))
  // 请求里机器行后面一行写方向（去了首尾空白）。
  expect(first).toContain(
    'katana-brief module=recap tradeDate=2026-11-11 nextDay=2026-11-12\n特别关注：半导体能否持续\n',
  )
  await sendAndPlace(page, first)

  // 稿头：「关注」+ 标签，标签是看得见的一行。
  await expect(recap.getByText(/^草稿 · .* · 未生效$/)).toBeVisible()
  const tag = recap.locator('.kc-brief-focus-tag')
  await expect(tag).toHaveText('半导体能否持续')
  await expect(tag).toBeVisible()
  await recap.getByRole('button', { name: '接受', exact: true }).click()
  await expect(recap.getByText(/^已接受 · .* · 第 1 版/)).toBeVisible()
  await expect(tag).toHaveText('半导体能否持续')

  // 有稿时框不常驻；点「重写」展开一行，框里默认是这一天的方向，改成新的再点那一行的「重写」（开新会话）；
  // 新稿是草稿、带新方向，接受成第 2 版。
  await expect(focus).toHaveCount(0)
  await recap.getByRole('button', { name: '重写' }).click()
  await expect(focus).toHaveValue('半导体能否持续')
  await focus.fill('半导体与算力能否共振')
  const rewrite = await askBy(page, recap.getByRole('button', { name: '重写' }))
  expect(rewrite).toContain('特别关注：半导体与算力能否共振')
  await sendAndPlace(page, rewrite)
  await expect(recap.getByText(/^草稿 · .* · 未生效$/)).toBeVisible()
  await expect(tag).toHaveText('半导体与算力能否共振')
  await recap.getByRole('button', { name: '接受', exact: true }).click()
  await expect(recap.getByText(/^已接受 · .* · 第 2 版/)).toBeVisible()

  // 11-12：重开页面（方向从库里读回来）。框是空的，「最近」里有上一次的方向，点它填进框；清掉换一个新的再写。
  await open(page, beijing('2026-11-12T15:20:00'))
  await expect(recap.getByText('2026-11-12 还没有稿')).toBeVisible()
  await expect(focus).toHaveValue('')
  const recent = recap.getByRole('group', { name: '最近' })
  await recent.getByRole('button', { name: '用「半导体能否持续」' }).click()
  await expect(focus).toHaveValue('半导体能否持续')
  await recap.getByRole('button', { name: '清除关注方向' }).click()
  await expect(focus).toHaveValue('')
  await focus.fill('量能是否放大')
  const second = await askBy(page, recap.getByRole('button', { name: '让 Agent 写' }))
  expect(second).toContain('特别关注：量能是否放大')
  await sendAndPlace(page, second)
  await expect(tag).toHaveText('量能是否放大')
  // 有稿以后复盘格的框收起；「最近」三格共用，早报格的空态里看得到，新的在前。
  await expect(focus).toHaveCount(0)
  await expect(morning.getByRole('group', { name: '最近' }).getByRole('button', { name: /^用「/ })).toHaveText([
    '量能是否放大',
    '半导体与算力能否共振',
    '半导体能否持续',
  ])

  // 格头「历史」：两天倒序；11-12 草稿、当前、新方向；11-11 已接受、2 版、接受的那版的方向。
  // 复盘格存过 11-11 的稿：「历史」常显在格头，不在指到才出的控件组里；早报格没存过，照旧藏在控件组里。
  const toggle = recap.getByRole('button', { name: '「复盘总结」的历史' })
  const inHoverGroup = (button: typeof toggle) => button.evaluate((el) => el.closest('.kc-board-ctls') !== null)
  expect(await inHoverGroup(toggle)).toBe(false)
  expect(await inHoverGroup(morning.getByRole('button', { name: '「早报」的历史' }))).toBe(true)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  const days = recap.getByRole('region', { name: '历史' }).getByRole('listitem')
  await expect(days).toHaveCount(2)
  await expect(days.nth(0)).toContainText('2026-11-12')
  await expect(days.nth(0)).toContainText('草稿')
  await expect(days.nth(0)).toContainText('当前')
  await expect(days.nth(0)).toContainText('量能是否放大')
  await expect(days.nth(1)).toContainText('2026-11-11')
  await expect(days.nth(1)).toContainText('已接受')
  await expect(days.nth(1)).toContainText('2 版')
  await expect(days.nth(1)).toContainText('半导体与算力能否共振')

  // 打开 11-11：只读，方向与句子都在，没有接受、改、重写；输入框也不出。
  await days.nth(1).getByRole('button').click()
  await expect(recap.getByRole('status', { name: '在看历史' })).toContainText('2026-11-11 · 历史稿，只读')
  await expect(tag).toHaveText('半导体与算力能否共振')
  await expect(recap.getByText(/^已接受 · .* · 第 2 版/)).toBeVisible()
  await expect(recap.locator('[data-sentence]').first()).toBeVisible()
  for (const name of ['接受', '改', '重写', '让 Agent 写'])
    await expect(recap.getByRole('button', { name, exact: true })).toHaveCount(0)
  await expect(focus).toHaveCount(0)

  // 回到今天：11-12 的草稿与新方向，「历史」关上。
  await recap.getByRole('button', { name: '回到今天' }).click()
  await expect(recap.getByText(/^草稿 · .* · 未生效$/)).toBeVisible()
  await expect(tag).toHaveText('量能是否放大')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')

  // 早报格没写过稿：历史是空态，写清楚会列什么，也能回到今天。
  await morning.hover()
  await morning.getByRole('button', { name: '「早报」的历史' }).click()
  await expect(morning.getByText('还没有存过的稿')).toBeVisible()
  await expect(morning).toContainText('按交易日列在这里')
  await morning.getByRole('button', { name: '回到今天' }).click()
  await expect(morning.getByText('还没有存过的稿')).toHaveCount(0)
  expect(errors).toEqual([])
})

/** 看板工具条上选交易日（空串是不选，格子看默认的那天）：跟面板自己发的 set 动作一样，原地生效、不重开页面。 */
const pickDate = (page: Page, date: string) =>
  page.evaluate((value) => {
    ;(
      window as unknown as { panelHarness: { settings: (patch: Record<string, unknown>) => void } }
    ).panelHarness.settings({ tradeDate: value })
  }, date)

test('换交易日框里是那天的方向（库读完后填回）；关了历史再开回到列表，只读的草稿不能改、不能退回', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => Object.assign(window, { harnessAgent: { connected: 'sim' } }))
  await page.setViewportSize({ width: 1800, height: 1000 })
  await open(page, beijing('2026-11-12T15:20:00'))
  const recap = page.locator('.kc-board-tile[aria-label="复盘总结"]')
  const focus = recap.getByRole('textbox', { name: '特别关注' })

  // 面板装好以后再换日（装好前换的会被测试台丢掉）；选 11-11，带方向写一份，留成草稿。
  await expect(recap.getByText('2026-11-12 还没有稿')).toBeVisible()
  await pickDate(page, '2026-11-11')
  await expect(recap.getByText('2026-11-11 还没有稿')).toBeVisible()
  await focus.fill('高位股退潮')
  await sendAndPlace(page, await askBy(page, recap.getByRole('button', { name: '让 Agent 写' })))
  await expect(recap.getByText(/^草稿 · .* · 未生效$/)).toBeVisible()

  // 原地换回默认的 11-12：那天没填过，框是空的，不带着 11-11 的方向。
  await pickDate(page, '')
  await expect(recap.getByText('2026-11-12 还没有稿')).toBeVisible()
  await expect(focus).toHaveValue('')
  await focus.fill('量能是否放大')
  const asked = await askBy(page, recap.getByRole('button', { name: '让 Agent 写' }))
  expect(asked).toContain('特别关注：量能是否放大')
  expect(asked).not.toContain('高位股退潮')
  await sendAndPlace(page, asked)
  await recap.getByRole('button', { name: '接受', exact: true }).click()
  await expect(recap.getByText(/^已接受 · .* · 第 1 版/)).toBeVisible()

  // 重开页面：稿件库是异步读出来的，读完后「重写」展开的框里是这一天稿上的方向。
  await open(page, beijing('2026-11-12T15:21:00'))
  await expect(recap.getByText(/^已接受 · .* · 第 1 版/)).toBeVisible({ timeout: 20_000 })
  await recap.getByRole('button', { name: '重写' }).click()
  await expect(focus).toHaveValue('量能是否放大')
  await recap.getByRole('button', { name: '取消' }).click()

  // 打开历史里 11-11 的草稿（只读）→ 用格头开关关掉 → 在今天的稿上点「改」→ 再开历史：回到列表，不是先前那天。
  const toggle = recap.getByRole('button', { name: '「复盘总结」的历史' })
  const days = recap.getByRole('region', { name: '历史' }).getByRole('listitem')
  await toggle.click()
  await days.filter({ hasText: '2026-11-11' }).getByRole('button').click()
  await expect(recap.getByRole('status', { name: '在看历史' })).toContainText('2026-11-11')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await recap.getByRole('button', { name: '改', exact: true }).click()
  await expect(recap.getByRole('button', { name: '删掉这一句' }).first()).toBeVisible()
  await toggle.click()
  await expect(recap.getByRole('region', { name: '历史' })).toBeVisible()
  await expect(recap.getByRole('status', { name: '在看历史' })).toHaveCount(0)

  // 打开 11-11 的草稿：只读，没有改句子、删句子、接受、退回。
  await days.filter({ hasText: '2026-11-11' }).getByRole('button').click()
  await expect(recap.getByRole('status', { name: '在看历史' })).toContainText('2026-11-11')
  await expect(recap.locator('[data-sentence]').first()).toBeVisible()
  for (const name of ['删掉这一句', '改这一句', '接受', '改', '退回', '改完了'])
    await expect(recap.getByRole('button', { name, exact: true })).toHaveCount(0)
  await expect(recap.getByRole('textbox', { name: '退回的理由' })).toHaveCount(0)
  expect(errors).toEqual([])
})
