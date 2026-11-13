// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）
// src/window/drawings/DrawingStylePopovers.tsx 的 TemplatesMenu（编辑条那一种）改写，取自 28b5ede（2026-10-22）。
// 照抄：「保存绘图模板…」（只有选中一个绘图时）、「恢复默认模板」（出厂样式并清掉存下的默认）、再列这种工具的模板，点一个就套上。
// 改动：存储走个人偏好；删除放在「删除模板」子菜单里（OpenTrader 是悬停出叉，再弹确认框）；菜单用我们的 k-pop。
// 设置窗脚注的那一种（OpenTrader 的 variant=dialog）：触发件是写着「模板」的按钮，菜单向上开；多一项「存为默认」（OpenTrader 每次改属性都自动记，这里也留一个手动的）。

import { Menu } from '@base-ui/react/menu'
import { useLingui } from '@lingui/react/macro'
import { buttonClass } from '../../ui/Button'
import { LayoutTemplate } from 'lucide-react'
import type { DrawingTemplate } from '../kit/drawing-tools'
import { MenuEntries } from '../kit/MenuEntries'
import type { MenuEntry } from '../kit/types'

export function TemplatesMenu({
  templates,
  onSave,
  onApply,
  onApplyDefault,
  onDelete,
  onSaveDefault,
  dialog,
}: {
  /** 这种工具存过的模板。 */
  templates: readonly DrawingTemplate[]
  /** 没有就不出「保存」（选中的不止一个时）。 */
  onSave?: () => void
  onApply: (template: DrawingTemplate) => void
  onApplyDefault: () => void
  onDelete: (name: string) => void
  /** 把现在的样式记成这种工具的默认（设置窗里出这一项）。 */
  onSaveDefault?: () => void
  /** 设置窗脚注里的那一种：文字按钮，菜单向上开。 */
  dialog?: boolean
}) {
  const { t } = useLingui()
  const entries: MenuEntry[] = []
  if (onSave) entries.push({ type: 'item', label: t`保存绘图模板…`, onSelect: onSave })
  if (onSaveDefault) entries.push({ type: 'item', label: t`存为默认`, onSelect: onSaveDefault })
  entries.push({ type: 'item', label: t`恢复默认模板`, onSelect: onApplyDefault })
  if (templates.length > 0) {
    entries.push({ type: 'separator' })
    for (const template of templates)
      entries.push({ type: 'item', label: template.name, onSelect: () => onApply(template) })
    entries.push({ type: 'separator' })
    entries.push({
      type: 'submenu',
      label: t`删除模板`,
      entries: templates.map((template) => ({
        type: 'item',
        label: template.name,
        onSelect: () => onDelete(template.name),
      })),
    })
  }
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className={dialog ? buttonClass() : 'kc-rail-tool'} aria-label={t`模板`} title={t`模板`}>
        {dialog ? t`模板` : <LayoutTemplate />}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="kc-menu-positioner" side={dialog ? 'top' : 'bottom'} align="start" sideOffset={4}>
          <Menu.Popup className="k-pop" aria-label={t`模板`}>
            <MenuEntries entries={entries} />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
