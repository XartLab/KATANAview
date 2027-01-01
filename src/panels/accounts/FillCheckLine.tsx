// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { ReconcileRun } from '@katanaview/ledger'
import { useDisplayZone } from '../../time/use-display-zone'
import type { PanelContext } from '../kit/types'
import { checkNeedsLook, checkRange, checkVerdict } from './fill-check'

/** 账户面板上的一行：最近一次重连后，成交和手续费跟交易所对上没有。有差异才有「看差异」。 */
export function FillCheckLine({ ctx, run }: { ctx: PanelContext; run: ReconcileRun }) {
  useDisplayZone()
  const { t } = useLingui()
  return (
    <p className={checkNeedsLook(run) ? 'kc-lt-note is-warn' : 'kc-lt-note'} role="status">
      <span>
        {t`重连核对`} {checkRange(run)} · {checkVerdict(run)}
      </span>
      {run.diffs.length > 0 && (
        <Button
          variant="link"
          className="kc-dt-link"
          onClick={() => ctx.openPanelDialog('fillCheck', { account: run.accountId })}
        >
          {t`看差异`}
        </Button>
      )}
    </p>
  )
}
