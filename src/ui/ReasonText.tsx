// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { renderProblem, type Problem } from '../i18n/problem'

/** 取不到的原因：文字照原样；描述符按当前语言翻（在渲染里取语言，切了语言这里跟着重画）。 */
export function ReasonText({ reason }: { reason: string | Problem }) {
  const { i18n } = useLingui()
  return <>{typeof reason === 'string' ? reason : renderProblem(reason, i18n)}</>
}
