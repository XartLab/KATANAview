// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import type { PanelContext } from './types'

/** 这个品种或数据源不支持当前面板时的出路：直接打开选品种。 */
export function ChangeSymbolButton({ ctx }: { ctx: Pick<PanelContext, 'openDialog'> }) {
  const { t } = useLingui()
  return (
    <Button variant="primary" onClick={() => ctx.openDialog({ type: 'instruments' })}>
      {t`换一个品种`}
    </Button>
  )
}
