// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '../../i18n/text'
import { SOUND_SETS } from '../../panels/kit/alerts/alert-sound'
import type { EventChoice } from '../../panels/kit/alerts/sound-events'

/** 能选的声音：几套，加上导入过的我的音频。设置页的事件行和单条提醒的下拉用同一份。 */
export const soundOptions = (file: EventChoice['file']): [string, string][] => [
  ...SOUND_SETS.map(([id, name]): [string, string] => [id, textOf(name)]),
  ...(file ? [['mine', file.name] as [string, string]] : []),
]
