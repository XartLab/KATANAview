// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import type { PanelContext } from '../kit/types'
import { columnEntries } from './screener-menus'

/** 列组合：预设的几组列，下面逐列勾选。 */
export function ColumnsTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  return (
    <DropdownTool
      className="kc-tool-text"
      title={t`列组合`}
      label={
        <>
          {t`列`}
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={columnEntries(ctx)}
    />
  )
}
