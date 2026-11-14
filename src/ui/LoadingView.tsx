// SPDX-License-Identifier: AGPL-3.0-only
import { LoadingView as LoadingViewBase } from '@katana-ui/react'
import type { ComponentProps } from 'react'
import { useLoadingTexts } from './loading-texts'

/** 「在等」这一块长什么样（件本体与说明在 @katana-ui/react 的 LoadingView，#1860）：这一层只补上界面语言的文字。 */
export function LoadingView(props: Omit<ComponentProps<typeof LoadingViewBase>, 'texts'>) {
  return <LoadingViewBase texts={useLoadingTexts()} {...props} />
}
