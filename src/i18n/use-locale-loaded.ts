// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { catalogs } from './i18n'
import type { Locale } from './locale'

/** 保证某种内置语言的目录加载过（不切语言）：搜索别名要读英文名。加载完重画一次，返回是否已就绪。 */
export function useLocaleLoaded(locale: Locale): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let live = true
    void catalogs.load(locale).then(() => live && setReady(true))
    return () => {
      live = false
    }
  }, [locale])
  return ready
}
