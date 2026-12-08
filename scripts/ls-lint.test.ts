// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { gitIgnoredEntries } from './ls-lint.mjs'

const ignoreEntries = (yml: string) => {
  const block = yml.split(/^ignore:\s*$/m)[1] ?? ''
  return [...block.matchAll(/^\s+-\s+'?([^'\n#]+?)'?\s*$/gm)].map((m) => m[1])
}

describe('ls-lint 包装', () => {
  it('.ls-lint.yml 的 ignore 不以 ** 开头（ls-lint 为展开它会把整个仓库连 node_modules 走一遍，约 45 s；被 git 忽略的路径由 scripts/ls-lint.mjs 传进去）', () => {
    const entries = ignoreEntries(readFileSync('.ls-lint.yml', 'utf8'))
    expect(entries.length).toBeGreaterThan(0)
    expect(entries.filter((e) => e.startsWith('**'))).toEqual([])
  })

  it('git 的 -z 输出变成 ignore 条目：目录去掉末尾的 /，空项丢掉，路径里的空格原样保留', () => {
    expect(gitIgnoredEntries('node_modules/\0packages/chart/node_modules/\0md base.log\0')).toEqual([
      'node_modules',
      'packages/chart/node_modules',
      'md base.log',
    ])
    expect(gitIgnoredEntries('')).toEqual([])
  })
})
