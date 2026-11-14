// SPDX-License-Identifier: AGPL-3.0-only
import { LoadingBoundary as LoadingBoundaryBase } from '@katana-ui/react'
import type { ComponentProps } from 'react'
import { useLoadingTexts } from './loading-texts'

/** Suspense 的写法（件本体与说明在 @katana-ui/react 的 LoadingBoundary，#1860）：这一层只补上界面语言的文字。 */
export function LoadingBoundary(props: Omit<ComponentProps<typeof LoadingBoundaryBase>, 'texts'>) {
  return <LoadingBoundaryBase texts={useLoadingTexts()} {...props} />
}
