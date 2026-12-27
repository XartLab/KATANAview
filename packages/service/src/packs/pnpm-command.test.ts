// SPDX-License-Identifier: AGPL-3.0-only
import { win32 } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { pnpmCommand } from './pnpm-command.ts'

const has =
  (...paths: string[]) =>
  (path: string) =>
    paths.map((p) => win32.normalize(p)).includes(path)

describe('pnpmCommand', () => {
  const env = { Path: 'C:\\tools;C:\\npm' }

  it('Windows 上只有 .cmd 外壳时用 Node 跑它背后的入口，参数原样传', () => {
    const exists = has('C:\\npm\\pnpm.cmd', 'C:\\npm\\node_modules\\pnpm\\bin\\pnpm.mjs')
    expect(pnpmCommand(['add', 'a & b'], 'win32', env, exists)).toEqual({
      command: process.execPath,
      args: ['C:\\npm\\node_modules\\pnpm\\bin\\pnpm.mjs', 'add', 'a & b'],
    })
  })

  it('有独立的 pnpm.exe 或在别的系统上直接起 pnpm', () => {
    const plain = { command: 'pnpm', args: ['pack'] }
    expect(pnpmCommand(['pack'], 'win32', env, has('C:\\tools\\pnpm.exe', 'C:\\npm\\pnpm.cmd'))).toEqual(plain)
    expect(pnpmCommand(['pack'], 'linux', env, () => true)).toEqual(plain)
  })
})
