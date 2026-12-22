// SPDX-License-Identifier: AGPL-3.0-only
import { isCnVenue, parseSymbolRef } from '@katanaview/market/catalog'
import type { MarketScope } from '../../catalog'

// 品种检索的市场语境（#2235）：A 股语境里检索入口换成「沪 / 深 / 北 / 指数 / ETF」，不再摆计价货币与永续这类加密货币的筛选。
// 照通达信：键盘精灵面向的就是当前看的那个市场。怎么判：
// 1. 面板当前的品种（联动组里共用，换品种时先看它）：沪深北的品种是 A 股语境，别的市场的品种不是；
// 2. 还没有品种（空图、往自选里加）：看工作区自己选的市场（工作区快捷菜单里那个「市场」，#2168），选了 A 股就是 A 股语境。

export type SearchMarket = 'cn' | 'general'

export function searchMarket(symbol: string | null | undefined, workspaceMarket: MarketScope): SearchMarket {
  if (symbol) {
    const venue = parseSymbolRef(symbol).venue
    // 场所认不出来（不是「代码.场所」）不当成 A 股，也不拿工作区的市场硬猜：落回通用的。
    return venue && isCnVenue(venue.id) ? 'cn' : 'general'
  }
  return workspaceMarket === 'cn' ? 'cn' : 'general'
}
