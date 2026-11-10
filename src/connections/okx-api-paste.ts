// SPDX-License-Identifier: AGPL-3.0-only

// 解析 OKX 建好 API 以后页面上显示的那段文字（#1610）：apikey、secretkey、备注名、权限。口令（Passphrase）OKX 不显示，不在这里。
// 样本：用户 2026-11-06 原样贴过的中文界面文字（`apikey = "…" secretkey = "…" IP = "" 备注名 = "…" 权限 = "读取/交易"`）。
// 英文界面的字段名（API key name、Permissions 等）2026-11-06 上网查 OKX 帮助页没读到原文，待核对：这里同时认几种常见写法，
// 认错了的后果是「解析不了，提示手填」，不会填错值。
// 纯函数：不存、不写日志；调用方拿到值填进输入框就丢掉原文。

export type OkxApiPaste = {
  apiKey: string
  apiSecret: string
  /** 备注名（API key name）；没有或为空是 undefined。 */
  remark: string | undefined
  /** 权限里带「提现」：泄露后能把钱转走，要提醒用户关掉。 */
  canWithdraw: boolean
  /** 权限里带「交易」：没有它这把密钥只能看，不能下单（#407）。粘贴的文字里没有权限行是 null：不知道，不下结论，验证后按服务读到的权限再说。 */
  canTrade: boolean | null
}

type Field = 'apiKey' | 'apiSecret' | 'remark' | 'permissions' | 'ip'

// 字段名；长的写前面，免得 `api key name` 被当成 `api key`。英文写法待核对。
const LABELS: readonly (readonly [Field, RegExp])[] = [
  ['remark', /api[ _-]?key[ _-]?name/],
  ['remark', /备注名/],
  ['remark', /备注/],
  ['remark', /remarks?/],
  ['remark', /label/],
  ['apiKey', /api[ _-]?key/],
  ['apiSecret', /secret[ _-]?key/],
  ['apiSecret', /api[ _-]?secret/],
  ['apiSecret', /secret/],
  ['permissions', /权限/],
  ['permissions', /permissions?/],
  ['ip', /ip(?: address)?(?: whitelist)?/],
]
// 字段名（不分大小写）前面是开头、空白、标点或引号（值里偶然出现的 `ip=` 之类不算）；后面是 = 或冒号（含全角）。
const LABEL = new RegExp(
  `${/(?<![^\s,;，；"'“”])/.source}(${LABELS.map(([, pattern]) => `(${pattern.source})`).join('|')})${/\s*[=:：]/.source}`,
  'giu',
)
const QUOTES = /^["'“”‘’]+|["'“”‘’,;，；]+$/gu

function fieldOf(match: RegExpExecArray): Field {
  // 第 1 组是整体，之后每个字段名一组，按 LABELS 的次序。
  const index = match.slice(2).findIndex((group) => group !== undefined)
  return LABELS[index]![0]
}

/** 解析整段文字；认不出 apikey 与 secretkey 就返回 null（调用方提示「解析不了」，三个框照旧手填）。 */
export function parseOkxApiPaste(text: string): OkxApiPaste | null {
  const found: Partial<Record<Field, string>> = {}
  const hits = [...text.matchAll(LABEL)]
  hits.forEach((hit, i) => {
    const field = fieldOf(hit)
    const end = hits[i + 1]?.index ?? text.length
    const value = text
      .slice(hit.index + hit[0].length, end)
      .trim()
      .replace(QUOTES, '')
      .trim()
    // 同一个字段出现两次，认第一次。
    if (found[field] === undefined) found[field] = value
  })
  const { apiKey, apiSecret } = found
  // Key 与 Secret 里不会有空白；有就是认错了边界。
  if (!apiKey || !apiSecret || /\s/u.test(apiKey) || /\s/u.test(apiSecret)) return null
  return {
    apiKey,
    apiSecret,
    remark: found.remark ? found.remark : undefined,
    canWithdraw: /提现|withdraw/iu.test(found.permissions ?? ''),
    canTrade: found.permissions === undefined ? null : /交易|trade/iu.test(found.permissions),
  }
}
