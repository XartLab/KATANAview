// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@katana-ui/react'
import { useState, type ReactNode } from 'react'
import { Tooltip } from '../../../../ui/Tooltip'
import { MenuEntries } from '../../../kit/toolbar/MenuEntries'
import type { MenuEntry } from '../../../kit/types'

export function RailMenu({
  label,
  icon,
  entries,
  pressed,
}: {
  label: string
  icon: ReactNode
  entries: MenuEntry[]
  pressed?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <Tooltip side="right" label={label} disabled={open}>
        <DropdownMenuTrigger className={`kc-rail-tool${pressed ? ' is-on' : ''}`} aria-label={label}>
          {icon}
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent side="right" align="end" sideOffset={4} aria-label={label}>
        <MenuEntries entries={entries} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
