// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { OrbitLoadingView } from '../../ui/OrbitLoadingView'

const SHOW_AFTER_MS = 300

/** 对话框的代码还在取：快的不闪，超过 300ms 在屏幕中间出「加载 <名字>」，别让人对着没反应的按钮干等。 */
export function DialogLoading({ what }: { what: string }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), SHOW_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])
  if (!shown) return null
  return (
    <div
      role="status"
      style={{ position: 'fixed', inset: 0, zIndex: 50, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}
    >
      <div style={{ width: 280, padding: 16, borderRadius: 8, background: 'var(--kc-surface-raised, #1a1a1a)' }}>
        <OrbitLoadingView phase="loading" what={what} rows={3} measured={false} fill={false} />
      </div>
    </div>
  )
}
