// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenuItem, MenuItemLabel } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'

/**
 * 菜单里的外链：真的 <a>（新标签 / 系统浏览器；https 才行，桌面版按 window-policy.ts 交给系统浏览器），行尾一个 ↗。
 * 照 ATAS X 帮助菜单里的 Help center / What's new（2026-10-19 实测，#397）：点了离开本应用，所以标出来。
 */
export function ExternalMenuItem({ href, children }: { href: string; children: ReactNode }) {
  const { t } = useLingui()
  return (
    <DropdownMenuItem asChild>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={t({ message: '在浏览器里打开', context: 'tooltip' })}
      >
        <MenuItemLabel>{children}</MenuItemLabel>
        <span aria-hidden="true">↗</span>
      </a>
    </DropdownMenuItem>
  )
}
