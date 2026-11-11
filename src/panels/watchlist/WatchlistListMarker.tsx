// SPDX-License-Identifier: AGPL-3.0-only
import { Flag } from 'lucide-react'
import { listMarker } from '../kit/watchlist-marker'
import type { FlagColor } from '../kit/watchlists'

/** 列表的标记：旗、表情或首字母（`flagOnly` 时只画旗和表情，首字母不画，列表名旁边用）。 */
export function WatchlistListMarker({
  list,
  flagOnly,
}: {
  list: { name: string; flag?: FlagColor }
  flagOnly?: boolean
}) {
  const marker = listMarker(list)
  if (marker.kind === 'flag') return <Flag className={`kc-flag-icon is-flag-${marker.color}`} aria-hidden="true" />
  if (marker.kind === 'emoji')
    return (
      <span className="kc-wl-marker-emoji" aria-hidden="true">
        {marker.text}
      </span>
    )
  if (flagOnly) return null
  return (
    <span className="kc-wl-marker-initial" aria-hidden="true">
      {marker.text}
    </span>
  )
}
