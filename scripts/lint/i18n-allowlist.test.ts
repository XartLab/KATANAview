// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'

// i18n 豁免名单只许减、不许增（#1453，用户 2026-10-30 定；做法参照 .dependency-cruiser-known-violations.json）。
// 基线是 2026-10-30 main 上的 398 个文件，冻在 i18n-allowlist-baseline.json：名单里的每一项都得在基线里，新增就红，删掉不红。
// 基线本身不许加：条数上限写死在下面，要抬高它得改这个测试，评审一眼看得见。新文件直接用 Lingui 宏写，不进名单。
const BASELINE_SIZE = 398

const read = (name: string) => JSON.parse(readFileSync(`scripts/lint/${name}`, 'utf8')) as string[]
const allowlist = read('i18n-allowlist.json')
const baseline = read('i18n-allowlist-baseline.json')

describe('i18n 豁免名单只许减不许增', () => {
  it('基线没被抬高：条数不超过 2026-10-30 的 398', () => {
    expect(baseline.length).toBeLessThanOrEqual(BASELINE_SIZE)
    expect(new Set(baseline).size).toBe(baseline.length)
  })

  it('名单里每一项都在基线里：新加的文件（要么搬完再删，要么直接用宏写）就红', () => {
    const known = new Set(baseline)
    const added = allowlist.filter((file) => !known.has(file))
    expect(
      added,
      `这些文件不在 i18n-allowlist.json 的基线里，不许往名单里加；用 Lingui 宏写文案：\n${added.join('\n')}`,
    ).toEqual([])
  })

  it('名单里没有重复项', () => {
    expect(new Set(allowlist).size).toBe(allowlist.length)
  })

  // 按路径逐字符排序、一行一项（#1320）：两个 PR 各删一项时，改的是不同的行，git 合得干净；乱序或挤在一行，改动就会撞在一起。
  it('名单按字母序排、一行一项：乱序或挤在一行就红', () => {
    const sorted = [...allowlist].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    const misplaced = allowlist.filter((file, index) => file !== sorted[index])
    expect(misplaced.slice(0, 5), '这几项的位置不对（按路径逐字符排序）').toEqual([])
    const lines = readFileSync('scripts/lint/i18n-allowlist.json', 'utf8').trimEnd().split('\n')
    expect(lines).toEqual([
      '[',
      ...allowlist.map((file, index) => `  ${JSON.stringify(file)}${index < allowlist.length - 1 ? ',' : ''}`),
      ']',
    ])
  })
})
