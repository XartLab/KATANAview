// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyDef } from '../types'
import { pineStudy } from './adapter'
import { EAGER_STANDARD_MODULES } from './catalog'
import { communityStudy, loadCommunityStudies } from './community'
import { createLazyPineGroup } from './lazy'
import {
  PATTERN_META,
  PINE_COMMUNITY,
  PINE_STANDARD_META,
  type LazyStandardId,
  type PatternId,
} from './meta'

export { PINE_CATALOG, type PineInfo } from './meta'

// 从 lightweight-charts-indicators 搬来的 TradingView 内置指标与 K 线形态，接进指标注册表。
// 我们自己已经有的（同 id，或同一个指标换了 id）与纯画图对象（auto-key-levels）不在目录中重复注册。

const standardGroup = createLazyPineGroup<LazyStandardId>(
  () => import('./standard-modules').then(({ STANDARD_MODULES }) => STANDARD_MODULES),
  'standard indicators',
)

const patternGroup = createLazyPineGroup<PatternId>(
  () => import('./pattern-modules').then(({ PATTERN_MODULES }) => PATTERN_MODULES),
  'candlestick patterns',
)

/** 下载按需加载的标准指标算法。 */
export const loadStandardStudies = standardGroup.load

/** 下载按需加载的 K 线形态算法。 */
export const loadPatternStudies = patternGroup.load

/** 下载全部按需加载的 TradingView / 形态 / 社区指标算法。 */
export function loadPineStudies(): Promise<void> {
  return Promise.all([loadStandardStudies(), loadPatternStudies(), loadCommunityStudies()]).then(() => undefined)
}

export const PINE_STUDIES: readonly StudyDef[] = [
  ...PINE_STANDARD_META.map((entry) => {
    const eager = EAGER_STANDARD_MODULES[entry.id]
    return eager
      ? pineStudy(entry.id, entry.title, entry.short, eager)
      : standardGroup.study({
          id: entry.id,
          moduleId: entry.id as LazyStandardId,
          title: entry.title,
          short: entry.short,
          overlay: entry.overlay,
        })
  }),
  ...PATTERN_META.map(({ id, title, short }) =>
    patternGroup.study({
      id: `pattern-${id}`,
      moduleId: id,
      title,
      short,
      overlay: true,
    }),
  ),
  ...PINE_COMMUNITY.map(communityStudy),
]
