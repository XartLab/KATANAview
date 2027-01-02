// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import type { SavedScript } from '../../analysis/script/library'
import { RowButton } from './RowButton'

/** 同时开着的脚本：点名字换过去，点叉或按中键关掉（只是关，不删）。只开一个时不占这一行。 */
export function OpenTabs({
  files,
  selected,
  open,
  close,
}: {
  files: readonly SavedScript[]
  selected: string | undefined
  open: (id: string) => void
  close: (id: string) => void
}) {
  const { t } = useLingui()
  if (files.length < 2) return null
  return (
    <nav className="kc-editor-tabs" aria-label={t`开着的脚本`}>
      {files.map((file) => (
        <div key={file.id} data-on={file.id === selected || undefined}>
          <RowButton
            aria-current={file.id === selected ? 'true' : undefined}
            title={file.name}
            onClick={() => open(file.id)}
            onAuxClick={(event) => {
              if (event.button === 1) close(file.id)
            }}
          >
            {file.name}
          </RowButton>
          <RowButton aria-label={t`关掉 ${file.name}`} onClick={() => close(file.id)}>
            <X aria-hidden />
          </RowButton>
        </div>
      ))}
    </nav>
  )
}
