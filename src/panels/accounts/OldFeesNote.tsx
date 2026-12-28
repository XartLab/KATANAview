// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { dec, onOldCryptoFees, withOkxPerpFees, type Account } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'

/** 以前开的加密模拟盘永续也按现货费率收（#3255）：不静默改，写明并给一个钮，点了只换永续两档。 */
export function OldFeesNote({ account }: { account: Account }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null })
  const paper = account.paper
  if (!paper || !onOldCryptoFees(paper)) return null
  const fees = withOkxPerpFees(paper)
  const percent = (rate: string) => `${dec(rate).times(100).toFixed()}%`
  const now = percent(paper.commissionRate)
  const maker = percent(fees.perp.maker)
  const taker = percent(fees.perp.taker)
  const change = () => {
    setState({ busy: true, error: null })
    void host.execution
      .updatePaperSettings(account.id, { fees })
      .then((result) => setState({ busy: false, error: result.ok ? null : result.message }))
  }
  return (
    <p className="kc-lt-note" data-slot="old-paper-fees">
      {t`永续现在按现货费率收：${now}。`}{' '}
      <Button
        size="sm"
        disabled={state.busy}
        title={t`只影响之后的成交，现货费率不变，已经记下的不重算`}
        onClick={change}
      >
        {t`改成 OKX 永续费率：挂单 ${maker}、吃单 ${taker}`}
      </Button>
      {state.error && (
        <span role="alert" className="is-warn">
          {' '}
          {state.error}
        </span>
      )}
    </p>
  )
}
