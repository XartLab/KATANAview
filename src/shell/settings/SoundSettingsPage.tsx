// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState } from 'react'
import {
  previewSounds,
  SOUND_SETS,
  soundOff,
  stopPreview,
  toggledSound,
  type SoundSetId,
} from '../../panels/kit/alerts/alert-sound'
import { textOf } from '../../i18n/text'
import { eventSound, type SoundEventId } from '../../panels/kit/alerts/sound-events'
import { Segmented } from '../../ui/Segmented'
import { Slider } from '../../ui/Slider'
import { Toggle } from '../../ui/Toggle'
import type { SettingsPageProps } from './settings-types'
import { SoundEventRows } from './SoundEventRows'
import { VoiceSettings } from './VoiceSettings'

// 点一套就换上、放的那一小段（用户 2026-12-28 定）：下单、成交、提醒、拒单、断开。
const SET_PREVIEW: readonly SoundEventId[] = ['orderPlaced', 'orderFilled', 'priceAlert', 'orderRejected', 'sourceDown']

// 「设置 › 声音」（#99、#397）：提示音的套装、总开关与音量。照 ATAS 的声音设置（总开关）与 TradingView 的告警音量；
// 跟账户走，所有工作区和标签页共用。声音只是多一道提醒，关了也照样有提示框、行高亮。
// 原来是「菜单 › 声音」一个小对话框，现在是设置窗口的一页，内容与行为不变。设置项的 id 在 settings-pages.ts 的登记表里。
// 下面「按事件」在 SoundEventRows.tsx。总开关关着时套装和事件行照样能改，只是不响（试听也不响）。
// 最后一组「语音播报」（#3048）在 VoiceSettings.tsx。
export function SoundSettingsPage({ controller, show }: SettingsPageProps) {
  const { t } = useLingui()
  const sound = useSelector(controller.store, (state) => state.prefs.sound)
  // 拖音量时先只改显示，松手再存（每一步都存会让别的标签页跟着收一串存储事件）。
  const [dragging, setDragging] = useState<number | null>(null)
  const off = soundOff(sound)
  const volume = dragging ?? sound.volume
  useEffect(() => stopPreview, [])
  const chooseSet = (set: SoundSetId) => {
    controller.setSound({ set })
    void previewSounds(SET_PREVIEW.map((id) => eventSound(id, { on: true, sound: 'follow' }, set)))
  }
  return (
    <div className="kc-settings-rows">
      {show('set') && (
        <div className="kc-alert-row kc-sound-set">
          <span className="kc-alert-label">{t`套装`}</span>
          <Segmented
            label={t`套装`}
            value={sound.set}
            options={SOUND_SETS.map(([id, name]) => [id, textOf(name)] as const)}
            // 再点一次现在这套给的是空值：当作再听一遍。
            onValue={(next) => chooseSet((next || sound.set) as SoundSetId)}
          />
        </div>
      )}
      {show('master') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`提示音`}
            <small>
              {off
                ? t({ message: '关着：价格提醒、Smart Tape 提醒都不响，画面上的提示照旧', context: 'tooltip' })
                : t({ message: '价格提醒、Smart Tape 提醒触发时响', context: 'tooltip' })}
            </small>
          </span>
          <Toggle
            checked={!off}
            label={t`提示音`}
            onChange={(on) => {
              if (on === off) controller.setSound(toggledSound(sound))
            }}
          />
        </div>
      )}
      {show('volume') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">{t`音量`}</span>
          <span className="kc-sound-volume">
            <Slider
              value={volume}
              min={0}
              max={100}
              label={t`音量`}
              onValue={setDragging}
              onCommit={(next) => {
                setDragging(null)
                controller.setSound({ volume: next })
              }}
            />
            <output className="kc-sound-value">{volume}%</output>
          </span>
        </div>
      )}
      {show('events') && <SoundEventRows controller={controller} />}
      {show('voice') && <VoiceSettings controller={controller} />}
    </div>
  )
}
