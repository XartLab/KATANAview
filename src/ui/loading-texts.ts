// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { LoadingTexts } from '@katana-ui/react'

/** 加载态的文字（@katana-ui/react 的包里不带文字）：按界面语言翻，带来源的几句来源没有就省那一段。 */
export function useLoadingTexts(): LoadingTexts {
  const { t } = useLingui()
  return {
    skeleton: t`正在载入`,
    content: t`内容`,
    noResponse: t`没有回应`,
    loadingLed: t`加载中`,
    retry: t`重试`,
    loading: (name, source) => (source ? t`加载 ${name} · ${source}` : t`加载 ${name}`),
    slow: (source) => (source ? t`仍在加载 · ${source}` : t`仍在加载`),
    timeout: (source) => (source ? t`点重试 · ${source} 10 秒无回应` : t`点重试 · 10 秒无回应`),
  }
}
