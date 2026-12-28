// SPDX-License-Identifier: AGPL-3.0-only
import { parsePo } from './po-file'

const files = import.meta.glob<string>('../**/locales/en.po', { query: '?raw', import: 'default', eager: true })

/** 各份 en.po 里还没译的条目（msgid）。空的 msgstr 经构建编译后会补上中文源文，从编译结果里看不出空，所以读原文件。 */
export const UNTRANSLATED: ReadonlySet<string> = new Set(
  Object.values(files)
    .flatMap((text) => parsePo(text).entries)
    .filter((entry) => entry.msgstr === '')
    .map((entry) => entry.msgid),
)
