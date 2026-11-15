// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel, setTime } from './support'

// 无人值守任务（#1915 第五刀）：运行中心里建任务，到点由本机服务里的助手（夹具模型，不连外网）跑，报告落进收件箱。
// 判据：到点（测试车道的时钟拨到 15:30 上海）收件箱里多一份「无人值守任务」的报告、带数据集脚注；超过步数上限停下并写原因；
// 写工具只留下待确认的提案、不生效；人能中途停。服务里的时钟是每条车道自己的（setTime 同时拨服务与浏览器）。

const AGENT = 'fixture/fixture-1'
const BUILTIN = { connected: 'builtin', url: 'http://127.0.0.1:47331' }

async function openBoth(page: Page) {
  await page.addInitScript((agent) => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      harnessAgent: agent,
      katanaDesktop: { service: discover, onServiceChanged: () => () => {} },
    })
  }, BUILTIN)
  await openPanel(page, {
    kind: 'runCenter',
    symbol: null,
    width: 760,
    height: 520,
    peer: { kind: 'inbox', symbol: null },
  })
}

type Caps = { steps: string; tokens: string; seconds: string }
const CAPS: Caps = { steps: '10', tokens: '10000', seconds: '60' }

async function create(
  page: Page,
  options: { name: string; prompt: string; cron?: string; caps?: Caps; writes?: boolean },
) {
  await page.getByRole('button', { name: '新建任务' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: '任务名称' }).fill(options.name)
  await dialog.getByRole('textbox', { name: '任务提示词' }).fill(options.prompt)
  if (options.cron) await dialog.getByRole('textbox', { name: 'cron 表达式' }).fill(options.cron)
  else await dialog.getByRole('group', { name: '触发方式' }).getByRole('button', { name: '手动' }).click()
  const caps = options.caps ?? CAPS
  await dialog.getByRole('textbox', { name: '最多几步（工具调用）' }).fill(caps.steps)
  await dialog.getByRole('textbox', { name: '最多多少 token' }).fill(caps.tokens)
  await dialog.getByRole('textbox', { name: '最长几秒' }).fill(caps.seconds)
  if (options.writes) await dialog.getByRole('checkbox', { name: /可以用写工具/ }).check()
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toBeHidden()
}

const runs = (page: Page) => page.getByRole('list', { name: '任务运行' })

test('tasks-schedule-report-lands-in-inbox-with-footnote', async ({ page }) => {
  await openBoth(page)
  await create(page, {
    name: '每个交易日 15:30 写复盘',
    prompt: 'tool:describe reply:今日领涨三只[^dataset:sim.movers]',
    cron: '30 15 * * 1-5',
  })
  await expect(page.getByRole('list', { name: '任务' })).toContainText('每个交易日 15:30 写复盘')
  // 还没到点：没有运行。
  await expect(runs(page)).toHaveCount(0)

  // 到点：服务按声明的日程触发，页面里的运行宿主执行工具，报告进收件箱。
  await setTime(page, Date.UTC(2026, 9, 8, 7, 30))
  const run = runs(page).getByRole('listitem').first()
  await expect(run).toContainText('完成', { timeout: 20_000 })
  await expect(run).toContainText('定时')
  await expect(run).toContainText(AGENT)

  const inbox = page.getByRole('list', { name: '收件箱' })
  const item = inbox.getByRole('button', { name: /每个交易日 15:30 写复盘/ })
  await expect(item).toBeVisible()
  await expect(item).toContainText('无人值守任务')
  await item.click()
  const doc = page.getByRole('article', { name: /每个交易日 15:30 写复盘/ })
  await expect(doc).toContainText('今日领涨三只')
  // 脚注：引用的数据集画成可读的名字，不是 [^dataset:…] 原文
  await expect(doc).toContainText('Simulated movers')
  await expect(doc).not.toContainText('[^dataset')
})

test('tasks-step-cap-stops-with-reason', async ({ page }) => {
  await openBoth(page)
  await create(page, {
    name: '步数上限',
    prompt: 'tool:describe times:5',
    caps: { steps: '2', tokens: '10000', seconds: '60' },
  })
  await page.getByRole('button', { name: '运行 步数上限' }).click()
  const run = runs(page).getByRole('listitem').first()
  await expect(run).toContainText('已停', { timeout: 20_000 })
  await expect(run.getByRole('note')).toContainText('超过步数上限（2 步）')
  // 记录里是真跑过的步骤：每步有工具名
  await run.getByRole('button', { name: '记录 步数上限' }).click()
  await expect(page.getByRole('table', { name: '运行记录' })).toContainText('describe')
})

test('tasks-write-tool-only-leaves-pending-proposal', async ({ page }) => {
  await openBoth(page)
  // 允许写（allow）：无人值守也不能直接生效，只许变成待确认
  await page.evaluate((agent) => window.panelHarness.agentGrant(agent, { watch: 'allow' }), AGENT)
  await expect.poll(() => page.evaluate(() => window.panelHarness.agentProposals())).toEqual([])
  await create(page, {
    name: '清自选',
    prompt: 'tool:symbolFavorite args:[{"type":"clear"}]',
    writes: true,
  })
  await page.getByRole('button', { name: '运行 清自选' }).click()
  await expect(runs(page).getByRole('listitem').first()).toContainText('完成', { timeout: 20_000 })
  await expect
    .poll(() => page.evaluate(() => window.panelHarness.agentProposals()))
    .toEqual([expect.objectContaining({ agent: `builtin:${AGENT}`, op: 'symbolFavorite', state: 'pending' })])
})

test('tasks-user-can-stop-a-running-run', async ({ page }) => {
  await openBoth(page)
  // 工具结果送不回服务：运行停在等工具上，人来停
  await page.route('**/tasks/runs/*/tool-result', (route) => route.abort())
  await create(page, { name: '等着被停', prompt: 'tool:describe times:3' })
  await page.getByRole('button', { name: '运行 等着被停' }).click()
  const run = runs(page).getByRole('listitem').first()
  await expect(run).toContainText('运行中')
  await page.getByRole('button', { name: '停止 等着被停' }).click()
  await expect(run).toContainText('已停', { timeout: 20_000 })
  await expect(run.getByRole('note')).toContainText('你停下了这次运行')
})
