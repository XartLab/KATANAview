// SPDX-License-Identifier: AGPL-3.0-only
import { useContext, type ReactNode } from 'react'
import { Layers, Settings } from 'lucide-react'
import { useLingui } from '@lingui/react/macro'
import { BookDockSlot } from './book-dock-slot'
import { Segmented } from '../../ui/Segmented'
import { IconButton } from '../../ui/IconButton'
import { templateEntries } from '../kit/settings/TemplatesDialog'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { GroupingTool } from '../kit/toolbar/GroupingTool'
import type { MenuEntry, PanelContext } from '../kit/types'

export function BookControls({
  ctx,
  children,
  linkedStep,
}: {
  ctx: PanelContext
  linkedStep?: number
  children?: ReactNode
}) {
  const { t } = useLingui()
  const dock = useContext(BookDockSlot)
  const view = String(ctx.settings.view)
  const presets: MenuEntry[] = (ctx.spec.presets ?? [])
    .filter((p) => !p.name.startsWith('DOM / '))
    .map(({ name }) => ({
      type: 'item',
      label: name,
      onSelect: () => ctx.dispatch({ type: 'template', op: 'preset', name }),
    }))
  return (
    <div className="kc-book-tools">
      <Segmented
        size="sm"
        value={view}
        label={t`订单簿视图`}
        options={[
          ['book', t`订单簿`],
          ['delta', 'Delta'],
          ['dom', 'DOM'],
        ]}
        onValue={(value) => ctx.dispatch({ type: 'set', key: 'view', value })}
      />
      {dock}
      <div className="kc-book-actions">
        <GroupingTool ctx={ctx} linkedStep={linkedStep} />
        {children}
        <DropdownTool
          title={t`订单簿预设与模板`}
          label={<Layers />}
          entries={[...presets, { type: 'separator' }, ...templateEntries(ctx)]}
        />
        <IconButton label={t`订单簿设置`} onClick={() => ctx.toggleSettings(view === 'book' ? 'display' : view)}>
          <Settings />
        </IconButton>
      </div>
    </div>
  )
}
