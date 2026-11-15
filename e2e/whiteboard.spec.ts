// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { emptyWorkspaceState, serializeWorkspaceState } from '../src/workspace/model'
import { openApp } from './enter-app'

// 研究白板：人画的东西进存档；Agent 经 window.katana 交 mermaid，画布上出现虚线「建议」；人点接受变正式、点拒绝消失。
test.use({ baseURL: APP_ORIGIN })
test.setTimeout(90_000)

const ARCHIVE_KEY = 'katana.console.workspace.v1'
const PREFS_KEY = 'katana.console.prefs.v1'

test.beforeEach(async ({ context }) => {
  await context.addInitScript(
    ([archiveKey, raw, prefsKey]) => {
      if (location.protocol !== 'http:') return
      if (localStorage.getItem(archiveKey) === null) localStorage.setItem(archiveKey, raw)
      if (localStorage.getItem(prefsKey) !== null) return
      const grant = {
        name: 'e2e',
        kind: 'script',
        levels: { panels: 'allow', state: 'allow' },
        scope: 'all',
        createdAt: 1,
      }
      localStorage.setItem(
        prefsKey,
        JSON.stringify({ agentPermissions: { version: 1, agents: { 'script:e2e': grant } } }),
      )
    },
    [ARCHIVE_KEY, serializeWorkspaceState(emptyWorkspaceState()), PREFS_KEY] as const,
  )
})

type Board = { elements: { type: string }[]; proposals: unknown[] }
type Saved = { workspaces: { layout: { panes: { widgets: { kind: string; board?: Board }[] }[] } }[] }
const savedBoard = (page: Page) =>
  page.evaluate((key) => {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as Saved | null
    const widgets = saved?.workspaces.flatMap((item) => item.layout.panes.flatMap((pane) => pane.widgets)) ?? []
    return widgets.find((widget) => widget.kind === 'whiteboard')?.board ?? null
  }, ARCHIVE_KEY)

const MERMAID = 'graph TD; Signal[突破] --> Entry[入场]; Entry --> Stop[止损]'

test('whiteboard-human-and-ai-suggestion', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openApp(page)
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
  const added = await page.evaluate(() =>
    window.katana!.connect({ kind: 'script', name: 'e2e' }).addPanel('whiteboard'),
  )
  expect(added).toMatchObject({ ok: true })
  const widgetId = (added as unknown as { widgetId: string }).widgetId

  // 空态：说明在，不画假内容。
  await expect(page.getByText('空白板')).toBeVisible()
  const canvas = page.locator('canvas.interactive')
  // 画布库按需加载，第一次开要等它下载
  await expect(canvas).toBeVisible({ timeout: 45_000 })

  // 图片工具关掉了（存档不带图片文件）。
  await expect(page.getByTestId('toolbar-image')).toHaveCount(0)

  // 暗色皮：选中工具的底色和选择框颜色不是库默认的紫。
  const selectedTool = page.locator('.excalidraw .ToolIcon_type_radio:checked + .ToolIcon__icon').first()
  await expect(selectedTool).toBeVisible()
  // 紫 = 蓝通道明显高于红绿（库默认的选中底 #403e6a、选择框 #a8a5ff 都是）；主题是暖灰或中性灰，都不会有这个特征。
  const isPurple = (css: string) => {
    const [r, g, b] = css
      .match(/\d+(\.\d+)?/g)!
      .slice(0, 3)
      .map(Number)
    return b - Math.max(r, g) >= 12
  }
  const toolBackground = await selectedTool.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect({ toolBackground, purple: isPurple(toolBackground) }).toEqual({ toolBackground, purple: false })
  const selectionColor = await page
    .locator('.excalidraw')
    .first()
    .evaluate((el) => {
      const probe = document.createElement('i')
      probe.style.color = getComputedStyle(el).getPropertyValue('--color-selection')
      el.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    })
  expect({ selectionColor, purple: isPurple(selectionColor) }).toEqual({ selectionColor, purple: false })

  // 人画一个矩形：存档里读回来。
  const box = (await canvas.boundingBox())!
  await page.mouse.click(box.x + 60, box.y + 60)
  await page.keyboard.press('r')
  await page.mouse.move(box.x + 120, box.y + 160)
  await page.mouse.down()
  await page.mouse.move(box.x + 260, box.y + 240, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => (await savedBoard(page))?.elements.map((e) => e.type)).toEqual(['rectangle'])
  await expect(page.getByText('空白板')).toBeHidden()

  // Agent 交一段 mermaid：画布上出现建议（栏里写来源），存档里正式元素没变。
  const proposed = await page.evaluate(
    ([id, mermaid]) =>
      window
        .katana!.connect({ kind: 'script', name: 'e2e' })
        .exec(id, { type: 'whiteboard', op: 'propose', mermaid, title: '入场计划' }),
    [widgetId, MERMAID] as const,
  )
  expect(JSON.stringify(proposed)).toContain('"ok":true')
  const bar = page.getByRole('region', { name: 'AI 建议' })
  await expect(bar).toContainText('建议 · script:e2e')
  await expect(bar).toContainText('入场计划')
  await expect(bar.getByRole('button', { name: '接受' })).toBeEnabled()
  await expect.poll(async () => (await savedBoard(page))?.proposals.length).toBe(1)
  expect((await savedBoard(page))?.elements.map((e) => e.type)).toEqual(['rectangle'])
  // 画布上画出了建议元素（read 看到的仍然只有一个正式元素）。
  const read = await page.evaluate(
    (id) => window.katana!.connect({ kind: 'script', name: 'e2e' }).whiteboard(id),
    widgetId,
  )
  expect(read).toMatchObject({ elements: [{ type: 'rectangle' }], proposals: [{ accepted: false }] })

  // 转好以后接受钮才可点。
  await expect(bar.getByRole('button', { name: '接受' })).toBeEnabled({ timeout: 30_000 })

  // Agent 自己接受不了。
  const sneaky = await page.evaluate(
    ([id, pid]) =>
      window
        .katana!.connect({ kind: 'script', name: 'e2e' })
        .exec(id, { type: 'whiteboard', op: 'accept', id: pid, elements: [] }),
    [widgetId, (proposed as unknown as { id: string }).id] as const,
  )
  expect(sneaky).toMatchObject({ ok: false })

  // 人点接受：建议变正式元素（箭头、形状、文字都进存档），建议栏消失。
  await bar.getByRole('button', { name: '接受' }).click()
  await expect(bar).toBeHidden()
  await expect.poll(async () => ((await savedBoard(page))?.elements.length ?? 0) > 5).toBe(true)
  expect((await savedBoard(page))?.proposals).toEqual([])
  const after = await page.evaluate(
    (id) => window.katana!.connect({ kind: 'script', name: 'e2e' }).whiteboard(id),
    widgetId,
  )
  expect(JSON.stringify(after)).toContain('入场')

  // 再提一条，人点拒绝：建议没了，正式元素数量不变。
  const count = (await savedBoard(page))!.elements.length
  await page.evaluate(
    ([id]) =>
      window.katana!.connect({ kind: 'script', name: 'e2e' }).exec(id, {
        type: 'whiteboard',
        op: 'propose',
        elements: [{ id: 'x', type: 'rectangle', x: 0, y: 400, width: 100, height: 60 }],
      }),
    [widgetId] as const,
  )
  await expect(bar).toBeVisible()
  await bar.getByRole('button', { name: '拒绝' }).click()
  await expect(bar).toBeHidden()
  expect((await savedBoard(page))?.elements.length).toBe(count)

  // 截图给模型看。
  const image = await page.evaluate(
    (id) => window.katana!.connect({ kind: 'script', name: 'e2e' }).whiteboardImage(id),
    widgetId,
  )
  expect(image).toMatch(/^data:image\/png;base64,/)
})

test('whiteboard-save-failure-is-visible', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openApp(page)
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
  await page.evaluate(() => window.katana!.connect({ kind: 'script', name: 'e2e' }).addPanel('whiteboard'))
  const canvas = page.locator('canvas.interactive')
  await expect(canvas).toBeVisible({ timeout: 45_000 })
  const box = (await canvas.boundingBox())!

  // 先有一份存好的内容：一个矩形。
  await page.mouse.click(box.x + 60, box.y + 60)
  await page.keyboard.press('r')
  await page.mouse.move(box.x + 120, box.y + 160)
  await page.mouse.down()
  await page.mouse.move(box.x + 260, box.y + 240, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => (await savedBoard(page))?.elements.map((e) => e.type)).toEqual(['rectangle'])

  // 再写一段超过单个文字上限（4000 字）的文本：存不进去，面板要说出来，存档停在上次存好的样子，没被破坏。
  await page.keyboard.press('t')
  await page.mouse.click(box.x + 300, box.y + 300)
  await page.keyboard.insertText('字'.repeat(4100))
  await page.keyboard.press('Escape')
  const alert = page.getByRole('alert').filter({ hasText: '最近的修改没有保存' })
  await expect(alert).toBeVisible()
  expect((await savedBoard(page))?.elements.map((e) => e.type)).toEqual(['rectangle'])

  // 撤销到上次已保存：画布换回存档的内容，提示消失，存档仍是那一个矩形。
  await alert.getByRole('button', { name: '撤销到上次已保存' }).click()
  await expect(alert).toBeHidden()
  expect((await savedBoard(page))?.elements.map((e) => e.type)).toEqual(['rectangle'])
})

test('whiteboard-accept-failure-is-visible', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openApp(page)
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
  const added = await page.evaluate(() =>
    window.katana!.connect({ kind: 'script', name: 'e2e' }).addPanel('whiteboard'),
  )
  const widgetId = (added as unknown as { widgetId: string }).widgetId
  await expect(page.locator('canvas.interactive')).toBeVisible({ timeout: 45_000 })

  // 两条各约 0.27 MB 的建议各自都存得下；库转成完整元素后文字会存两份、体积翻倍，第一条接受还在 1 MB 内，两条都接受就超过上限。
  const elements = Array.from({ length: 70 }, (_, index) => ({
    id: `t${index}`,
    type: 'text',
    x: index * 10,
    y: 0,
    text: String(index % 10).repeat(3800),
  }))
  for (const title of ['甲', '乙']) {
    const proposed = await page.evaluate(
      ([id, items, name]) =>
        window
          .katana!.connect({ kind: 'script', name: 'e2e' })
          .exec(id as string, { type: 'whiteboard', op: 'propose', elements: items, title: name } as never),
      [widgetId, elements, title] as const,
    )
    expect(JSON.stringify(proposed)).toContain('"ok":true')
  }

  const accept = page.getByRole('button', { name: '接受' })
  const alert = page.getByRole('alert').filter({ hasText: '没能接受' })
  await expect(accept.first()).toBeEnabled({ timeout: 30_000 })
  await accept.first().click()
  await expect(alert).toBeHidden()
  await expect(accept.first()).toBeEnabled({ timeout: 30_000 })
  await accept.first().click()
  await expect(alert).toBeVisible()
  // 失败的那条还留着，没有丢；关掉提示后消失。
  expect((await savedBoard(page))?.proposals).toHaveLength(1)
  await alert.getByRole('button', { name: '知道了' }).click()
  await expect(alert).toBeHidden()
})
