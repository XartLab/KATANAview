// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { renderProblem, type Problem } from '../i18n/problem'

/**
 * 这里为什么空着：文字照原样；描述符按当前语言翻（在渲染里取语言，切了语言这里跟着重画）。
 * 没给原因就是取到了、里面没有行，写「没有数据」，不留一个孤零零的「—」。
 */
export function ReasonText({ reason }: { reason?: string | Problem | null }) {
  const { i18n, t } = useLingui()
  if (!reason) return <>{t`没有数据`}</>
  return <>{typeof reason === 'string' ? reason : renderProblem(reason, i18n)}</>
}
