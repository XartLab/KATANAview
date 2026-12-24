// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { nextDraft } from './mcp-limit-draft'

// 令牌行的上限草稿（#3050 审查）：服务回来的值只在用户没有接着改的时候才写回草稿。

describe('上限草稿与服务值的对账', () => {
  it('120 改成 60 发出去、回来之前又改成 70：60 的回答不覆盖 70（70 接着去保存）', () => {
    expect(nextDraft(70, 120, 60)).toBe(70)
  })
  it('用户没动（草稿就是上次见到的服务值）：外面改了（别的窗口、重读列表）就跟上', () => {
    expect(nextDraft(120, 120, 30)).toBe(30)
  })
  it('回来的正是草稿：草稿不变', () => {
    expect(nextDraft(60, 120, 60)).toBe(60)
  })
})
