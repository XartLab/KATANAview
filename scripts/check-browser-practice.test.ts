// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { compareCounts, countFindings, lintSource } from './check-browser-practice.mjs'

const rules = (source: string) => lintSource(source).map((finding: { rule: string }) => finding.rule)

describe('浏览器测试写法检查', () => {
  it('固定等待、一次性读、按位置定位、截图基线都报出来', () => {
    expect(rules('await page.waitForTimeout(300)')).toEqual(['fixed-wait'])
    expect(rules('expect(await menu.isVisible()).toBe(true)')).toEqual(['one-shot-read'])
    expect(rules("expect(await row.getAttribute('aria-checked')).toBe('true')")).toEqual(['one-shot-read'])
    expect(rules("await page.locator('li:nth-child(2)').click()")).toEqual(['brittle-locator'])
    expect(rules("await page.locator('xpath=//div').click()")).toEqual(['brittle-locator'])
    expect(rules('await expect(page).toHaveScreenshot()')).toEqual(['screenshot-baseline'])
  })

  it('会重试的写法不报；注释与字符串里的不算', () => {
    expect(rules('await expect(menu).toBeVisible()\nawait expect.poll(() => menu.count()).toBe(1)')).toEqual([])
    expect(rules("await page.getByRole('menuitem', { name: '设置…' }).click()")).toEqual([])
    expect(rules('// 原来用 page.waitForTimeout(300)，已改\nconst note = "waitForTimeout(1)"')).toEqual([])
  })

  it('例外注释：同一行或上一行写规则与理由就放过；缺理由、规则写错本身算违规', () => {
    expect(
      rules('// browser-practice-allow fixed-wait: 等弹簧动画走完，没有可等的状态\nawait page.waitForTimeout(300)'),
    ).toEqual([])
    expect(rules('await page.waitForTimeout(300) // browser-practice-allow fixed-wait:')).toEqual([
      'fixed-wait',
      'allow-invalid',
    ])
    expect(rules('// browser-practice-allow fixed-waits: 拼错\nawait page.waitForTimeout(300)')).toEqual([
      'allow-invalid',
      'fixed-wait',
    ])
  })

  it('旧账只许减不许增：多了算新增，少了要降记录；截图基线不记账', () => {
    const now = countFindings([
      { file: 'e2e/a.spec.ts', rule: 'fixed-wait' },
      { file: 'e2e/a.spec.ts', rule: 'fixed-wait' },
      { file: 'e2e/b.spec.ts', rule: 'one-shot-read' },
      { file: 'e2e/b.spec.ts', rule: 'screenshot-baseline' },
    ])
    expect(now).toEqual({ 'e2e/a.spec.ts': { 'fixed-wait': 2 }, 'e2e/b.spec.ts': { 'one-shot-read': 1 } })
    const known = { 'e2e/a.spec.ts': { 'fixed-wait': 1 }, 'e2e/b.spec.ts': { 'one-shot-read': 3 } }
    expect(compareCounts(known, now)).toEqual({
      grown: [{ file: 'e2e/a.spec.ts', rule: 'fixed-wait', known: 1, now: 2 }],
      shrunk: [{ file: 'e2e/b.spec.ts', rule: 'one-shot-read', known: 3, now: 1 }],
    })
    expect(compareCounts(now, now)).toEqual({ grown: [], shrunk: [] })
  })
})
