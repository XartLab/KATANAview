// SPDX-License-Identifier: AGPL-3.0-only

// A 股代码的写法归一（#2773，TSP H02）：用户、模型、上游各写各的（600519、sh600519、SH600519、600519.SH、600519.XSHG），
// 一律换成本仓库的品种 id「代码.场所」（600519.XSHG，场所是 MIC：XSHG 沪、XSHE 深、BJSE 北，见 catalog.ts 的 CN_VENUES）。纯函数。
// 只有 6 位代码时按首几位认交易所（通行的代码段；沪深的官方区间表出处见 rules.ts 的 boardOf，北交所旧代码段 43/83/87/88 与 920 段
// 的切换见同处，2025-10-09 起新代码一律 920）：
// - 6 开头（主板 600/601/603/605、科创 688/689）、5 开头（沪市基金 51/56/58）、900（沪 B）→ 沪；
// - 0、3 开头（主板 000–004、创业板 300/301）、159（深市基金）、200（深 B）→ 深；
// - 4、8 开头（北交所旧代码）、920 → 北。
// 000001 这种沪深都有的（上证指数 / 平安银行）按股票认成深市；要指数写 000001.SH。旧代码不换算成 920 段（对应关系没有拿到官方表，不猜）。
// 跟自选导入的 src/panels/watchlist/import-codes.ts 不是一份：那边是逐项校验用户的文件（认不出要说为什么），这边是宽松地比对表里的格子。

const VENUE_WORD: Readonly<Record<string, string>> = {
  SH: 'XSHG',
  SS: 'XSHG',
  XSHG: 'XSHG',
  SZ: 'XSHE',
  XSHE: 'XSHE',
  BJ: 'BJSE',
  BJSE: 'BJSE',
}

/** 6 位代码按代码段认交易所；认不出是 null。 */
function cnVenueOfCode(code: string): string | null {
  if (!/^\d{6}$/.test(code)) return null
  if (/^(6|5[168]|900)/.test(code)) return 'XSHG'
  if (/^(0|3|159|200)/.test(code)) return 'XSHE'
  if (/^(4|8|920)/.test(code)) return 'BJSE'
  return null
}

/** 一段文字认成 A 股品种 id（600519.XSHG）；不是 A 股代码的写法返回 null。大小写、前后空白不分。 */
export function cnRefOf(text: string): string | null {
  const upper = text.trim().toUpperCase()
  let match = /^(SH|SZ|BJ)[.:]?(\d{6})$/.exec(upper)
  if (match) return `${match[2]}.${VENUE_WORD[match[1]]}`
  match = /^(\d{6})\.(SH|SS|SZ|BJ|XSHG|XSHE|BJSE)$/.exec(upper)
  if (match) return `${match[1]}.${VENUE_WORD[match[2]]}`
  const venue = cnVenueOfCode(upper)
  return venue ? `${upper}.${venue}` : null
}
