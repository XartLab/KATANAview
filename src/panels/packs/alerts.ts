// SPDX-License-Identifier: AGPL-3.0-only
import { alertsSpec } from '../alerts/spec'
import { inboxSpec } from '../inbox/spec'
import { panelPack } from './define'

export const alerts = panelPack('alerts', [alertsSpec, inboxSpec])
