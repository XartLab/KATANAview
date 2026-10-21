// SPDX-License-Identifier: AGPL-3.0-only
// 面板导出的文件（CSV 这类）在浏览器里下载。

/** 下载一段文字；CSV 前面加 BOM，Excel 打开时中文不乱码。 */
export function downloadText(text: string, name: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob(type.startsWith('text/csv') ? ['﻿', text] : [text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
