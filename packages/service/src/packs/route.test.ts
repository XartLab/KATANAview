// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { MAX_WAIT_MS, parseWait, scrubMessage } from './route.ts'

describe('scrubMessage：错误文字里不留本机路径与完整命令行', () => {
  it('删掉命令行，绝对路径换成占位', () => {
    const text =
      'pnpm 装不上 foo\n$ pnpm add --ignore-scripts /home/me/.katana/packs/node_modules/foo\nERR_PNPM_FETCH_404 at /home/me/.katana/packs\n清单：./tools/a.json 不合格'
    const out = scrubMessage(text)
    expect(out).not.toContain('/home/me')
    expect(out).not.toContain('--ignore-scripts')
    expect(out).toContain('ERR_PNPM_FETCH_404')
    expect(out).toContain('./tools/a.json')
  })
})

describe('parseWait', () => {
  it('0 就是 0，没给或不是数是上限，超过上限按上限', () => {
    expect(parseWait('0')).toBe(0)
    expect(parseWait(null)).toBe(MAX_WAIT_MS)
    expect(parseWait('abc')).toBe(MAX_WAIT_MS)
    expect(parseWait('999999')).toBe(MAX_WAIT_MS)
  })
})
