// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { lazyBody } from '../../kit/lazy-body'
import type { PanelSpec } from '../../kit/types'

const ParamMapBody = lazyBody(() => import('./ParamMapBody'), 'ParamMapBody')

// 参数地图：图上那份 Pine 策略的两个参数铺成一片地形，每一格是拿那组参数真跑过的一遍回测（算法见 backtest/use-sweep.ts）。
export const paramMapSpec: PanelSpec = {
  kind: 'paramMap',
  settingsTitle: msg`参数地图`,
  tabs: [],
  fields: [],
  tools: [],
  Body: ParamMapBody,
  status: () => 'ready',
}
