// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { gitIgnoredEntries } from './ls-lint.mjs'

// ignore 是 .ls-lint.yml 的最后一个顶层键：从它往下、去掉注释的文字里不许有 `**`。不解析 YAML，
// 引号、缩进、流式写法（ignore: ['**/x']）都逃不过；后面要是再加别的顶层键，这条只会更严，不会漏。
const ignoreText = (yml: string) => {
  const at = yml.search(/^ignore:/m)
  if (at < 0) return ''
  return yml
    .slice(at)
    .split('\n')
    .map((line) => line.replace(/(^|\s)#.*$/, ''))
    .join('\n')
}

describe('ls-lint 包装', () => {
  it('.ls-lint.yml 的 ignore 不写 **（ls-lint 为展开它会把覆盖的整棵树连 node_modules 走一遍，全仓一条约 45 s；被 git 忽略的路径由 scripts/ls-lint.mjs 传进去）', () => {
    const text = ignoreText(readFileSync('.ls-lint.yml', 'utf8'))
    expect(text).toContain('- .git')
    expect(text.split('\n').filter((line) => line.includes('**'))).toEqual([])
  })

  it('守卫本身抓得到各种写法的 **', () => {
    for (const bad of [
      "ignore:\n  - '**/a'\n",
      'ignore:\n  - "**/a"\n',
      "ignore:\n- '**/d'\n",
      "ignore:\n  - '**/b'  # 注释\n",
      "ignore: ['**/x']\n",
      'ignore:\n  - packages/**/dist\n',
    ])
      expect(ignoreText(bad)).toContain('**')
    expect(ignoreText('ignore:\n  - design # 不查 **/x 的说明\n')).not.toContain('**')
  })

  it('git 的 -z 输出变成 ignore 条目：目录去掉末尾的 /，空项丢掉，空格原样保留；名字带 * { } 的单独列出', () => {
    expect(gitIgnoredEntries('node_modules/\0packages/chart/node_modules/\0md base.log\0out{a}/\0x*y\0')).toEqual({
      ignore: ['node_modules', 'packages/chart/node_modules', 'md base.log'],
      unignorable: ['out{a}', 'x*y'],
    })
    expect(gitIgnoredEntries('')).toEqual({ ignore: [], unignorable: [] })
  })
})
