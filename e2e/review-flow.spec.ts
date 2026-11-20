// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel, setTime } from './support'

// 复盘工作流的第一步（#2165）：收盘后的任务只在 A 股交易日跑，写出的稿经平台按引用取数——数由平台填、手写了数字的句子不显示——
// 稿可以复制、下载成 Markdown。数取测试车道里的模拟 A 股涨跌分布（涨停家数随交易日变，公式见 sim/cn-boards.ts 的 dayShift）。
// 车道时钟：2026-10-02（周五）国庆休市，不跑；2026-10-08 是节后第一个交易日，15:30 上海到点就跑。

const BUILTIN = { connected: 'builtin', url: 'http://127.0.0.1:47331' }
const limitUpOf = (date: string) => 48 + (Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000) % 7) * 3

const brief = {
  module: 'recap',
  tradeDate: '2026-10-08',
  cites: { b: { dataset: 'cn.breadth' } },
  sections: [
    {
      title: '情绪',
      sentences: [
        { text: '涨停 {n} 家。', slots: { n: { cite: 'b', column: 'limitUp' } } },
        { text: '涨停 99 家。', cites: ['b'] },
      ],
    },
  ],
}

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
    time: Date.UTC(2026, 9, 1, 12),
  })
}

test('复盘：休市日不跑，交易日 15:30 写稿，数由平台填、手写数字的句子不显示，稿可下载', async ({ page }) => {
  await openBoth(page)
  await page.getByRole('button', { name: '新建任务' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: '任务名称' }).fill('收盘后复盘')
  await dialog
    .getByRole('textbox', { name: '任务提示词' })
    .fill(`reply:复盘\\n\`\`\`katana-brief\\n${JSON.stringify(brief)}\\n\`\`\``)
  await dialog.getByRole('textbox', { name: 'cron 表达式' }).fill('30 15 * * 1-5')
  await dialog.getByRole('checkbox', { name: /只在 A 股交易日跑/ }).check()
  await dialog.getByRole('textbox', { name: '最多几步（工具调用）' }).fill('10')
  await dialog.getByRole('textbox', { name: '最多多少 token' }).fill('10000')
  await dialog.getByRole('textbox', { name: '最长几秒' }).fill('60')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('list', { name: '任务' })).toContainText('只在 A 股交易日')

  const runs = page.getByRole('list', { name: '任务运行' })
  // 国庆休市日 15:30：不跑。接着到节后第一个交易日 15:30：跑，而且整个过程只有这一次运行。
  await setTime(page, Date.UTC(2026, 9, 2, 7, 30))
  // 节后那几个休市日的 15:30 也不跑（一个窗口也不补），再到 10-08 当天 15:29。
  await setTime(page, Date.UTC(2026, 9, 8, 7, 29))
  await setTime(page, Date.UTC(2026, 9, 8, 7, 30))
  await expect(runs.getByRole('listitem').first()).toContainText('完成', { timeout: 20_000 })
  await expect(runs.getByRole('listitem')).toHaveCount(1)

  await page
    .getByRole('list', { name: '收件箱' })
    .getByRole('button', { name: /收盘后复盘/ })
    .click()
  const doc = page.getByRole('article', { name: /收盘后复盘/ })
  const shown = doc.getByRole('region', { name: /稿/ })
  await expect(shown).toContainText(`涨停 ${limitUpOf('2026-10-08')} 家。`)
  // 手写了数字的那句不显示，列在「1 句没显示」里并写明原因。
  await expect(shown.getByText('涨停 99 家。').first()).toBeHidden()
  await shown.getByText('1 句没显示').click()
  await expect(shown).toContainText('涨停 99 家。：句式里写了数字')

  const download = page.waitForEvent('download')
  await shown.getByRole('button', { name: '下载稿的 .md' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('brief-2026-10-08.md')
  const text = await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8')
  expect(text).toContain(`涨停 ${limitUpOf('2026-10-08')} 家。[^1]`)
  expect(text).not.toContain('99')
})
