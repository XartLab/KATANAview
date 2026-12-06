// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import type { BriefEntry } from '../../../analysis/brief/book'
import { Button } from '../../../ui/Button'
import { usePanelHost } from '../host'
import { reportTitle } from './report-text'

// 删掉一份稿以后的「撤销」（#2770）：删除不先问，删完在列表顶上留一行「已删除 … · 撤销」，点了放回原样；关掉或刷新以后就撤销不了了。
// 照 Gmail、Linear 的删后撤销：删得快，删错了一下就回来（不弹确认框打断）。只显示 scope 里最近删的那一份。

export function RemovedNote({ scope }: { scope: (entry: BriefEntry) => boolean }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const removed = useSelector(host.briefs.store, (state) => state.removed)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const last = removed.filter(scope).at(-1)
  if (!last || last.id === dismissed) return null
  return (
    <p className="kc-rp-removed" role="status">
      <span>{t`已删除「${reportTitle(last)}」`}</span>
      <Button size="sm" onClick={() => host.briefs.act({ type: 'restore', entry: last.id })}>
        {t`撤销`}
      </Button>
      <Button size="sm" onClick={() => setDismissed(last.id)}>
        {t`知道了`}
      </Button>
    </p>
  )
}
