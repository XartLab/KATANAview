// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { serviceSources } from '../../../connections/sources/service-sources'
import { translateText } from '../../../i18n/translate-message'

// 数据集提供方编号（origin.provider、表的 source.provider）对应的界面名：看板格子的来源行（analysis/tile-source.ts）
// 与会话回答下的数据口径（alice-session/DataBasis.tsx，#2773）共用这一份，不各写一份映射。
// 只登记本机服务里标准 A 股数据集用到的几家；没登记的原样写编号。

const PROVIDERS: Record<string, ReturnType<typeof msg>> = {
  eastmoney: msg`东方财富`,
  ths: msg`同花顺`,
  tencent: msg`腾讯`,
  sina: msg`新浪`,
  sim: msg`模拟行情`,
}

/** 本机服务给按配置接的数据源写的 scope（服务的 custom/sources.ts）。 */
const CONFIGURED_SCOPE = 'Configured data source'

/**
 * 提供方的界面名：登记过的几家按名字写；按配置接的数据源写「<连接名>（按配置接，非官方）」（#3034 定的来源写法，
 * 提供方编号就是连接的 id）；别的退回编号。
 */
export function providerName(i18n: I18n, id: string): string {
  if (PROVIDERS[id]) return i18n._(PROVIDERS[id])
  const configured = serviceSources.infos().find((info) => info.id === id && info.scope === CONFIGURED_SCOPE)
  if (configured) {
    const name = translateText(configured.name)
    return i18n._(msg`${name}（按配置接，非官方）`)
  }
  return id
}
