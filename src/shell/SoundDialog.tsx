// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useId, useState } from 'react'
import { PITCHES, playSound, soundOff, toggledSound } from '../panels/kit/alert-sound'
import { Button } from '../ui/Button'
import { ConsoleDialog } from '../ui/ConsoleDialog'
import { Slider } from '../ui/Slider'
import { Toggle } from '../ui/Toggle'
import type { ConsoleController } from '../workspace/store'

// 「菜单 › 声音」（#99）：提示音的总开关、音量与试听。照 ATAS 的声音设置（总开关）与 TradingView 的告警音量；
// 跟账户走，所有工作区和标签页共用。声音只是多一道提醒，关了也照样有提示框、行高亮。

export function SoundDialog({
  open,
  onOpenChange,
  controller,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  controller: ConsoleController
}) {
  const sound = useSelector(controller.store, (state) => state.prefs.sound)
  // 拖音量时先只改显示，松手再存（每一步都存会让别的标签页跟着收一串存储事件）。
  const [dragging, setDragging] = useState<number | null>(null)
  const hint = useId()
  const off = soundOff(sound)
  const volume = dragging ?? sound.volume
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title="声音"
      width={460}
      description="提示音的总开关和音量，所有工作区和标签页共用。"
      footer={
        <Button variant="primary" onClick={() => onOpenChange(false)}>
          完成
        </Button>
      }
    >
      <div className="k-dlg-body kc-alert-form">
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            提示音<small>{off ? '关着：告警、磁带提醒都不响，画面上的提示照旧' : '告警、磁带提醒触发时响'}</small>
          </span>
          <Toggle
            checked={!off}
            label="提示音"
            onChange={(on) => {
              if (on === off) controller.setSound(toggledSound(sound))
            }}
          />
        </div>
        <div className="kc-alert-row">
          <span className="kc-alert-label">音量</span>
          <span className="kc-sound-volume">
            <Slider
              value={volume}
              min={0}
              max={100}
              label="音量"
              onValue={setDragging}
              onCommit={(next) => {
                setDragging(null)
                controller.setSound({ volume: next })
              }}
            />
            <output className="kc-sound-value">{volume}%</output>
          </span>
        </div>
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            试听<small id={hint}>{off ? '关着时不响' : '按现在的音量'}</small>
          </span>
          <span className="kc-sound-tests">
            <Button size="sm" disabled={off} aria-describedby={hint} onClick={() => playSound('alert')}>
              告警
            </Button>
            <span className="kc-sound-group" aria-hidden="true">
              轻提醒
            </span>
            {PITCHES.map(([pitch, name]) => (
              <Button
                key={pitch}
                size="sm"
                disabled={off}
                aria-label={`轻提醒 · ${name}`}
                aria-describedby={hint}
                onClick={() => playSound(`tick-${pitch}`)}
              >
                {name}
              </Button>
            ))}
          </span>
        </div>
      </div>
    </ConsoleDialog>
  )
}
