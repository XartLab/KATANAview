// SPDX-License-Identifier: AGPL-3.0-only
// 机械冲突的解法（#1346）：纯函数，不碰 git 与文件系统，单测在 resolvers.test.ts。
// 原则（issue #1346）：只解「谁都能看出来怎么解」的三类，其余一律不碰；拿不准宁可停下来列出。

// ---- .po：两边条目取并集 ----

/** 把 .po 拆成块（空行分隔），每块是一条消息（第一块是文件头）。 */
function poBlocks(text) {
  return text.replace(/\n+$/, '').split(/\n\n+/)
}

/** 条目的身份：msgctxt、msgid、msgid_plural 那几行（含续行）。注释行（来源、提示）不算。 */
function poKey(block) {
  const lines = []
  let inKey = false
  for (const line of block.split('\n')) {
    if (/^(?:msgctxt|msgid|msgid_plural)(?:\s|$)/.test(line)) {
      lines.push(line)
      inKey = true
    } else if (line.startsWith('msgstr')) inKey = false
    else if (inKey && line.startsWith('"')) lines.push(line)
  }
  return lines.join('\n')
}

/** 条目的译文：从第一行 msgstr 到块尾。 */
function poTranslation(block) {
  const lines = block.split('\n')
  const at = lines.findIndex((line) => line.startsWith('msgstr'))
  return at < 0 ? '' : lines.slice(at).join('\n')
}

function poMap(text) {
  const map = new Map()
  for (const block of poBlocks(text)) map.set(poKey(block), block)
  return map
}

/**
 * 三方合并两份 .po（取并集）。
 * - 只有一边有的条目，都留着（没人用的由后面的 `lingui extract --clean` 去掉）。
 * - 两边都有、译文一样：取这一条。只有一边改过（跟 base 比）：取改过的那边。
 * - 两边都改成不同的译文，或没有 base 可比：取分支（ours）这一边，并记进 conflicts 让输出列出来。
 * - 文件头取分支的；条目顺序先 main 的、再分支独有的（排序交给 extract）。
 * @param {string} base 共同祖先的内容，没有就传空串
 * @param {string} ours 分支这一边
 * @param {string} theirs 被合进来的（main）这一边
 * @returns {{ text: string, conflicts: { msgid: string, ours: string, theirs: string }[] }}
 */
export function mergePo(base, ours, theirs) {
  const baseMap = poMap(base)
  const ourMap = poMap(ours)
  const theirMap = poMap(theirs)
  const headerKey = poKey(poBlocks(ours)[0])
  const blocks = [ourMap.get(headerKey)]
  const conflicts = []
  const keys = [...theirMap.keys(), ...[...ourMap.keys()].filter((key) => !theirMap.has(key))]
  for (const key of keys) {
    if (key === headerKey) continue
    const o = ourMap.get(key)
    const t = theirMap.get(key)
    if (o === undefined || t === undefined) {
      blocks.push(o ?? t)
      continue
    }
    const ot = poTranslation(o)
    const tt = poTranslation(t)
    if (ot === tt) {
      blocks.push(t)
      continue
    }
    const b = baseMap.get(key)
    const bt = b === undefined ? undefined : poTranslation(b)
    if (bt !== undefined && ot === bt) blocks.push(t)
    else if (bt !== undefined && tt === bt) blocks.push(o)
    else {
      blocks.push(o)
      conflicts.push({ msgid: key.replaceAll('\n', ' '), ours: ot, theirs: tt })
    }
  }
  return { text: `${blocks.join('\n\n')}\n`, conflicts }
}

// ---- docs/parity：统计表取 main 的 ----

const isTableOrBlank = (line) => line.trim() === '' || line.trim().startsWith('|')

/** 两边的行逐格比较：格子相同，或两格都是纯数字（可带 ** 加粗）。行数必须相同。 */
function differsOnlyInNumbers(ours, theirs) {
  if (ours.length !== theirs.length) return false
  const num = /^\*{0,2}\d+\*{0,2}$/
  return ours.every((line, i) => {
    const a = line.split('|').map((cell) => cell.trim())
    const b = theirs[i].split('|').map((cell) => cell.trim())
    return a.length === b.length && a.every((cell, j) => cell === b[j] || (num.test(cell) && num.test(b[j])))
  })
}

/**
 * 解对齐表（docs/parity/*.md）里统计表的冲突，取 main（theirs）那一边（统计由 main 上的 parity-stats.yml 重算，
 * AGENTS.md「对齐表只改行」）。能解的：
 * - 各份表 `## 统计` 一节里的表格；README 开头（第一个 `##` 之前）的总表。
 * - README `## 工作包` 表里只有数字格不同的行（缺口行与各表计数；改了 issue、名称、建议文字的行不碰）。
 * 其余冲突（表正文的行等）原样保留标记，交给人。
 * @param {string} text 带冲突标记的文件内容
 * @param {string} file 文件名（只看是不是 README.md）
 * @returns {{ text: string, resolved: number, remaining: number }}
 */
export function resolveParityConflicts(text, file) {
  const isReadme = /(?:^|\/)README\.md$/.test(file)
  const lines = text.split('\n')
  const out = []
  let heading = ''
  let resolved = 0
  let remaining = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.startsWith('<<<<<<< ')) {
      if (line.startsWith('## ')) heading = line
      out.push(line)
      continue
    }
    let end = i + 1
    while (end < lines.length && !lines[end].startsWith('>>>>>>> ')) end++
    if (end >= lines.length) {
      out.push(...lines.slice(i))
      remaining++
      break
    }
    const raw = lines.slice(i, end + 1)
    const mid = raw.findIndex((l) => l === '=======')
    const baseAt = raw.findIndex((l) => l.startsWith('||||||| '))
    const ours = raw.slice(1, baseAt >= 0 ? baseAt : mid)
    const theirs = raw.slice(mid + 1, raw.length - 1)
    const tableOnly = [...ours, ...theirs].every(isTableOrBlank)
    const inStats = heading === '## 统计' || (isReadme && heading === '')
    const packages = isReadme && heading === '## 工作包' && differsOnlyInNumbers(ours, theirs)
    if (mid > 0 && tableOnly && (inStats || packages)) {
      out.push(...theirs)
      resolved++
    } else {
      out.push(...raw)
      remaining++
    }
    i = end
  }
  return { text: out.join('\n'), resolved, remaining }
}

// ---- .changes/unreleased：片段撞名 ----

/**
 * 给撞名的片段找一个不撞的新名字：changie 的文件名是 `<项目>-<类型>-<日期>-<时间>.yaml`，时间每次加一秒直到不撞。
 * 不是这个格式的名字，在扩展名前加 `-2`、`-3`。
 * @param {string} name 原文件名（不含目录）
 * @param {Set<string>} taken 目录里已有的文件名
 */
export function freeFragmentName(name, taken) {
  const m = /^(.*-)(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(\.ya?ml)$/.exec(name)
  if (m) {
    const [, prefix, y, mo, d, h, mi, s, ext] = m
    const t = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)
    for (let n = 1; n < 3600; n++) {
      const x = new Date(t + n * 1000).toISOString()
      const next = `${prefix}${x.slice(0, 4)}${x.slice(5, 7)}${x.slice(8, 10)}-${x.slice(11, 13)}${x.slice(14, 16)}${x.slice(17, 19)}${ext}`
      if (!taken.has(next)) return next
    }
  }
  const dot = name.lastIndexOf('.')
  const stem = dot < 0 ? name : name.slice(0, dot)
  const ext = dot < 0 ? '' : name.slice(dot)
  for (let n = 2; ; n++) {
    const next = `${stem}-${n}${ext}`
    if (!taken.has(next)) return next
  }
}
