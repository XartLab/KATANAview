// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { generateMessageId } from '@lingui/message-utils/generateMessageId'
import { expect, test, type Page } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

test.use({ baseURL: APP_ORIGIN })

// 生产打包里中文目录不随首屏加载：文案取自代码，切语言时才取目录。这里看界面上不露文案 id、占位符，也不留空。

/** 全部中文目录里的键：露出来就说明某条文案既没有译文、代码里也没带源文。 */
// 直接读文件系统：CI 的浏览器分片里 git 命令跑不了。
const KEYS = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .filter((path) => path.endsWith(join('locales', 'zh-CN.po')))
  .map((path) => join('src', path))
  .flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/^(?:msgctxt (".*")\n)?msgid (".+")$/gm)])
  .map(([, context, id]) => ({ context: context && JSON.parse(context), id: JSON.parse(id) as string }))
  // 显式写 id 的条目（a.b.c）本身就是键，其余按源文算。
  .map(({ context, id }) => (/^[a-z][\w]*(\.[\w]+)+$/i.test(id) ? id : generateMessageId(id, context)))

async function leaked(page: Page): Promise<string[]> {
  const text = await page.evaluate(() =>
    [
      document.body.innerText,
      ...[...document.querySelectorAll('[aria-label], [title], [placeholder]')].flatMap((node) =>
        ['aria-label', 'title', 'placeholder'].map((name) => node.getAttribute(name) ?? ''),
      ),
    ].join('\n'),
  )
  const words = new Set(text.split(/[\s，。、：；（）「」]+/))
  return [...KEYS.filter((key) => words.has(key)), ...(text.match(/\{[^{}\n]*\}/g) ?? [])]
}

test('首次打开和来回切换语言都不露文案键、占位符，重开仍是所选语言', async ({ page }) => {
  expect(KEYS.length).toBeGreaterThan(1000)
  await openApp(page, '/', { firstScreen: true })
  await expect(page.getByRole('button', { name: '打开菜单', exact: true })).toBeVisible()
  expect(await leaked(page)).toEqual([])

  await page.getByRole('button', { name: '打开菜单', exact: true }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  await page.getByText('外观', { exact: true }).first().click()
  await expect(page.getByText(/^(界面)?语言$/).first()).toBeVisible()
  expect(await leaked(page)).toEqual([])
  await page.getByText('English', { exact: true }).first().click()
  await expect(page.getByText('Language', { exact: true }).first()).toBeVisible()
  expect(await leaked(page)).toEqual([])
  await page
    .getByRole('group', { name: 'Language' })
    .getByRole('button', { name: '简体中文', exact: true })
    .first()
    .click()
  await expect(page.getByText(/^(界面)?语言$/).first()).toBeVisible()
  expect(await leaked(page)).toEqual([])
  await page.getByText('English', { exact: true }).first().click()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Open menu', exact: true })).toBeVisible()
  expect(await leaked(page)).toEqual([])
})
