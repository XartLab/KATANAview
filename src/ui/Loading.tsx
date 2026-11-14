// SPDX-License-Identifier: AGPL-3.0-only
import { Loading as LoadingBase } from '@katana-ui/react'
import type { ComponentProps } from 'react'
import { useLoadingTexts } from './loading-texts'

/**
 * 包住「在等数据的那一块」（件本体与说明在 @katana-ui/react 的 Loading，#1860）：这一层只补上界面语言的文字，调用处照旧。
 */
export function Loading(props: Omit<ComponentProps<typeof LoadingBase>, 'texts'>) {
  return <LoadingBase texts={useLoadingTexts()} {...props} />
}
