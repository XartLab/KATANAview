// SPDX-License-Identifier: AGPL-3.0-only
import { analysisSpec } from '../analysis/spec'
import { whiteboardSpec } from '../whiteboard/spec'
import { panelPack } from './define'

export const analysis = panelPack('analysis', [analysisSpec, whiteboardSpec])
