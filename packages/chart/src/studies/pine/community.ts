// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyDef } from '../types'
import { createLazyPineGroup } from './lazy'
import { PINE_COMMUNITY, type CommunityId } from './meta'

export { PINE_COMMUNITY, type CommunityId } from './meta'
export { subscribeStudyModules } from './subscribe'

const communityGroup = createLazyPineGroup<CommunityId>(
  () => import('./community-modules').then(({ COMMUNITY_MODULES }) => COMMUNITY_MODULES),
  'community indicators',
)

/** 下载社区指标的算法；下完之前 compute 给空输出。下载失败的下次再试。 */
export const loadCommunityStudies = communityGroup.load

export function communityStudy(entry: (typeof PINE_COMMUNITY)[number]): StudyDef {
  return communityGroup.study({
    id: entry.id,
    title: entry.title,
    short: entry.short,
    overlay: true,
    ...('notes' in entry ? { notes: entry.notes } : {}),
  })
}
