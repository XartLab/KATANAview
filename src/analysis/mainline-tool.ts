// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'
import { cnLadderReplay } from './ladder-replay-tool'

// 内置工具「主线」：盘中页的主角。取的数跟「连板回放」是同一套，只是换成一眼看出谁在领涨的画法。

export const cnDayTrails = (): AnalysisDefinition => {
  const source = cnLadderReplay()
  const data = source.components.find((item) => item.component === 'LadderReplay')!
  return { title: t`主线`, components: [{ ...data, id: 'root', component: 'Mainline' }] }
}
