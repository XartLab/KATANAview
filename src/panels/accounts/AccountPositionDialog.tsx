// SPDX-License-Identifier: AGPL-3.0-only
import { usePanelHost } from '../kit/host'
import type { PanelDialogProps } from '../kit/types'
import { CloseDialog } from '../ledger-tables/CloseDialog'
import { ProtectDialog } from '../ledger-tables/ProtectDialog'
import { checkPosition, type PositionAction } from './position-action'

export function AccountPositionDialog(props: PanelDialogProps) {
  const host = usePanelHost()
  const request = props.params as PositionAction | undefined
  if (
    !request?.leg ||
    typeof request.version?.lots !== 'string' ||
    typeof request.version.orders !== 'string' ||
    typeof request.leg.qty !== 'string'
  )
    return null
  const { leg, version, action } = request
  const beforeConfirm = () => checkPosition(host, props.ctx, leg, version).error
  if (action === 'protect') return <ProtectDialog {...props} params={leg} beforeConfirm={beforeConfirm} />
  if (action === 'close')
    return <CloseDialog {...props} params={{ action: 'close', legs: [leg] }} beforeConfirm={beforeConfirm} />
  return null
}
