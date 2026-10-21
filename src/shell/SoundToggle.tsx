// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { Volume2, VolumeX } from 'lucide-react'
import { soundOff, toggledSound } from '../panels/kit/alert-sound'
import type { ConsoleController } from '../workspace/store'

// 顶栏右端的提示音开关（#99）：点一下静音、再点一下打开（照 TradingView 的「一键全部静音」），右键打开「声音」调音量。
// 静音是一种模式，图标一直挂在顶栏上，关着时一眼看得出，免得忘了开回来、漏掉告警。

export function SoundToggle({ controller, onSettings }: { controller: ConsoleController; onSettings: () => void }) {
  const sound = useSelector(controller.store, (state) => state.prefs.sound)
  const off = soundOff(sound)
  return (
    <button
      type="button"
      className={`kc-sound-toggle${off ? ' is-off' : ''}`}
      aria-pressed={off}
      aria-label="提示音静音"
      title={off ? '提示音关着：点一下打开，右键调音量' : `提示音 ${sound.volume}%：点一下静音，右键调音量`}
      onClick={() => controller.setSound(toggledSound(sound))}
      onContextMenu={(event) => {
        event.preventDefault()
        onSettings()
      }}
    >
      {off ? <VolumeX /> : <Volume2 />}
    </button>
  )
}
