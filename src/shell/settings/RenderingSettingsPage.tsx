// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { FRAME_CAPS, TEXT_SCALES } from '../../styles/appearance'
import { Segmented } from '../../ui/Segmented'
import { Toggle } from '../../ui/Toggle'
import { readGpu } from './gpu-info'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 渲染」：帧率上限、显卡状态、全局文字大小、文字对齐整像素。跟外观一样跟账户走；设置项的 id 在 settings-pages.ts 的登记表里。
// 这里只写用户选的上限，不显示实测帧率（decisions.md：性能数字只给开发用）。

export function RenderingSettingsPage({ controller, show }: SettingsPageProps) {
  const { t } = useLingui()
  const appearance = useSelector(controller.store, (state) => state.prefs.appearance)
  const [gpu] = useState(() => readGpu())
  return (
    <div className="kc-settings-rows">
      {show('frameCap') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`帧率上限`}</span>
            <span className="kc-appearance-hint">
              {t({ message: '默认跟随屏幕刷新率。调低可以省电、降温。', context: 'tooltip' })}
            </span>
          </div>
          <Segmented
            label={t`帧率上限`}
            value={String(appearance.frameCap)}
            options={FRAME_CAPS.map((fps) => [String(fps), fps === 0 ? t`跟随屏幕` : String(fps)] as const)}
            onValue={(value) => controller.setAppearance({ frameCap: Number(value) })}
          />
        </div>
      )}
      {show('gpu') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`显卡状态`}</span>
            <span className="kc-appearance-hint">
              {gpu === null
                ? t({ message: '这台机器上建不起 WebGL，画面全靠 CPU。', context: 'tooltip' })
                : gpu.software
                  ? t({
                      message: '正在用软件渲染，画面会卡。请检查显卡驱动和浏览器的硬件加速开关。',
                      context: 'tooltip',
                    })
                  : t({ message: '硬件加速已开启。', context: 'tooltip' })}
            </span>
            {gpu && <span className="kc-appearance-hint">{gpu.renderer}</span>}
          </div>
        </div>
      )}
      {show('textScale') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`文字大小`}</span>
            <span className="kc-appearance-hint">
              {t({ message: '界面、图表和各面板里的字一起缩放。', context: 'tooltip' })}
            </span>
          </div>
          <Segmented
            label={t`文字大小`}
            value={String(appearance.textScale)}
            options={TEXT_SCALES.map((scale) => [String(scale), `${Math.round(scale * 100)}%`] as const)}
            onValue={(value) => controller.setAppearance({ textScale: Number(value) })}
          />
        </div>
      )}
      {show('snapText') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`文字对齐整像素`}</span>
            <span className="kc-appearance-hint">
              {t({ message: '图表、市场深度和成交带的字从整像素起笔，更锐利。', context: 'tooltip' })}
            </span>
          </div>
          <Toggle
            checked={appearance.snapText}
            label={t`文字对齐整像素`}
            onChange={(snapText) => controller.setAppearance({ snapText })}
          />
        </div>
      )}
    </div>
  )
}
