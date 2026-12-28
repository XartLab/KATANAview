// SPDX-License-Identifier: AGPL-3.0-only
import { parsePo } from './po-file'

const files = import.meta.glob<string>('../**/locales/en.po', { query: '?raw', import: 'default', eager: true })

/** 把几份 en.po 合起来，找出最终没译的条目。同一条出现在几份里时后面的盖前面的，次序同 builtin-catalogs.ts 的合并。 */
export function findUntranslated(texts: Readonly<Record<string, string>>): ReadonlySet<string> {
  const missing = new Set<string>()
  for (const path of Object.keys(texts).sort())
    for (const { msgctxt, msgid, msgstr } of parsePo(texts[path]!).entries) {
      // 带上下文的是另一条文案，不混进来。
      if (msgctxt !== null) continue
      if (msgstr === '') missing.add(msgid)
      else missing.delete(msgid)
    }
  return missing
}

/** 应用里最终没译的条目（msgid）。空的 msgstr 经构建编译后会补上中文源文，从编译结果里看不出空，所以读原文件。 */
export const UNTRANSLATED = findUntranslated(files)
