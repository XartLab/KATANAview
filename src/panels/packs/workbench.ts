// SPDX-License-Identifier: AGPL-3.0-only
import { dataStatusSpec } from '../data-status/spec'
import { helpSpec } from '../help/spec'
import { logsSpec } from '../logs/spec'
import { panelPack } from './define'

export const workbench = panelPack('workbench', [logsSpec, helpSpec, dataStatusSpec])
