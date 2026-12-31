// SPDX-License-Identifier: AGPL-3.0-only
// 图表、订单簿、DOM、新增减少图的颜色设置：'' 是跟主题走。以前出厂时写死进存档的那几个值也按跟主题走，
// 不然存过工作区的人换了默认主题还是旧颜色。
const RETIRED: Readonly<Record<string, string>> = {
  background: '#0f0f0f',
  upBody: '#dbdbdb',
  downBody: '#de8567',
  bidColor: '#de8567',
  askColor: '#dbdbdb',
  bidBarColor: '#de8567',
  askBarColor: '#dbdbdb',
  deltaUpColor: '#de8567',
  deltaDownColor: '#dbdbdb',
  buyAccent: '#de8567',
  sellAccent: '#dbdbdb',
}

export function followTheme<T extends Readonly<Record<string, unknown>>>(settings: T): T {
  const next: Record<string, unknown> = { ...settings }
  for (const [key, value] of Object.entries(RETIRED)) if (next[key] === value) next[key] = ''
  return next as T
}
