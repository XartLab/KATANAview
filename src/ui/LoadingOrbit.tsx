// SPDX-License-Identifier: AGPL-3.0-only
import { MotionLoader } from '@katana-ui/react'
import type { Ref } from 'react'
import './loading.css'

// 图标尺寸沿用面板工具栏的小图标档。读屏由 Loading 的状态区负责。
export function LoadingOrbit({ label, ref }: { label: string; ref?: Ref<HTMLSpanElement> }) {
  return (
    <span className="kc-loading-orbit" aria-hidden="true" ref={ref}>
      <MotionLoader label={label} variant="orbit" size={16} />
    </span>
  )
}
