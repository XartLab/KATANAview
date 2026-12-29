// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openAndConnect, test } from './journeys/app'

// Pine 性能分析与断点查看：拿联动图表的品种和周期跑脚本；性能分析逐行列耗时占比与次数，看变量停在光标行。

test('Pine 脚本点性能分析，列出逐行占比与次数', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '量化研究' }).click()
  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  await editor.fill(
    ['//@version=6', 'indicator("p")', 'total = 0.0', 'for i = 0 to 9', '    total += close', 'plot(total)'].join('\n'),
  )
  await page.getByRole('button', { name: '性能分析', exact: true }).click()
  const result = page.getByRole('region', { name: '性能分析结果' })
  await expect(result).toContainText(/\d+ 根 K 线/)
  await expect(result.getByRole('button', { name: /第 5 行 · [\d.]+% · \d+ 次/ })).toBeVisible()
  // 调试：光标放在第 5 行看变量，再退一根。
  await result.getByRole('button', { name: /^第 5 行/ }).click()
  await page.getByRole('button', { name: '看这一行的变量' }).click()
  const variables = page.getByRole('region', { name: '变量' })
  await expect(variables).toContainText('第 5 行执行前')
  await expect(variables).toContainText(/total = 0/)
  const title = await variables.locator('div').first().textContent()
  await variables.getByRole('button', { name: '上一根' }).click()
  await expect(variables.locator('div').first()).not.toHaveText(title ?? '')
  // 监视表达式：回车添加，跟着停下的地方重算；单步走到下一句。
  const watch = variables.getByRole('textbox', { name: '监视表达式' })
  await watch.fill('total >= 0')
  await watch.press('Enter')
  await expect(variables).toContainText('total >= 0 = true')
  await variables.getByRole('button', { name: '单步' }).click()
  await expect(variables).toContainText(/第 [56] 行执行前/)
  await expect(variables).toContainText('total >= 0 = true')
  await page.screenshot({ path: test.info().outputPath('profile.png') })
})
