// SPDX-License-Identifier: AGPL-3.0-only
import type { Plugin } from '../../plugins/types'
import { agent } from './agent'
import { alerts } from './alerts'
import { analysis } from './analysis'
import { automation } from './automation'
import { coreChart } from './core-chart'
import { coreTrading } from './core-trading'
import { marketWatch } from './market-watch'
import { orderflow } from './orderflow'
import { pine } from './pine'
import { scripting } from './scripting'
import { widgets } from './widgets'
import { workbench } from './workbench'

/**
 * 随应用发的内置包（决策记录 0056「五」里有面板的 12 个）。次序固定；用 activateAll 激活，`after` 再按需要调。
 * market-ashare、market-crypto、market-us、macro-calendar 这一步没有前端登记项，不建空包。
 */
export const DEFAULT_PROFILE: readonly Plugin[] = [
  workbench,
  widgets,
  coreChart,
  marketWatch,
  coreTrading,
  orderflow,
  alerts,
  analysis,
  scripting,
  pine,
  agent,
  automation,
]
