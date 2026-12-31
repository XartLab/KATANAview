// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm i18n:extract`（#1568）：lingui extract --clean，并把它搬动条目时丢掉的译文补回来。
// 文案目录按面板拆开后（#1320），extract 会把条目从一份目录搬进另一份（旧版式分支合进来的新条目、源码挪了位置），
// 搬过去的条目 msgstr 是空的。所以跑之前先从所有份目录收「条目身份（msgctxt + msgid）→ 非空译文」，跑完把空条目补上。
// 谁来跑都一样（人手动、merge:main、CI），不靠调用方记得补。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectTranslations, fillTranslations } from './merge/resolvers.mjs'
import { sh } from './merge/git.mjs'

export const LINGUI_EXTRACT = 'pnpm exec lingui extract --clean --overwrite'

/** 文案目录按面板拆成多份（#1320）：src 下任何一层的 locales/<语言>.po 都认。 */
export const PO = /^src\/(?:[^/]+\/)*locales\/[^/]+\.po$/

/** src 下所有 locales/<语言>.po（相对 cwd），按语言分组：{ 'en.po': ['src/i18n/locales/en.po', ...], ... }。 */
export function poFilesByLocale(cwd) {
  const groups = {}
  for (const path of readdirSync(join(cwd, 'src'), { recursive: true, encoding: 'utf8' })) {
    const file = `src/${path.replaceAll('\\', '/')}`
    if (PO.test(file)) (groups[file.slice(file.lastIndexOf('/') + 1)] ??= []).push(file)
  }
  return groups
}

/** 工作区里所有 .po 已有的译文，按语言分开收。 */
function collectPoTranslations(cwd) {
  const out = {}
  for (const [locale, files] of Object.entries(poFilesByLocale(cwd)))
    out[locale] = collectTranslations(files.map((file) => readFileSync(join(cwd, file), 'utf8')))
  return out
}

/** 把收来的译文填回留空的条目，返回填了几条。 */
function fillPoTranslations(cwd, carried) {
  let total = 0
  for (const [locale, files] of Object.entries(poFilesByLocale(cwd))) {
    for (const file of files) {
      const before = readFileSync(join(cwd, file), 'utf8')
      const { text, filled } = fillTranslations(before, carried[locale] ?? new Map())
      if (filled > 0) writeFileSync(join(cwd, file), text)
      total += filled
    }
  }
  return total
}

/**
 * 跑 extract 命令并补回搬动时丢的译文。成功返回填了几条，命令失败返回 -1。
 * @param {string} cwd
 * @param {string} [command] 默认 lingui extract --clean（测试和 merge:main 可换）
 * @param {(line: string) => void} [log]
 */
export function extractCarrying(cwd, command = LINGUI_EXTRACT, log = () => {}) {
  const carried = collectPoTranslations(cwd)
  log(`跑 ${command} ...`)
  if (sh(cwd, command) !== 0) return -1
  const filled = fillPoTranslations(cwd, carried)
  if (filled > 0) log(`extract 搬动了条目：${filled} 条译文填回新位置。`)
  return filled
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(extractCarrying(process.cwd(), LINGUI_EXTRACT, (s) => console.log(s)) < 0 ? 1 : 0)
}
