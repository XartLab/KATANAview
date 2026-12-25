// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'

// 数据集提供方编号（origin.provider、表的 source.provider）对应的界面名：看板格头 ⓘ 里的来源（analysis/tile-source.ts）
// 与会话回答下的数据口径（alice-session/DataBasis.tsx，#2773）共用这一份，不各写一份映射。
// 只登记本机服务里标准 A 股数据集用到的几家；没登记的原样写编号。

const PROVIDERS: Record<string, ReturnType<typeof msg>> = {
  eastmoney: msg`东方财富`,
  ths: msg`同花顺`,
  tencent: msg`腾讯`,
  sina: msg`新浪`,
  jin10: msg`金十`,
  cls: msg`财联社`,
  cninfo: msg`巨潮资讯`,
  sim: msg`模拟行情`,
  tdx: msg`通达信`,
  cninfo: msg`巨潮资讯`,
  cffex: msg`中金所`,
  'local-archive': msg`本机存档`,
}

/** 提供方的界面名；没登记的退回编号。几家合成的（jin10+cls）逐家写。 */
export const providerName = (i18n: I18n, id: string): string =>
  id
    .split('+')
    .map((one) => (PROVIDERS[one] ? i18n._(PROVIDERS[one]) : one))
    .join(' + ')
