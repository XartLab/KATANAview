// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { hasSignoff, isBotAuthor, parseLog, unsignedCommits } from './check-dco.mjs'

const SIGNED = 'feat: 做一件事\n\n正文。\n\nSigned-off-by: Ada <ada@example.com>\n'
const UNSIGNED = 'feat: 做一件事\n\n正文。\n'

describe('DCO 签署检查', () => {
  it('认 Signed-off-by 行，不认正文里提到它的句子', () => {
    expect(hasSignoff(SIGNED)).toBe(true)
    expect(hasSignoff(UNSIGNED)).toBe(false)
    expect(hasSignoff('说明：要写 Signed-off-by: 行，见上文。\n')).toBe(false)
    expect(hasSignoff('x\nSigned-off-by: Ada\n')).toBe(false)
  })

  it('机器人作者豁免', () => {
    expect(isBotAuthor('renovate[bot]', '29139614+renovate[bot]@users.noreply.github.com')).toBe(true)
    expect(isBotAuthor('dependabot[bot]', 'x@users.noreply.github.com')).toBe(true)
    expect(isBotAuthor('Ada', 'ada@example.com')).toBe(false)
  })

  it('解析 git log 输出，并只挑出没签且不是机器人的提交', () => {
    const output = [
      '\x1eaaa111\x1fAda\x1fada@example.com\x1f' + SIGNED,
      '\x1ebbb222\x1fAda\x1fada@example.com\x1f' + UNSIGNED,
      '\x1eccc333\x1frenovate[bot]\x1fr@users.noreply.github.com\x1f' + UNSIGNED,
    ].join('')
    const commits = parseLog(output)
    expect(commits.map((c) => c.sha)).toEqual(['aaa111', 'bbb222', 'ccc333'])
    expect(commits[0].message).toBe(SIGNED)
    expect(unsignedCommits(commits).map((c) => c.sha)).toEqual(['bbb222'])
  })

  it('空输出没有提交要查', () => {
    expect(parseLog('')).toEqual([])
  })
})
