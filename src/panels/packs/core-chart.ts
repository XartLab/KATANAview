// SPDX-License-Identifier: AGPL-3.0-only
import { chartSpec } from '../chart/spec'
import { objectTreeSpec } from '../object-tree/spec'
import { panelPack } from './define'

export const coreChart = panelPack('core-chart', [chartSpec, objectTreeSpec])
