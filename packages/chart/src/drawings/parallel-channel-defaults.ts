// SPDX-License-Identifier: AGPL-3.0-only AND MIT
import type { LevelDef } from './types'

const BLUE = '#2962ff' // tv-blue-500

/** Parallel channel (TV line-tool-parallel-channel v2): 7 levels, coeff =
 *  share of the p0 -> p2 offset; 0 / 0.5 / 1 visible, 0 and 1 solid 2px,
 *  0.5 dashed 1px, all tv-blue-500. */
export const PARALLEL_CHANNEL_LEVEL_DEFAULTS: LevelDef[] = [-0.25, 0, 0.25, 0.5, 0.75, 1, 1.25].map((coeff, i) => ({
  coeff,
  color: BLUE,
  visible: i === 1 || i === 3 || i === 5,
  width: i === 1 || i === 5 ? 2 : 1,
  style: i === 3 ? 'dashed' : 'solid',
}))
