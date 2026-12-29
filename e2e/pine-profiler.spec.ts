// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openAndConnect, test } from './journeys/app'

// Pine 性能分析：编辑器里点「性能分析」，拿联动图表的品种和周期跑脚本，逐行列出耗时占比与执行次数。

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
  await page.screenshot({ path: test.info().outputPath('profile.png') })
})
