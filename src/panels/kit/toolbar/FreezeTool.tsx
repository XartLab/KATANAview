// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Snowflake } from 'lucide-react'
import { frozenPanels, toggleFreeze } from './freeze-clear'
import { PanelToolButton } from './PanelToolbar'
import type { PanelContext } from '../types'

/** 工具条上的「冻结」（ATAS 的 Freeze）：画面停住，成交照收，再按一下接上最新的。 */
export function FreezeTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const frozen = useSelector(frozenPanels, (state) => state[ctx.instance.id] ?? false)
  return (
    <PanelToolButton
      label={t`冻结`}
      pressed={frozen}
      disabled={ctx.instance.symbol === null}
      title={
        frozen
          ? t({ message: `已冻结：成交照收，再按一下接上最新的`, context: 'tooltip' })
          : t({ message: `冻结：画面停住，成交照收`, context: 'tooltip' })
      }
      onClick={() => toggleFreeze(ctx.instance.id)}
    >
      <Snowflake />
    </PanelToolButton>
  )
}
