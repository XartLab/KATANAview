// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator } from '@playwright/test'

// 日期时间输入（src/ui/DateTimeInput.tsx，#368）在浏览器测试里的填法：它不是 <input>，是一组可以逐段打字的 spinbutton（react-aria DateField），
// 所以没有 fill / toHaveValue。照用户的做法填：每段 Backspace 清空，再从第一段起打数字（填满一段自动跳到下一段）。

/** 一个日期或时刻框（读屏名「转到的日期」「回放起点的时刻」这类）。看到的字用 toHaveText 断言，如 2026-08-15、12:30。 */
export const dateTimeField = (scope: Locator, name: string): Locator => scope.getByRole('group', { name, exact: true })

/** 清空再填：value 写成看到的样子（2026-08-15、12:30、09:00:01）；空串是只清空。 */
export async function fillDateTime(scope: Locator, name: string, value: string): Promise<void> {
  const segments = dateTimeField(scope, name).getByRole('spinbutton')
  const page = scope.page()
  for (const segment of await segments.all()) {
    await segment.click()
    for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace')
  }
  const digits = value.replace(/\D/g, '')
  if (digits === '') return
  await segments.first().click()
  await page.keyboard.type(digits)
}
