// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { Account } from '@katanaview/ledger'
import { SOURCE_NAMES } from '../ledger-tables/ledger-view'

// 下单面板头上的模式牌（#1108）：回放写 REPLAY，本机模拟盘写「模拟」，交易所的模拟盘才写 DEMO；三种不混。
export function AccountModeTag({ source }: { source: Account['source'] }) {
  const { t, i18n } = useLingui()
  if (source === 'replay')
    return (
      <span className="kc-ot-mode" title={t`回放账户：用历史行情撮合，不是实盘`}>
        REPLAY
      </span>
    )
  if (source === 'paper')
    return (
      <span className="kc-ot-mode" title={t`模拟盘账户：用实时行情在本机撮合，不是实盘`}>
        {t({ message: '模拟', context: 'paper' })}
      </span>
    )
  if (source !== 'sim') return <span className="kc-ot-mode">{i18n._(SOURCE_NAMES[source])}</span>
  return (
    <span className="kc-ot-mode" title={t`模拟盘账户：下在交易所的模拟盘上，不是实盘`}>
      DEMO
    </span>
  )
}
