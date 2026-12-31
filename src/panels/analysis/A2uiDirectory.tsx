// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { KIT_VIEWS, type KitGroup } from '../../analysis/kit-views'
import { copyText } from '../kit/export-markdown'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import type { MenuEntry } from '../kit/types'

export function a2uiMenu(open: (id: string) => void, report?: (ok: boolean) => void): MenuEntry[] {
  const groups: Record<KitGroup, string> = {
    company: t`公司档案`,
    statements: t`财务报表`,
    valuation: t`估值`,
    peers: t`同业对比`,
    news: t`公告阅读`,
    screening: t`基本面筛选`,
    macro: t`宏观序列`,
    ownership: t`持股结构`,
    expectations: t`一致预期`,
    research: t`论点与关系`,
    execution: t`交易执行`,
    controls: t`输入控件`,
    layout: t`布局和状态`,
  }
  const entries: MenuEntry[] = [
    { type: 'item', label: t`打开自选同业对比`, onSelect: () => open('watchlist-peers') },
    { type: 'item', label: t`打开 A 股横向对比`, onSelect: () => open('cn-snapshot-peers') },
    { type: 'separator' },
  ]
  for (const [group, label] of Object.entries(groups)) {
    const items: MenuEntry[] = []
    for (const [name, view] of Object.entries(KIT_VIEWS)) {
      if (view.group !== group || name === 'KatanaPasswordInput') continue
      items.push({
        type: 'item',
        label: name.replace(/^Katana/, ''),
        hint: t`复制给 Agent 的组件要求与取数规则`,
        onSelect: async () => {
          try {
            const { kitRequest } = await import('../../analysis/agent-guide')
            const ok = await copyText(kitRequest(name))
            report?.(ok)
          } catch {
            report?.(false)
          }
        },
      })
    }
    entries.push({ type: 'submenu', label, entries: items })
  }
  return entries
}

export function A2uiDirectory({ open }: { open: (id: string) => void }) {
  const { t } = useLingui()
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <DropdownTool
      className="kc-tool-text"
      label="A2UI"
      title={t`A2UI 组件目录`}
      hint={
        copied === null ? t`打开分析工具，或按用途复制组件说明给 Agent` : copied ? t`已复制组件说明` : t`无法写入剪贴板`
      }
      entries={a2uiMenu(open, setCopied)}
    />
  )
}
