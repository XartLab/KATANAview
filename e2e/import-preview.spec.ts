// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { FIXED_TIME, openPanel } from './support'

// 导入配置前的预览（#2377）：连接窗里「行情数据 › 添加」→「自定义 API」→ 选一个 .yaml 文件 → 先出预览（会登记什么、要不要 token、id 状态），
// 文本框这时还是空的；id 撞了内置的 → 换一个 id 再预览 → 载入，文本框里的配置换成了新 id。只走到载入，不保存（保存是已有的流程）。

const CONFIG = `id: ashare
name: 我的行情
auth: { type: bearer }
datasets:
  cn.indices:
    url: https://example.invalid/indices
    response_path: data
    field_map: { code: symbol, pct: changePercent }
    formats: { symbol: suffix, changePercent: percent }
`

test.use({ viewport: { width: 1000, height: 900 } })

test('选文件先预览：内置 id 撞了，换 id 再预览，载入后文本框是新 id', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
    })
  })
  // openPanel 给这个页面建车道（页面里的找服务指向它），再换到连接窗的测试页：初始化脚本跟着页面走。
  await openPanel(page, { kind: 'dataStatus', symbol: null, width: 1100, height: 640, time: FIXED_TIME })
  await page.goto('/agents.html?connections&page=connections&service')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '添加行情数据' }).click()
  await dialog.getByText('其他', { exact: true }).click()
  await dialog.getByRole('button', { name: '自定义 API', exact: true }).click()

  const editor = page.getByRole('region', { name: '添加自定义数据源' })
  await editor.locator('input[type=file]').setInputFiles({
    name: 'mine.yaml',
    mimeType: 'text/yaml',
    buffer: Buffer.from(CONFIG),
  })

  const preview = editor.getByRole('region', { name: '导入预览' })
  await expect(preview).toBeVisible()
  await expect(preview).toContainText('cn.indices')
  await expect(preview).toContainText('要 token')
  await expect(preview).toContainText('内置数据源的 id')
  // 载入前文本框没动；撞了内置的不能载入
  await expect(editor.getByLabel('配置（YAML）')).toHaveValue('')
  await expect(preview.getByRole('button', { name: '载入到配置框' })).toBeDisabled()

  // 建议的 id 预填（ashare-2）；按它再预览：没被用，可以载入
  await expect(preview.getByLabel('换个标识')).toHaveValue('ashare-2')
  await preview.getByRole('button', { name: '按这个标识预览' }).click()
  await expect(preview).toContainText('ashare-2 还没被用')
  await preview.getByRole('button', { name: '载入到配置框' }).click()

  await expect(preview).toBeHidden()
  const text = await editor.getByLabel('配置（YAML）').inputValue()
  expect(text).toContain('id: ashare-2')
  expect(text).toContain('url: https://example.invalid/indices')
  expect(text).toContain('name: 我的行情')
  expect(errors).toEqual([])
})
