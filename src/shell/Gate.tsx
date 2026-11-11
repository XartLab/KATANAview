// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useState } from 'react'
import { localService, type LocalServiceMonitor } from '../connections/local-service'
import { Button } from '../ui/Button'
import { Keys } from '../ui/Keys'
import { Lcd } from '../ui/Lcd'
import { Led } from '../ui/Led'
import { TextEffect } from '../ui/TextEffect'
import { KoiPond } from '../ui/koi-pond/KoiPond'
import { describeGate, ENTER_KEY } from './gate-model'
import { useLocalService, useServiceLink } from './LocalServiceStatus'

// 开屏页（#1350，规格 #1328）：全屏的锦鲤池，正中偏上一块面板说本机服务现在怎么样、坏了怎么修，回车进最近的工作区。
// 不是登录表单：网页版的身份由一次性登录链接换会话 cookie 完成（决策记录 0035）。鱼跟连接状态联动（gate-model.ts 的 mood）。
// 面板写 data-koi-avoid：鱼绕开它、游到下面变暗。一屏一组角括号（signature.md），不用扫描线与警示条纹。
// 这一页的背景是会动的，是 motion.md §7「背景永远静止」与 §5 时长上限的例外，只在这一页（用户 2026-10-27 定，docs/decisions.md）。

const PANEL_ID = 'kc-gate-panel'
const INTERACTIVE = 'a, button, input, textarea, select, [role="button"], [contenteditable="true"]'

export function Gate({ onEnter, monitor }: { onEnter: () => void | Promise<void>; monitor?: LocalServiceMonitor }) {
  const { t } = useLingui()
  const service = useLocalService(monitor)
  const link = useServiceLink()
  const source = monitor ?? localService
  const view = describeGate(service, link, source.endpoint()?.url ?? null)
  const [entering, setEntering] = useState(false)

  const enter = () => {
    if (entering) return
    setEntering(true)
    void Promise.resolve(onEnter()).finally(() => setEntering(false))
  }
  // useEffectEvent 只能在 effect 里调用，不能当 onClick 传给按钮：按钮用上面的普通函数。
  const enterByKey = useEffectEvent(enter)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== ENTER_KEY || event.defaultPrevented || event.isComposing) return
      // 焦点在按钮、链接、输入框上时回车是它们自己的事（按钮的回车就是点击）。
      if (event.target instanceof Element && event.target.closest(INTERACTIVE)) return
      event.preventDefault()
      enterByKey()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const readout = view.readout
  return (
    <main className="kc-gate" aria-labelledby="kc-gate-title">
      <KoiPond className="kc-gate-pond" mood={view.mood} anchor={`#${PANEL_ID}`} leaps />
      <section id={PANEL_ID} className="kc-gate-panel" data-koi-avoid>
        <span className="kc-gate-brackets" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </span>
        <h1 className="kc-gate-mark">
          <TextEffect text="KATANA" effect="scramble" />
        </h1>
        <p className="kc-gate-status" role="status">
          <span aria-hidden="true">
            <Led state={view.led} label={view.title} />
          </span>
          <span data-kind={view.kind}>
            <TextEffect id="kc-gate-title" text={view.title} delay={0.2} />
          </span>
        </p>
        {view.detail !== null && <p className="kc-gate-detail">{view.detail}</p>}
        {view.command !== null && (
          <>
            <p className="kc-gate-detail">{t`在终端里运行：`}</p>
            <code className="kc-gate-command">{view.command}</code>
          </>
        )}
        <div className="kc-gate-readout">
          <Lcd label={t`地址`} value={readout && readout.address !== '' ? readout.address : null} />
          <Lcd label={t`延迟`} value={readout?.latencyMs == null ? null : `${Math.round(readout.latencyMs)} ms`} />
        </div>
        <div className="kc-gate-actions">
          {view.retry && (
            <Button
              onClick={() => {
                source.refresh()
              }}
            >
              {t`重试`}
            </Button>
          )}
          <Button variant="primary" disabled={entering} onClick={enter}>
            {t`进入工作台`}
            <Keys combo="Enter" />
          </Button>
        </div>
        <p className="kc-gate-hint">{t`点一下水面，喂鱼`}</p>
      </section>
    </main>
  )
}
