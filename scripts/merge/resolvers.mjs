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

/** 一份 .po 里「条目身份 → 从 msgstr 起的译文」，跳过文件头、留空的和带复数形式的。 */
function poTranslations(text) {
  const map = new Map()
  for (const block of poBlocks(text).slice(1)) {
    const translation = poTranslation(block)
    if (translation === '' || translation === 'msgstr ""' || translation.startsWith('msgstr[')) continue
    map.set(poKey(block), translation)
  }
  return map
}

/**
 * 两边相对共同祖先改过的译文：key → 合并后该有的译文。两边都改成不同的，取分支（ours）这一边，同 mergePo。
 * 为什么要单独算：文案目录按面板拆开后（#1320），同一条文案会出现在好几份目录里，`lingui extract --clean` 搬动条目时留下哪份的译文看文件顺序；
 * 一边改过的译文要在所有份里都改，不能只改合并的那一份。
 */
export function changedTranslations(base, ours, theirs) {
  const b = poTranslations(base)
  const out = new Map()
  for (const side of [poTranslations(theirs), poTranslations(ours)]) {
    for (const [key, translation] of side) {
      const before = b.get(key)
      if (before !== undefined && translation !== before) out.set(key, translation)
    }
  }
  return out
}

/** 把 translations 里的译文写进 text 里同一条的条目（已经一样的不动）。返回新文本和改了几条。 */
export function applyTranslations(text, translations) {
  let changed = 0
  const blocks = poBlocks(text).map((block, index) => {
    if (index === 0) return block
    const translation = translations.get(poKey(block))
    if (translation === undefined || translation === poTranslation(block)) return block
    changed += 1
    const lines = block.split('\n')
    return [
      ...lines.slice(
        0,
        lines.findIndex((line) => line.startsWith('msgstr')),
      ),
      translation,
    ].join('\n')
  })
  return { text: `${blocks.join('\n\n')}\n`, changed }
}

/**
 * 收集一批 .po 里写了译文的条目：Map<条目身份, 从 msgstr 起的译文>。同一条出现多次时先到的算数；留空的和带复数形式的不收。
 * 文案目录按面板拆开（#1320）后，一个旧版式分支合进 main，它新加的条目还躺在旧的大目录里，`lingui extract --clean` 把它们搬进各面板的目录时
 * 译文留空；所以 extract 前先收一遍，extract 后用 fillTranslations 填回去。
 * @param {string[]} texts 同一种语言的各份 .po 的内容
 */
export function collectTranslations(texts) {
  const out = new Map()
  for (const text of texts) {
    for (const block of poBlocks(text).slice(1)) {
      const translation = poTranslation(block)
      if (translation === '' || translation === 'msgstr ""' || translation.startsWith('msgstr[')) continue
      const key = poKey(block)
      if (!out.has(key)) out.set(key, translation)
    }
  }
  return out
}

/** 把 collectTranslations 收来的译文填进 text 里 msgstr 留空的条目（别的条目不动）。返回新文本和填了几条。 */
export function fillTranslations(text, translations) {
  let filled = 0
  const blocks = poBlocks(text).map((block, index) => {
    if (index === 0 || poTranslation(block) !== 'msgstr ""') return block
    const translation = translations.get(poKey(block))
    if (translation === undefined) return block
    filled += 1
    const lines = block.split('\n')
    return [
      ...lines.slice(
        0,
        lines.findIndex((line) => line.startsWith('msgstr')),
      ),
      translation,
    ].join('\n')
  })
  return { text: `${blocks.join('\n\n')}\n`, filled }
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

// ---- 表格行按编号三方合并（对齐表、ADR 索引）----

const collator = new Intl.Collator('en', { numeric: true })

/** 表格行的第一格（对齐表的编号：`1`、`W01`、`D12`）。不是表格行返回 null。 */
function firstCell(line) {
  if (!line.startsWith('|')) return null
  const cell = line.split('|')[1]
  return cell === undefined ? null : cell.trim()
}

/** ADR 索引的编号：第一格 `[0041](./0041-x.md)`。表头、分隔行不是编号，返回 null（含这些行的冲突块不碰）。 */
function adrKey(line) {
  const m = /^\|\s*\[(\d{4})\]/.exec(line)
  return m ? m[1] : null
}

/** 一份文本里的表格行：键 = 所在小节的标题 + 第一格（对齐表的编号在每一节里重新编，不能只看第一格）。 */
function scopedRows(text, keyOf) {
  const rows = new Map()
  const dup = new Set()
  let heading = ''
  let fence = false
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) fence = !fence
    if (fence) continue
    if (/^#{1,6} /.test(line)) heading = line
    const key = keyOf(line)
    if (key === null) continue
    const scoped = `${heading}\0${key}`
    if (rows.has(scoped)) dup.add(scoped)
    rows.set(scoped, line)
  }
  return { rows, dup }
}

const sameLine = (a, b) => a?.trimEnd() === b?.trimEnd()

/**
 * 冲突块里的表格行，按编号做三方合并（共同祖先 base、分支 ours、main theirs）。
 * - 两边各改了不同的行都留；只有一边改过（跟 base 比）的取改过的（含删除）；
 * - 同一行两边改得不一样（含一边删一边改、没有 base 时两边写的不同）才是真冲突：只把那一行包成冲突标记，其余照合。
 * - 顺序：ours 的顺序为底，main 新增的行放在它在 main 里前一行的后面；前一行已经不在了，放到这一块的末尾并记进 notes。
 *   `sort` 为 true（ADR 索引）时按编号排；否则两边各自已按编号升序时，合出来的也按编号排。
 * 只处理整块都是表格行的冲突块；块里有别的文字、编号缺失或重复、base 里同一节有重复编号的，原样留着。
 * @param {string} text 带冲突标记的文件内容
 * @param {string} baseText 共同祖先的内容，没有就传空串
 * @param {{ keyOf?: (line: string) => string | null, sort?: boolean }} [options]
 * @returns {{ text: string, resolved: number, remaining: number, conflictKeys: string[], notes: string[] }}
 */
export function resolveRowConflicts(text, baseText, { keyOf = firstCell, sort = false } = {}) {
  const base = scopedRows(baseText, keyOf)
  const lines = text.split('\n')
  const out = []
  const conflictKeys = []
  const notes = []
  let heading = ''
  let fence = false
  let resolved = 0
  let remaining = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.startsWith('<<<<<<< ')) {
      if (line.startsWith('```')) fence = !fence
      if (!fence && /^#{1,6} /.test(line)) heading = line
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
    i = end
    const merged = mid > 0 ? mergeRowBlock({ ours, theirs, base, heading, keyOf, sort, label: raw }) : null
    if (merged === null) {
      out.push(...raw)
      remaining++
      continue
    }
    out.push(...merged.lines)
    notes.push(...merged.notes)
    if (merged.conflictKeys.length > 0) {
      conflictKeys.push(...merged.conflictKeys)
      remaining++
    } else resolved++
  }
  return { text: out.join('\n'), resolved, remaining, conflictKeys, notes }
}

function mergeRowBlock({ ours, theirs, base, heading, keyOf, sort, label }) {
  const index = (rows) => {
    const map = new Map()
    for (const row of rows) {
      const key = keyOf(row)
      if (key === null || map.has(key)) return null
      map.set(key, row)
    }
    return map
  }
  const o = index(ours)
  const t = index(theirs)
  if (!o || !t) return null
  const baseRow = (key) => base.rows.get(`${heading}\0${key}`)
  for (const key of new Set([...o.keys(), ...t.keys()])) if (base.dup.has(`${heading}\0${key}`)) return null

  const notes = []
  const oKeys = [...o.keys()]
  const tKeys = [...t.keys()]
  const ascending = (keys) => keys.every((key, k) => k === 0 || collator.compare(keys[k - 1], key) <= 0)
  let order = [...oKeys]
  if (sort || (ascending(oKeys) && ascending(tKeys))) {
    order = [...new Set([...oKeys, ...tKeys])].sort(collator.compare)
  } else {
    for (let k = 0; k < tKeys.length; k++) {
      if (o.has(tKeys[k])) continue
      // main 新增的行：放在它在 main 里前一行的后面
      let at = 0
      let placed = k === 0
      for (let p = k - 1; p >= 0 && !placed; p--) {
        const found = order.indexOf(tKeys[p])
        if (found >= 0) {
          at = found + 1
          placed = true
        }
      }
      if (!placed) {
        at = order.length
        notes.push(`${tKeys[k]}：找不到插入位置，放到了这一段表格行的末尾`)
      }
      order.splice(at, 0, tKeys[k])
    }
  }

  const lines = []
  const conflictKeys = []
  for (const key of order) {
    const ov = o.get(key)
    const tv = t.get(key)
    const bv = baseRow(key)
    let pick
    if (sameLine(ov, tv)) pick = ov
    else if (sameLine(ov, bv)) pick = tv
    else if (sameLine(tv, bv)) pick = ov
    else {
      conflictKeys.push(key)
      lines.push(label[0], ...(ov === undefined ? [] : [ov]), '=======', ...(tv === undefined ? [] : [tv]))
      lines.push(label[label.length - 1])
      continue
    }
    if (pick !== undefined) lines.push(pick)
  }
  return { lines, conflictKeys, notes }
}

/** 对齐表（docs/parity/*.md）：表格行按第一格的编号三方合并。统计表先由 resolveParityConflicts 处理。 */
export const resolveParityRows = (text, baseText) => resolveRowConflicts(text, baseText)

/** ADR 索引（docs/architecture/adr/README.md）：表格行按编号取并集、按编号排；同一编号两边写得不一样是真冲突。 */
export const resolveAdrIndex = (text, baseText) => resolveRowConflicts(text, baseText, { keyOf: adrKey, sort: true })

// ---- docs/decisions.md：按 `## ` 节三方合并（#2432）----

/** 拆成开头的说明与一串 `## ` 节（原文，不改空行）；节的键是标题行。有重名的节返回 null。 */
function decisionSections(text) {
  const [intro, ...rest] = text.split(/^(?=## )/m)
  const sections = new Map()
  for (const [k, raw] of rest.entries()) {
    const title = raw.split('\n', 1)[0]
    if (sections.has(title)) return null
    sections.set(title, { raw, last: k === rest.length - 1 })
  }
  return { intro, sections }
}

const sameText = (a, b) => a?.trimEnd() === b?.trimEnd()
/** 三方取值：只有一边改过（跟 base 比）取改过的；两边一样取 main 的；两边改得不一样返回 undefined。 */
const pick3 = (bv, ov, tv) => (sameText(ov, tv) || sameText(ov, bv) ? tv : sameText(tv, bv) ? ov : undefined)

/**
 * 决策记录的三方合并（共同祖先 base、分支 ours、main theirs）。两边常各在开头加一节新决定，git 把它们当成同一处修改。
 * - 以 main 的节序为底；分支新加的节插在它在分支里后一节的前面（都在开头加的，就排在 main 新加的后面）；
 *   两边加了一模一样的只留一份。节的原文照搬，不动空行。
 * - 已有的节、开头的说明：只有一边改了取改过的；两边改得不一样、有一边删了节，是真冲突（返回 text: null，文件留给人）；
 * - 两边新加了同名的节但正文不同，也是真冲突。
 * @returns {{ text: string | null, conflicts: string[] }}
 */
export function resolveDecisions(baseText, oursText, theirsText) {
  const [b, o, t] = [baseText, oursText, theirsText].map(decisionSections)
  if (!b || !o || !t) return { text: null, conflicts: ['有重名的节'] }
  const conflicts = []
  const intro = pick3(b.intro, o.intro, t.intro)
  if (intro === undefined) conflicts.push('开头的说明：两边改得不一样')

  /** @type {{ title: string, raw: string, last: boolean }[]} */
  const out = []
  for (const [title, ts] of t.sections) {
    const os = o.sections.get(title)
    const bs = b.sections.get(title)
    if (bs === undefined) {
      if (os !== undefined && !sameText(os.raw, ts.raw)) conflicts.push(`${title}：两边新加的写得不一样`)
      out.push({ title, ...ts })
    } else if (os === undefined) conflicts.push(`${title}：一边删了`)
    else {
      const raw = pick3(bs.raw, os.raw, ts.raw)
      if (raw === undefined) conflicts.push(`${title}：两边改得不一样`)
      else out.push({ title, raw, last: raw === ts.raw ? ts.last : os.last })
    }
  }
  for (const title of b.sections.keys())
    if (!t.sections.has(title) && o.sections.has(title)) conflicts.push(`${title}：一边删了`)
  if (conflicts.length > 0) return { text: null, conflicts }

  // 分支新加的节：从后往前，插在它在分支里后一节（已在结果里）的前面
  const ours = [...o.sections]
  for (let k = ours.length - 1; k >= 0; k--) {
    const [title, os] = ours[k]
    if (b.sections.has(title) || t.sections.has(title)) continue
    const next = ours.slice(k + 1).find(([n]) => out.some((s) => s.title === n))
    const at = next ? out.findIndex((s) => s.title === next[0]) : out.length
    out.splice(at, 0, { title, ...os })
  }
  // 原来在文件末尾的节挪到了中间：补上与下一节之间的空行；挪到了末尾的：去掉多余的空行
  const parts = out.map((s, k) => {
    if (k === out.length - 1) return s.last ? s.raw : `${s.raw.trimEnd()}\n`
    return s.last && !s.raw.endsWith('\n\n') ? `${s.raw}\n` : s.raw
  })
  return { text: intro + parts.join(''), conflicts }
}

// ---- .github/ 与 scripts/ci/：取 main 的 ----

/** 基础设施只有一个主人（#1322）：功能 PR 不该改这两处，冲突时取 main 的。 */
export const isInfraPath = (file) => file.startsWith('.github/') || file.startsWith('scripts/ci/')
