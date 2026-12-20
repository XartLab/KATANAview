// SPDX-License-Identifier: AGPL-3.0-only

// 表格件的复制与下载（RPS 强度、每日数据汇总共用）：只在用户点了之后调。

/** 写剪贴板；不在安全上下文里（没有 navigator.clipboard）或被拒回 false，如实说没复制上。 */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** 把一段文字存成文件（浏览器的下载）。type 默认 CSV。 */
export function download(text: string, name: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}
