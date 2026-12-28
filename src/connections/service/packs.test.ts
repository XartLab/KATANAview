// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { parsePacksView } from './packs'
import { sanitizeInstallInput } from './pack-install-input'

describe('parsePacksView', () => {
  it('形状不对是 null（当作这一版服务没有扩展包接口）', () => {
    expect(parsePacksView(null)).toBeNull()
    expect(parsePacksView({ revision: 'x' })).toBeNull()
  })
  it('读出包、权限、待确认的新权限与登记项', () => {
    const view = parsePacksView({
      revision: 3,
      installable: true,
      packs: [
        {
          id: 'demo',
          version: '1.0.0',
          state: 'failed',
          builtin: false,
          name: 'katana-demo',
          markets: ['crypto'],
          permissions: { network: ['a.com'], runner: [] },
          contributes: { tools: 1 },
          error: 'x',
          needsConfirmation: { network: ['a.com', 'b.com'], runner: [] },
        },
      ],
      items: { tools: [{ id: 'one', pack: 'demo', data: {} }, { bad: true }] },
    })
    expect(view?.packs[0]).toMatchObject({
      id: 'demo',
      state: 'failed',
      needsConfirmation: { network: ['a.com', 'b.com'] },
    })
    expect(view?.items.tools).toHaveLength(1)
  })
  it('停用的包（#2783）：状态与停用时刻；老服务没写时刻是 null', () => {
    const base = { id: 'demo', version: '1.0.0', builtin: true, name: null, markets: [], contributes: {}, error: null }
    const view = parsePacksView({
      revision: 1,
      installable: false,
      packs: [
        { ...base, state: 'disabled', disabledAt: 5_000 },
        { ...base, id: 'old', state: 'active' },
      ],
      items: {},
    })
    expect(view?.packs[0]).toMatchObject({ state: 'disabled', disabledAt: 5_000 })
    expect(view?.packs[1]).toMatchObject({ state: 'active', disabledAt: null })
  })
})

describe('sanitizeInstallInput：日志里不留网址凭据与本地路径', () => {
  it('分类成短语', () => {
    expect(sanitizeInstallInput('left-pad@1.0.0')).toBe('left-pad@1.0.0')
    expect(sanitizeInstallInput('github:owner/repo#main')).toBe('[git]')
    expect(sanitizeInstallInput('https://user:pw@host/x')).toBe('[url]')
    expect(sanitizeInstallInput('/home/me/pack')).toBe('[path]')
  })
})
