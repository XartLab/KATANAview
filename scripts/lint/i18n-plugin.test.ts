// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync } from 'node:fs'
import { RuleTester } from 'vite-plus/lint/plugins-dev'
import { describe, expect, it } from 'vite-plus/test'
import plugin from './i18n-plugin.mjs'

RuleTester.describe = describe
RuleTester.it = it

const rule = plugin.rules['no-cjk-literal']
const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'tsx' } } })
// 不在清单里的新文件，和清单里的一个文件（取清单第一项，它现在有中文字面量）。
const fresh = `${process.cwd()}/src/i18n/new-file.tsx`
const allowlist = JSON.parse(readFileSync('scripts/lint/i18n-allowlist.json', 'utf8')) as string[]
const listed = `${process.cwd()}/${allowlist[0]}`

tester.run('katana-i18n/no-cjk-literal', rule, {
  valid: [
    { filename: fresh, code: "const a = 'Close'\n// 注释里写中文不算" },
    { filename: fresh, code: 'const a = t`界面语言`' },
    { filename: fresh, code: 'const a = msg`界面语言`; const b = t({ message: `跟随${x}` })' },
    { filename: fresh, code: 'const a = <Trans>界面语言 <b>粗</b></Trans>' },
    { filename: fresh, code: "const a = () => i18n._({ id: 'drawing.ray.title', message: '射线' })" },
    { filename: fresh, code: "log.warn('alerts', '告警过期'); console.error('没切过去', e)" },
    { filename: fresh, code: "log('存档写不进去', e); log?.(`存下了 ${day}`)" },
    { filename: fresh, code: "options.log?.('品种目录没取到', e); deps.log(`补 K 线失败：${text}`)" },
    { filename: fresh, code: "throw new TypeError('不认识的语言')" },
    { filename: listed, code: "const a = '清单里的文件不查'" },
    // 消息描述符（#1537）：带 i18n 块注释的对象，message 属性的中文放行。
    { filename: fresh, code: "const a = /*i18n*/ { id: 'alerts.x', message: '价格要大于 0' }" },
    {
      filename: fresh,
      code: "const a = { ok: false, message: /*i18n*/ { id: 'alerts.x', message: '最多 {max} 条', values: { max: 1 } } }",
    },
    { filename: fresh, code: "const a = /*i18n*/ { id: 'alerts.x', message: `最多 {max} 条` }" },
  ],
  invalid: [
    { filename: fresh, code: "const a = '关闭'", errors: [{ messageId: 'literal' }] },
    {
      filename: fresh,
      code: 'const a = `已导出 ${n} 笔`',
      errors: [{ messageId: 'literal' }, { messageId: 'literal' }],
    },
    { filename: fresh, code: 'const a = <span>界面语言</span>', errors: [{ messageId: 'literal' }] },
    { filename: fresh, code: 'const a = <button title="关闭" />', errors: [{ messageId: 'literal' }] },
    { filename: fresh, code: 'const a = s`界面语言`', errors: [{ messageId: 'literal' }] },
    { filename: fresh, code: "const a = other._({ message: '射线' })", errors: [{ messageId: 'literal' }] },
    // 没有 i18n 注释的对象、带注释对象里 message 以外的属性、别的对象里的 message，照查。
    {
      filename: fresh,
      code: "const a = { id: 'alerts.x', message: '价格要大于 0' }",
      errors: [{ messageId: 'literal' }],
    },
    {
      filename: fresh,
      code: "const a = /*i18n*/ { id: '价格', message: '价格要大于 0' }",
      errors: [{ messageId: 'literal' }],
    },
    {
      filename: fresh,
      code: "const a = /*i18n*/ { id: 'alerts.x', message: '价格', values: { name: '甲' } }",
      errors: [{ messageId: 'literal' }],
    },
    {
      filename: fresh,
      code: "const a = /* 别的注释 */ { id: 'alerts.x', message: '价格' }",
      errors: [{ messageId: 'literal' }],
    },
    { filename: listed, code: "const a = 'Close'", errors: [{ messageId: 'stale' }] },
  ],
})

describe('国际化门禁的允许清单', () => {
  it('每一项都是仓库里存在的文件，不重复，按字母排', () => {
    for (const file of allowlist) expect(existsSync(file), file).toBe(true)
    expect(new Set(allowlist).size).toBe(allowlist.length)
    expect([...allowlist].sort()).toEqual(allowlist)
  })
})
