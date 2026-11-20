// SPDX-License-Identifier: AGPL-3.0-only

/** 写剪贴板；不在安全上下文里（没有 navigator.clipboard）回 false，调用方如实说没复制上。 */
export async function copyText(text: string): Promise<boolean> {
  if (!navigator.clipboard) return false
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** 下载成 .md 文件（浏览器的 Blob 加 a[download]，不经服务）。 */
export function downloadMarkdown(text: string, name: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}
