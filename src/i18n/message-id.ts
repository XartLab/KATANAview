// SPDX-License-Identifier: AGPL-3.0-only

// Lingui 给每条文案的 id：构建时宏把源文（带上下文）哈希成 6 个字符，目录（.po 编译后）和 i18n._ 查的都是这个哈希；
// 只有显式写了 id 的文案（`study.rsi.title` 这类）id 就是它自己。用户层、扩展包层按「最终的 id」查，
// 所以拿「源文」当键的来源（.po 的 msgid、翻译页）要先换成 id，用这个函数。
// 算法同 @lingui/message-utils 的 generateMessageId（6.9.0，2026-10-30 读自其源码）：sha256(源文 + U+001F + 上下文)，
// base64url 去掉填充取前 6 位。该包是 @lingui/core 的间接依赖，应用里不直接引；这里用浏览器和 Node 都有的 WebCrypto，
// 是异步的（需要安全上下文：https、localhost、桌面壳都满足）。message-id.test.ts 对着真实目录验证两边算出来一样。

const UNIT_SEPARATOR = '\u001F'

export async function messageId(message: string, context = ''): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message + UNIT_SEPARATOR + context))
  const base64 = btoa(String.fromCharCode(...new Uint8Array(digest)))
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 6)
}
