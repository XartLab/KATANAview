// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'

/** 骨架本身（件本体在 @katana-ui/react 的 Skeleton，#1860）：这一层补上默认的读屏文字。 */
export function LoadingSkeleton({ label, lines, rows = false }: { label?: string; lines: number; rows?: boolean }) {
  const { t } = useLingui()
  return <Skeleton label={label ?? t`正在载入`} lines={lines} rows={rows} />
}
