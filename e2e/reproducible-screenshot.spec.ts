// SPDX-License-Identifier: AGPL-3.0-only
// 端到端验证可复现截图（#3737 E2）：零重试、零像素容差，同一套代码在独立上下文中连截 3 次逐字节完全相同。
import { expect, test } from '@playwright/test'
import { runDeterministicShot } from './shot/deterministic'
import { parseShotArgs } from './shot/plan'

test.describe('可复现面板截图（#3737 E2）', () => {
  // 严格禁止靠重试变绿。
  test.describe.configure({ retries: 0 })

  test('accounts 面板在 disconnected 状态与固定虚拟时间下连截 3 次逐像素相同', async ({ browser }) => {
    const plan = parseShotArgs([
      '--panel=accounts',
      '--state=disconnected',
      '--time=2026-10-08T03:00:00Z',
      '--width=520',
      '--height=360',
      '--repeat=3',
      '--verify-identical',
    ])
    const { captures, check } = await runDeterministicShot(browser, plan)
    expect(captures).toHaveLength(3)
    expect(check?.ok, check?.message).toBe(true)
    expect(new Set(captures.map((item) => item.sha256)).size).toBe(1)
  })

  test('inbox 面板在可控虚拟时间推进（+5000ms）后连截 3 次逐像素相同', async ({ browser }) => {
    const plan = parseShotArgs([
      '--panel=inbox',
      '--state=normal',
      '--symbol=none',
      '--time=ashare',
      '--advance-ms=5000',
      '--width=480',
      '--height=320',
      '--repeat=3',
      '--verify-identical',
    ])
    const { captures, check } = await runDeterministicShot(browser, plan)
    expect(captures).toHaveLength(3)
    expect(check?.ok, check?.message).toBe(true)
    expect(new Set(captures.map((item) => item.sha256)).size).toBe(1)
  })
})
