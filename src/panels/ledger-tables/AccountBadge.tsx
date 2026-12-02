// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { t } from '@lingui/core/macro'
import type { AccountSource } from '@katanaview/ledger'
import { SOURCE_NAMES } from './ledger-view'

/**
 * 账户牌（#1459，产品稿「模式」）：实盘 / 模拟（含模拟盘）/ 回放写在账户名旁边，三种分开写、不混；手工、导入的账户写它们自己的来源。
 * stale：交易所账户的账户通道断开了，记录是断开前的，写「数据可能过期」；mismatch：最近一次对账与交易所不符（只用在持仓行，见 positions）。
 */
export function AccountBadge({
  source,
  stale,
  always = false,
}: {
  source: AccountSource
  stale: boolean
  /** 手工、导入的账户也写它们的来源（账户表原来就写）；订单、成交表只给实盘 / 模拟 / 回放写牌。 */
  always?: boolean
}) {
  return (
    <>
      {(always || source === 'sim' || source === 'paper' || source === 'replay' || source === 'live') && (
        <small className={`kc-dt-tag kc-acc-badge is-${source}`}>{i18n._(SOURCE_NAMES[source])}</small>
      )}
      {stale && (
        <small
          className="kc-dt-tag kc-acc-stale"
          title={t({ message: '账户通道断开了，这里是断开前的记录；连上以后会和交易所对一次', context: 'tooltip' })}
        >
          {t`数据可能过期`}
        </small>
      )}
    </>
  )
}
