// SPDX-License-Identifier: AGPL-3.0-only
import { cnWatchRulesSpec } from '../cn-watch-rules/spec'
import { runCenterSpec } from '../run-center/spec'
import { panelPack } from './define'

export const automation = panelPack('automation', [runCenterSpec, cnWatchRulesSpec])
