// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { skeletonWidths } from './loading-gate'

/** 骨架本身：bg-100 的圆角块，不脉冲（安静）；读屏读 label。出现的时机由 LoadingWait 管。 */
export function LoadingSkeleton({ label, lines }: { label?: string; lines: number }) {
  const { t } = useLingui()
  return (
    <div className="k-loading" role="status" aria-busy="true">
      <span className="kc-visually-hidden">{label ?? t`正在载入`}</span>
      {skeletonWidths(lines).map((width, i) => (
        <span key={i} className="k-loading-line" aria-hidden="true" style={{ width: `${width}%` }} />
      ))}
    </div>
  )
}
