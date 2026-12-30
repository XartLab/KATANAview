// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// 开工前先答「我们是不是已经有了」。界面上的每一句话都在翻译目录里，还带着它在哪个文件，拿任务里的词去对最准；
// 界面上没有的再查代码里的说法（多半是做了没接）。只给线索：词对上不等于能用，要实测才算数。

// 同一件事几种叫法：票里照参照产品写，我们界面上写的是另一个词。
const ALIASES = [
  ['移动止损', '追踪止损', '跟踪止损', 'trailing'],
  ['多档', '多级', '分档', '添加档位', '最多 4 档'],
  ['保本', '盈亏平衡', 'breakeven'],
  ['出场模板', '出场策略模板', '止盈止损模板'],
  ['移动止损', '跟踪止损', '追踪止损', '自动止损', 'trailing stop'],
  ['分档止盈止损', '多级止盈止损', '分批止盈', '止盈止损', '止盈', '止损'],
  ['拆单', '算法单', '算法拆单', 'twap', 'iceberg', '冰山'],
  ['母子单进度', '母子单', '母单', '父单', '子单进度', '执行进度', '订单追踪', '拆单进度'],
  ['篮子单', '篮子', 'basket'],
  ['调仓', '再平衡', 'rebalance'],
  ['热键', '快捷键', 'hotkey'],
  ['告警', '警报'],
  ['滑点', '执行成本', '到达价'],
  ['成交成本', '交易成本', '执行成本', '成本分组', '成本下钻', '成交与成本', '品种下钻'],
]
// 哪张票里都有，对上了也说明不了什么。
const COMMON =
  /^(?:功能|界面|面板|用户|支持|增加|新增|修复|优化|接入|显示|设置|数据|页面|按钮|完成|目标|问题|模式|处理|实现|一个|我们|可以|现有|对齐|选择|这里|没有|已经|需要|使用|打开|关闭|当前|全部|自动|手动|观察|出错|交易|成交|成本|策略|品种|账户|订单|价格|数量|行情|图表)$/
const SPLIT = /[^\p{Script=Han}A-Za-z0-9]+|[的和与或在把给让做加接按到再先要能]/u

const git = (cwd, ...args) => {
  try {
    return execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch (error) {
    // git grep 一条没中时退出码是 1
    if (error.status === 1) return ''
    throw error
  }
}

/** 任务里值得查的词，先出现的在前。 */
export function terms(text) {
  const words = text
    // 「与」会拆掉页签名，直接搜 TCA 又会命中 FootprintCache 一类的代码。
    .replace(/成交与成本|\bTCA\b/gi, ' 成交成本 ')
    .split(SPLIT)
    .filter((word) =>
      /\p{Script=Han}/u.test(word) ? word.length >= 2 && word.length <= 8 : /^[A-Za-z]{4,}$/.test(word),
    )
    .filter((word) => !COMMON.test(word))
  return [...new Set(words)].slice(0, 16)
}

const spellings = (term) => {
  // 「多档止盈」里带着「多档」也算同一件事
  const same = ALIASES.filter((group) => group.some((name) => term.toLowerCase().includes(name.toLowerCase()))).flat()
  return [...new Set([term, ...same])]
}

/** 翻译目录里的一条：界面上的字，和用到它的文件。 */
export function messages(po) {
  return po.split(/\r?\n\r?\n/).flatMap((entry) => {
    const files = [...entry.matchAll(/^#: (\S+)/gm)].map((m) => m[1])
    // 长句在目录里拆成几行带引号的，拼回一句
    const read = (key) => {
      const quoted = entry.match(new RegExp(`^${key} ((?:"(?:[^"\\\\]|\\\\.)*"\\s*)+)`, 'm'))?.[1] ?? ''
      return [...quoted.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join('')
    }
    const text = read('msgstr') || read('msgid')
    return text && files.length ? [{ text, files }] : []
  })
}

/** 每个词：界面上哪几句提到它，代码里哪几个文件提到它。原词命中排在别的叫法前面；同一件事的几个词并成一行。 */
export function lookup(words, ui, code) {
  const groups = new Map()
  for (const term of words) {
    const same = ALIASES.findIndex((group) => spellings(term).includes(group[0]))
    const key = same < 0 ? term : same
    groups.set(key, [...new Set([...(groups.get(key) ?? []), term])])
  }
  return [...groups.values()].map((asked) => {
    const exact = asked.map((name) => name.toLowerCase())
    const names = [...new Set(asked.flatMap(spellings))].map((name) => name.toLowerCase())
    const rank = (text) => {
      const low = text.toLowerCase()
      return exact.some((name) => low.includes(name)) ? 0 : names.some((name) => low.includes(name)) ? 1 : 2
    }
    const shown = ui
      .filter((item) => rank(item.text) < 2)
      .sort((a, b) => rank(a.text) - rank(b.text) || a.text.length - b.text.length)
    const files = new Map()
    for (const { file, text } of code) {
      if (rank(text) === 2) continue
      // 文件名里就有这个词，多半是正主
      const own = names.some((name) => file.toLowerCase().includes(name)) ? 1000 : 0
      files.set(file, (files.get(file) ?? own) + 1)
    }
    const text = [...shown.map((item) => item.text), ...code.map((item) => item.text)].join('\n').toLowerCase()
    return {
      term: asked.join('、'),
      // 仓库里真有的叫法：票文是外面的人写的，回显时只用这个
      own: names
        .filter((name) => text.includes(name))
        .slice(0, 2)
        .join('、'),
      shown,
      files: [...files].sort((a, b) => b[1] - a[1]).map(([file]) => file),
    }
  })
}

/** 功能表里写了的先答：状态、限制、代码在哪。整个功能名原样写在任务里也算（查词最长 8 个字，长名字会被滤掉）。 */
function known(asked, words, cwd) {
  const table = join(cwd, 'docs/product/features.md')
  if (!existsSync(table)) return []
  const names = [...new Set(words.flatMap(spellings))].map((name) => name.toLowerCase())
  return readFileSync(table, 'utf8')
    .split('\n')
    .flatMap((line) => {
      const [, name, state, ui, code, , , limit] = line.split(/(?<!\\)\|/).map((cell) => cell.trim())
      if (!code || name === '功能' || name.startsWith('---')) return []
      const row = `${name} ${ui} ${limit}`.toLowerCase()
      if (!asked.includes(name) && !names.some((word) => row.includes(word))) return []
      const answer = `- 功能表「${name}」：${state}${limit === '—' ? '' : `（${limit}）`}${code === '—' ? '' : ` ${code}`}`
      return [{ row, line: answer }]
    })
}

const clip = (text) => (text.length > 26 ? `${text.slice(0, 26)}…` : text)

/** 只有手工输入的词可以原样回显。票文和分支名只参与匹配。 */
export function existing(text, cwd = '.', also = process.env.KV_ALSO_REPOS, manual = text) {
  const words = terms(text)
  const typed = new Set(terms(manual))
  const abbreviation = manual.trim()
  if (!typed.size && /^[A-Z]{2,3}$/.test(abbreviation)) {
    words.unshift(abbreviation)
    typed.add(abbreviation)
  }
  const answered = known(text, words, cwd)
  if (!words.length && !answered.length) return ''
  const ui = git(cwd, 'ls-files', '*/locales/zh-CN.po')
    .split('\n')
    .filter((file) => file && existsSync(join(cwd, file)))
    .flatMap((file) => messages(readFileSync(join(cwd, file), 'utf8')))
  const patterns = [...new Set(words.flatMap(spellings))].flatMap((name) => ['-e', name])
  const grep = (root, label, ...dirs) =>
    git(
      root,
      'grep',
      '-IiF',
      '--no-color',
      '-n',
      ...patterns,
      '--',
      ...dirs,
      ':!*.po',
      ...['*.test.*', '*.spec.*', '*.fixture.*', '*/fixtures/*', '*/__tests__/*', '*/test/*'].map(
        (path) => `:!${path}`,
      ),
      ':!*.json',
      ':!*.md',
    )
      .split('\n')
      .flatMap((line) => {
        const [, file, body] = line.match(/^([^:]+):\d+:(.*)$/) ?? []
        return file ? [{ file: label + file, text: body }] : []
      })
  const code = grep(cwd, '', 'src', 'packages')
  // 引擎等兄弟仓库只在本机指定时才查，找不到不影响开工。
  for (const root of also?.split(';').filter(existsSync) ?? []) code.push(...grep(root, `${root}: `, '.'))
  const found = lookup(words, ui, code)
  const lines = answered.map(({ line }) => line)
  const missing = []
  for (const { term: asked, own, shown, files } of found) {
    const term =
      asked
        .split('、')
        .filter((word) => typed.has(word))
        .join('、') || own
    // 功能表已经答了的，不再用关键词说一遍「没有」
    const told = answered.some(({ row }) => asked.split('、').some((word) => row.includes(word.toLowerCase())))
    const seen = new Set()
    const picks = shown.filter((item) => !seen.has(item.files[0]) && seen.add(item.files[0])).slice(0, 3)
    const rest = files.filter((file) => !shown.some((item) => item.files.includes(file))).slice(0, 2)
    const screen = picks.map((item) => `「${clip(item.text)}」${item.files[0]}`).join('；')
    if (picks.length) lines.push(`- ${term}：界面上已有 ${screen}${rest.length ? `。代码另见 ${rest.join('、')}` : ''}`)
    else if (told) continue
    else if (rest.length) lines.push(`- ${term}：界面文字里没搜到，代码里有 ${rest.join('、')}`)
    else if (term) missing.push(term)
  }
  if (!lines.length && !missing.length) return ''
  return [
    '已经有了吗 · 先复跑已有脚本，能用就接着改，不重写。词对上不等于能用，对照表写「没有」也可能过期。',
    ...lines,
    ...(missing.length ? [`- 没查到：${missing.join('、')}。换个叫法再查：pnpm decisions "别的叫法"`] : []),
  ].join('\n')
}
