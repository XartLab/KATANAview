// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { loadLicense, loadNotices } from './about-texts'

describe('关于页读的许可文本', () => {
  it('许可全文就是仓库根的 LICENSE，是 AGPL-3.0', async () => {
    const text = await loadLicense()
    expect(text).toBe(readFileSync(new URL('../../../LICENSE', import.meta.url), 'utf8'))
    expect(text).toContain('GNU AFFERO GENERAL PUBLIC LICENSE')
    expect(text).toContain('Version 3')
  })

  it('第三方声明就是仓库根的 THIRD_PARTY_NOTICES.md，不是另抄一份', async () => {
    const text = await loadNotices()
    expect(text).toBe(readFileSync(new URL('../../../THIRD_PARTY_NOTICES.md', import.meta.url), 'utf8'))
    expect(text).toContain('第三方许可与版权声明')
  })
})
