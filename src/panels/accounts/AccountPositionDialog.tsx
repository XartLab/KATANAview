// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { usePanelHost } from '../kit/host'
import type { PanelDialogProps } from '../kit/types'
import { CloseDialog } from '../ledger-tables/CloseDialog'
import { ProtectDialog } from '../ledger-tables/ProtectDialog'
import { positionVersion, type PositionAction } from './position-action'

export function AccountPositionDialog(props: PanelDialogProps) {
  const host = usePanelHost()
  const { t } = useLingui()
  const request = props.params as PositionAction | undefined
  if (!request?.leg || typeof request.version !== 'string') return null
  const { leg, version, action } = request
  const beforeConfirm = () =>
    positionVersion(host, props.ctx, leg) === version ? null : t`账户、仓位或挂单已变化，请返回仓位行重新确认`
  if (action === 'protect') return <ProtectDialog {...props} params={leg} beforeConfirm={beforeConfirm} />
  if (action === 'close')
    return <CloseDialog {...props} params={{ action: 'close', legs: [leg] }} beforeConfirm={beforeConfirm} />
  return null
}
