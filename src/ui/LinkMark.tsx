// SPDX-License-Identifier: AGPL-3.0-only
import { Link2, Link2Off } from 'lucide-react'
import type { LinkGroup } from './Led'

/** 联动组的标记：链条图标，颜色是哪一组；没进组画断开的链条。 */
export function LinkMark({ group, label }: { group: LinkGroup | null; label: string }) {
  const Icon = group ? Link2 : Link2Off
  return <Icon className="kc-link-mark" data-group={group ?? undefined} role="img" aria-label={label} />
}
