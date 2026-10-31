// SPDX-License-Identifier: AGPL-3.0-only
import { i18n, type MessageDescriptor } from '@lingui/core'
import { catalogs } from './i18n'
import { SOURCE_LOCALE } from './locale'

// 功能名字（指标、画图工具、面板、快捷键，#1505，规格 #1460）的辅助。名字的 id 是显式的（study.<id>.title 这类），
// 目录里的写法归 .po；这里只管「同一个名字在别的语言里怎么写」，给搜索当别名：用中文界面的人敲 volume profile、用英文界面的人敲「成交量」都该搜得到。

/** 描述符的中文源文（搜索别名用）：开发构建里带着 message；正式构建宏会去掉它，就从 zh-CN 目录按 id 取。 */
export function sourceText(descriptor: MessageDescriptor): string {
  return descriptor.message ?? catalogs.textIn(SOURCE_LOCALE, descriptor.id ?? '') ?? ''
}

/** 别的语言里的写法：英文（目录加载过才有，见 catalogs.load）和 zh-CN 源文；去掉与当前显示相同的和空的。 */
export function otherNames(id: string): string[] {
  const shown = i18n._(id)
  const out: string[] = []
  for (const locale of ['en', SOURCE_LOCALE]) {
    const text = catalogs.textIn(locale, id)
    if (text && text !== shown && !out.includes(text)) out.push(text)
  }
  return out
}
