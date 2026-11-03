// SPDX-License-Identifier: AGPL-3.0-only
// 国际化门禁（#382，决策记录 0034）：界面文案要经 Lingui 的宏（t、msg、<Trans>…）写，不许把中文直接写在字符串、模板串、JSX 文本里。
// 注释不在这几类节点里，不受影响；日志（console.*、log.*、log(…)）与 new …Error(…) 的参数不算界面文案。还没搬的文件列在 i18n-allowlist.json（文件级）：清单里的文件不查；
// 清单里的文件已经没有中文字面量了也报错，逼着搬完一个删一个，清单只减不增。新文件不进清单。
// 测试、e2e、scripts 不查（vite.config.ts 的 overrides 里关掉）。为什么自己写一条规则：eslint-plugin-lingui 的
// no-unlocalized-strings 默认放行 DOM 的 title，eslint-plugin-i18next 漏掉模板串（#382 的调研，2026-10-18 实测）。
import { readFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { definePlugin, defineRule } from 'vite-plus/lint/plugins'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const allowlist = new Set(
  JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'i18n-allowlist.json'), 'utf8')),
)

/** 中日韩字符：统一表意文字（含扩展 A）、兼容表意文字、中文标点与全角符号。 */
export const CJK = /[　-〿㐀-䶿一-鿿豈-﫿＀-￯]/

/** Lingui 的宏：在它们里面写的中文是源文，会被抽进文案目录。i18n._({ id, message }) 同理（见下 exempt）。 */
const MACRO_CALLS = new Set(['t', 'msg', 'defineMessage', 'plural', 'select', 'selectOrdinal'])
const MACRO_ELEMENTS = new Set(['Trans', 'Plural', 'Select', 'SelectOrdinal'])

/** 日志、控制台与抛出的错误不是界面文案（#382 调研定的：日志面板内容第一版不翻），里面写中文不报。 */
const LOG_OBJECTS = new Set(['console', 'log'])

// 消息描述符（#1537）：包里（不引 Lingui 运行时）给用户看的文字写成「块注释 i18n 加 { id, message }」的对象字面量，Lingui 的抽取器认带这条注释的对象
// （babel-plugin-extract-messages 的 hasI18nComment，6.9.0）。只放行这种对象的 message 属性，别的属性（id、values）照查。
const isI18nComment = (comment) => comment.type === 'Block' && comment.value.trim() === 'i18n'
const isDescriptorMessage = (property, sourceCode) =>
  property.type === 'Property' &&
  !property.computed &&
  ((property.key.type === 'Identifier' && property.key.name === 'message') ||
    (property.key.type === 'Literal' && property.key.value === 'message')) &&
  property.parent?.type === 'ObjectExpression' &&
  sourceCode.getCommentsBefore(property.parent).some(isI18nComment)

const exempt = (node, sourceCode) => {
  for (let at = node.parent; at; at = at.parent) {
    if (
      at.type === 'CallExpression' &&
      at.callee.type === 'MemberExpression' &&
      at.callee.object.type === 'Identifier' &&
      LOG_OBJECTS.has(at.callee.object.name)
    )
      return true
    // 注入进来的日志函数（服务里各处的 log(text, error)）同样是日志。
    if (at.type === 'CallExpression' && at.callee.type === 'Identifier' && at.callee.name === 'log') return true
    // 选项里带进来的日志函数（options.log?.(…)、deps.log(…)）。
    if (
      at.type === 'CallExpression' &&
      at.callee.type === 'MemberExpression' &&
      !at.callee.computed &&
      at.callee.property.type === 'Identifier' &&
      at.callee.property.name === 'log'
    )
      return true
    if (isDescriptorMessage(at, sourceCode)) return true
    if (at.type === 'NewExpression' && at.callee.type === 'Identifier' && at.callee.name.endsWith('Error')) return true
    if (at.type === 'TaggedTemplateExpression' && at.tag.type === 'Identifier' && MACRO_CALLS.has(at.tag.name))
      return true
    if (at.type === 'CallExpression' && at.callee.type === 'Identifier' && MACRO_CALLS.has(at.callee.name)) return true
    // 不带宏的写法 i18n._({ id, message })：Lingui 的抽取器同样把它抽进目录。用在 Node 里也要能引入的模块（e2e 直接引入的清单，宏在 Node 里跑不了）。
    if (
      at.type === 'CallExpression' &&
      at.callee.type === 'MemberExpression' &&
      at.callee.object.type === 'Identifier' &&
      at.callee.object.name === 'i18n' &&
      at.callee.property.type === 'Identifier' &&
      at.callee.property.name === '_'
    )
      return true
    if (at.type === 'JSXElement') {
      const name = at.openingElement.name
      if (name.type === 'JSXIdentifier' && MACRO_ELEMENTS.has(name.name)) return true
    }
  }
  return false
}

const noCjkLiteral = defineRule({
  meta: {
    messages: {
      literal:
        '界面文案要经 Lingui 的宏写（t`…`、msg`…`、<Trans>），不要把中文直接写在代码里（docs/contributing/i18n.md）。',
      stale: '这个文件已经没有中文字面量了，把它从 scripts/lint/i18n-allowlist.json 里删掉。',
    },
  },
  create(context) {
    const file = relative(root, context.filename).split(sep).join('/')
    const listed = allowlist.has(file)
    let found = false
    const check = (node, text) => {
      if (!CJK.test(text) || exempt(node, context.sourceCode)) return
      found = true
      if (!listed) context.report({ node, messageId: 'literal' })
    }
    return {
      Literal: (node) => {
        if (typeof node.value === 'string') check(node, node.value)
      },
      TemplateElement: (node) => check(node, node.value.raw),
      JSXText: (node) => check(node, node.value),
      'Program:exit': (node) => {
        if (listed && !found) context.report({ node, messageId: 'stale' })
      },
    }
  },
})

export default definePlugin({ meta: { name: 'katana-i18n' }, rules: { 'no-cjk-literal': noCjkLiteral } })
