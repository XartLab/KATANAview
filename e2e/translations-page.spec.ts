// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { a11yProblems } from './a11y'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'
import { namesOf, openSettingsPage, settingsDialog } from './language-support'

// 设置 › 翻译（#1513）：改一条译文立刻生效、还原、检查模式右键跳到那一条、导入预览与确认、新建语言。断言用户看到的字。
// 设置窗口、菜单与左栏的页名随界面语言变（中文、英文、检查模式的 ⟦#哈希⟧），找它们用 language-support.ts 的 namesOf：三种都认。
// 每个用例在同一个设置窗口里：外观页切语言，再点左栏的「翻译」。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1440, height: 900 } })

async function openSettings(page: Page): Promise<Locator> {
  await openApp(page)
  return openSettingsPage(page, '外观')
}

async function toEnglishTranslations(page: Page): Promise<Locator> {
  const dialog = await openSettings(page)
  await dialog
    .getByRole('group', { name: await namesOf('界面语言', 'Language') })
    .getByRole('button', { name: 'English' })
    .click()
  await dialog
    .getByRole('navigation')
    .getByRole('button', { name: await namesOf('翻译', 'Translation') })
    .click()
  await expect(dialog.getByRole('grid')).toBeVisible()
  return dialog
}

// 条目表是虚拟滚动，要的那一行不一定画出来：先搜，再取行。
async function row(dialog: Locator, source: string): Promise<Locator> {
  await dialog.getByRole('textbox', { name: 'Search entries' }).fill(source)
  return dialog.getByRole('row').filter({ hasText: source })
}

async function hashOf(page: Page, text: string): Promise<string> {
  return page.evaluate(async (message) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${message}\u001F`))
    return btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
      .slice(0, 6)
  }, text)
}

test('translations-edit: English 下改一个按钮的字，保存后按钮马上变，来源列是「User」；还原后变回', async ({
  page,
}) => {
  const dialog = await toEnglishTranslations(page)
  const target = await row(dialog, '导入 .po')
  await target.click()
  await expect(target).toHaveAttribute('aria-selected', 'true')
  await expect(target.getByRole('gridcell').nth(3)).toHaveText('Built-in')
  expect(await target.getByRole('gridcell').nth(3).boundingBox()).not.toBeNull()
  await expect(dialog.getByRole('button', { name: 'Import .po' })).toBeVisible()

  const input = dialog.getByRole('textbox', { name: 'Your translation' })
  await input.fill('Load PO file {x}')
  await expect(dialog.getByText("Placeholders don't match the source")).toBeVisible() // 源文没有占位符，多出 {x}
  await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
  await input.fill('Load PO file')
  await input.press('Control+Enter')
  await expect(dialog.getByRole('button', { name: 'Load PO file' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Import .po' })).toHaveCount(0)
  await expect(target.getByRole('gridcell').nth(3)).toHaveText('User')

  // 改回和内置一样的字再存：等于没改，用户层那条被删掉，来源列回到「Built-in」，不留重复的覆盖
  await input.fill('Import .po')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(target.getByRole('gridcell').nth(3)).toHaveText('Built-in')
  await expect(dialog.getByRole('button', { name: 'Revert to built-in' })).toBeDisabled()

  await input.fill('Load PO file')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(target.getByRole('gridcell').nth(3)).toHaveText('User')
  await dialog.getByRole('button', { name: 'Revert to built-in' }).click()
  await expect(dialog.getByRole('button', { name: 'Import .po' })).toBeVisible()
  await expect(target.getByRole('gridcell').nth(3)).toHaveText('Built-in')
})

test('translations-inspect: 检查模式下右键一条文案，选「编辑翻译…」，翻译页打开并选中那一条', async ({ page }) => {
  const dialog = await openSettings(page)
  const hash = await hashOf(page, '界面语言')
  await dialog.getByRole('switch', { name: '检查模式' }).click()
  await dialog.getByRole('group', { name: '界面语言' }).getByRole('button', { name: '文案 id' }).click()
  await page.getByText(`⟦#${hash}⟧`, { exact: true }).first().click({ button: 'right' })
  const item = page.getByRole('menuitem', { name: '编辑翻译…' })
  await expect(item).toBeVisible()
  await item.click()
  const grid = page.getByRole('grid')
  await expect(grid).toBeVisible()
  const selected = grid.getByRole('row', { selected: true })
  await expect(selected).toContainText('界面语言')
  await expect(selected).toContainText(`#${hash}`)
  await expect(page.getByTestId('tr-source')).toHaveText('界面语言')
})

test('translations-import: 导入 .po 先预览新增、覆盖、有问题的条数，确认后译文生效；导出再看得到', async ({ page }) => {
  const dialog = await toEnglishTranslations(page)
  const po = [
    'msgid ""',
    'msgstr ""',
    '"Language: en\\n"',
    '',
    'msgid "过滤"',
    'msgstr "Filter by"',
    '',
    'msgid "界面语言"',
    'msgstr "Display language"',
    '',
    'msgid "开为「{0}」"',
    'msgstr "Set to “{0}” {x}"',
    '',
    'msgid "没有这条的文案"',
    'msgstr "x"',
    '',
  ].join('\n')
  await dialog
    .getByLabel('Choose a .po file')
    .setInputFiles({ name: 'fixture.po', mimeType: 'text/plain', buffer: Buffer.from(po) })
  const preview = dialog.getByRole('region', { name: 'Import preview' })
  await expect(preview).toContainText('Adds 2 entries, overwrites 0 entries, and skips 2 entries with problems')
  await expect(preview).toContainText("Placeholders don't match the source")
  await expect(preview).toContainText("doesn't exist in the interface")
  await preview.getByRole('button', { name: 'Confirm import' }).click()
  await expect(dialog.getByRole('group', { name: 'Filter by' })).toBeVisible()
  await expect(
    dialog.getByText('Imported: 2 entries added, 0 entries overwritten, 2 entries skipped for problems.'),
  ).toBeVisible()
  await dialog.getByRole('group', { name: 'Filter by' }).getByRole('button', { name: 'My edits' }).click()
  await expect(dialog.getByRole('row').filter({ hasText: 'Display language' })).toBeVisible()
  expect(await a11yProblems(page, 'translations')).toEqual([])
})

test('translations-new-locale: 新建 fr（从 English 复制）：切过去显示英文，改一条后生效', async ({ page }) => {
  const dialog = await toEnglishTranslations(page)
  await dialog.getByRole('button', { name: 'New language' }).click()
  const form = dialog.getByRole('region', { name: 'New language' })
  await form.getByRole('textbox', { name: 'Language tag' }).fill('bad tag')
  await form.getByRole('button', { name: 'Create' }).click()
  await expect(form.getByText('Not a language tag')).toBeVisible()
  await form.getByRole('textbox', { name: 'Language tag' }).fill('fr')
  await form.getByRole('button', { name: 'Create' }).click()
  await expect(dialog.getByText(/Created fr, copied [\d,]+ entries/)).toBeVisible()

  await dialog
    .getByRole('navigation')
    .getByRole('button', { name: await namesOf('外观', 'Appearance') })
    .click()
  await dialog.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'français' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
  await expect(dialog.getByText('Language', { exact: true }).first()).toBeVisible() // 英文回退，不是中文
  await expect(dialog.getByText('界面语言', { exact: true })).toHaveCount(0)

  await dialog
    .getByRole('navigation')
    .getByRole('button', { name: await namesOf('翻译', 'Translation') })
    .click()
  const target = await row(dialog, '导入 .po')
  await target.click()
  const input = dialog.getByRole('textbox', { name: 'Your translation' })
  await input.fill('Importer .po')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Importer .po' })).toBeVisible()
  // 整套用户语言里没有「内置」可回，按钮叫「删除这条」
  await expect(dialog.getByRole('button', { name: 'Delete this entry' })).toBeEnabled()
  await expect(dialog.getByRole('button', { name: 'Revert to built-in' })).toHaveCount(0)
})

test('translations-scale: 一万多条的语言，只画看得见的行，滚得到底', async ({ page }) => {
  test.setTimeout(90_000)
  await openApp(page)
  // 往用户语言的存储里直接塞一万条（id 都不在目录里，表里会标成「有问题」，够量就行），重载后应用启动时登记它。
  await page.evaluate(async () => {
    const entries = Object.fromEntries(Array.from({ length: 10_000 }, (_, i) => [`scale.entry.${i}`, `译文 ${i}`]))
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('katana.console.i18n', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('locales', { keyPath: 'tag' })
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('locales', 'readwrite')
      tx.objectStore('locales').put({ tag: 'xx', name: 'xx', entries, updatedAt: Date.now() })
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  })
  await page.reload() // 地址里已经是工作区，不再经开屏页
  await page.getByRole('button', { name: '打开菜单' }).click()
  // 主菜单只有一项「设置…」（#1832），页在对话框左边的页列表里
  await page.getByRole('menuitem', { name: '设置…' }).click()
  await page
    .getByRole('dialog', { name: '设置' })
    .getByRole('navigation', { name: '设置页' })
    .getByRole('button', { name: '翻译' })
    .click()
  const dialog = await settingsDialog(page)
  await dialog.getByRole('combobox', { name: '语言' }).click()
  await page.getByRole('option', { name: 'xx' }).click()
  // 计数：两个数一样（不筛选时显示的就是全部），都带千分位，且不少于加塞的一万条（不写死目录的总数，目录还在长）。
  const count = dialog.getByRole('status').filter({ hasText: /^[\d,]+ \/ [\d,]+ (条|entries)$/ })
  await expect(count).toHaveText(/^\d{1,3}(,\d{3})+ \/ \d{1,3}(,\d{3})+ (条|entries)$/)
  const [shown, total] = ((await count.textContent()) ?? '').match(/[\d,]+/g)!.map((n) => Number(n.replace(/,/g, '')))
  expect(shown).toBe(total)
  expect(total).toBeGreaterThanOrEqual(10_000)
  expect(await dialog.getByRole('row').count()).toBeLessThan(60) // 只画看得见的一段

  const stats = await dialog.locator('.kc-dt-scroll').evaluate(
    (scroller) =>
      new Promise<{ frames: number; worst: number; median: number; scrolled: number }>((resolve) => {
        const total = scroller.scrollHeight - scroller.clientHeight
        const deltas: number[] = []
        let last = performance.now()
        let position = 0
        const tick = (now: number) => {
          deltas.push(now - last)
          last = now
          position += total / 120
          scroller.scrollTop = position
          if (position < total) requestAnimationFrame(tick)
          else {
            const sorted = [...deltas].sort((a, b) => a - b)
            resolve({
              frames: deltas.length,
              worst: sorted.at(-1) ?? 0,
              median: sorted[Math.floor(sorted.length / 2)],
              scrolled: scroller.scrollTop,
            })
          }
        }
        requestAnimationFrame(tick)
      }),
  )
  console.log('translations-scale', JSON.stringify(stats)) // 帧时间只记在日志里，不当断言（机器慢会误报）
  expect(stats.scrolled).toBeGreaterThan(12_000 * 24 - 2000) // 一万多行的总高
  // 滚到底以后，最后一行画出来了
  await expect(dialog.getByRole('row').last()).toContainText('scale.entry.')
})
