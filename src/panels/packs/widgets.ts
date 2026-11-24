// SPDX-License-Identifier: AGPL-3.0-only
import { extensionWidgetSpec } from '../extension-widget/spec'
import { externalWidgetSpec } from '../external-widget/spec'
import { panelPack } from './define'

export const widgets = panelPack('widgets', [extensionWidgetSpec, externalWidgetSpec])
