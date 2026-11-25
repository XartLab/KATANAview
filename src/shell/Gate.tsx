// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from 'react'
import { localService, type LocalServiceMonitor } from '../connections/local-service'
import { useWorkspaceName } from '../panels/kit/use-workspace-name'
import type { ConsoleController } from '../workspace/store'
import { Button } from '../ui/Button'
import { Keys } from '../ui/Keys'
import { Lcd } from '../ui/Lcd'
import { Led } from '../ui/Led'
import { KoiPond } from '../ui/koi-pond/KoiPond'
import { describeGate, ENTER_KEY, gateWorkspaces, moveGateSelection, selectedGateWorkspace } from './gate-model'
import { useLocalService, useServiceLink } from './LocalServiceStatus'

// 开屏页（#1350，规格 #1328）：全屏的锦鲤池，正中偏上一块面板说本机服务现在怎么样、坏了怎么修，回车进最近的工作区。
// 不是登录表单：网页版的身份由一次性登录链接换会话 cookie 完成（决策记录 0035）。鱼跟连接状态联动（gate-model.ts 的 mood）。
// 面板写 data-koi-avoid：鱼绕开它、游到下面变暗。一屏一组角括号（signature.md），不用扫描线与警示条纹。
// 这一页的背景是会动的，是 motion.md §7「背景永远静止」与 §5 时长上限的例外，只在这一页（用户 2026-10-27 定，docs/decisions.md）。
// 连上本机服务后列出本机的工作区（#1351）：最近用过的在最上，被别的窗口占着的标「在其他窗口」；↑ ↓ 选、回车或点一行进入，
// 默认选中最近一个没被占着的（gate-model.ts）。没连上时不列，回车照旧进最近的。列表是自选的行皮（kc-wl-row）。

const PANEL_ID = 'kc-gate-panel'
const INTERACTIVE = 'a, button, input, textarea, select, [role="button"], [contenteditable="true"]'
/** 方向键在这些里面是它们自己的（移光标、改值）。 */
const TEXT_FIELD = 'input, textarea, select, [contenteditable="true"]'
const optionId = (workspaceId: string) => `kc-gate-ws-${workspaceId}`

export function Gate({
  onEnter,
  controller,
  monitor,
}: {
  /** 进工作区：给了 id 进它；没给（没连上、没有可选的）由路由挑最近且没被占着的。 */
  onEnter: (workspaceId?: string) => void | Promise<void>
  controller: ConsoleController
  monitor?: LocalServiceMonitor
}) {
  const { t } = useLingui()
  const service = useLocalService(monitor)
  const link = useServiceLink()
  const source = monitor ?? localService
  const view = describeGate(service, link, source.endpoint()?.url ?? null)
  const [entering, setEntering] = useState(false)

  // 本机的工作区与谁占着哪个：占着的窗口可能刚关，打开这一页时重新问一遍。
  const nameOf = useWorkspaceName()
  const workspace = useSelector(controller.store, (state) => state.workspace)
  const elsewhere = useSyncExternalStore(controller.locks.subscribe, controller.locks.elsewhere)
  useEffect(() => {
    void controller.locks.refresh()
  }, [controller])
  const rows = useMemo(() => gateWorkspaces(workspace, elsewhere), [workspace, elsewhere])
  const listed = service.status === 'connected' && rows.length > 0
  const [picked, setPicked] = useState<string | null>(null)
  const selected = listed ? selectedGateWorkspace(rows, picked) : null

  const enter = (workspaceId: string | null = selected) => {
    if (entering) return
    setEntering(true)
    void Promise.resolve(onEnter(workspaceId ?? undefined)).finally(() => setEntering(false))
  }
  const move = useEffectEvent((step: 1 | -1) => {
    if (listed) setPicked(moveGateSelection(rows, selected, step))
  })
  // useEffectEvent 只能在 effect 里调用，不能当 onClick 传给按钮：按钮用上面的普通函数。
  const enterByKey = useEffectEvent(() => enter())
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !event.defaultPrevented) {
        if (event.target instanceof Element && event.target.closest(TEXT_FIELD)) return
        event.preventDefault()
        move(event.key === 'ArrowDown' ? 1 : -1)
        return
      }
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
        <h1 className="kc-gate-mark">KATANA</h1>
        <p className="kc-gate-status" role="status">
          <span aria-hidden="true">
            <Led state={view.led} label={view.title} />
          </span>
          <span id="kc-gate-title" data-kind={view.kind}>
            {view.title}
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
        {listed && (
          // 点一行就进；方向键在页面上任何地方都能选（焦点不用先进列表）。data-koi-ignore：点在列表上不是喂鱼。
          <div
            role="listbox"
            aria-label={t`工作区`}
            className="kc-wl-grid is-compact kc-gate-workspaces"
            tabIndex={0}
            aria-activedescendant={selected === null ? undefined : optionId(selected)}
            data-koi-ignore
          >
            {rows.map(({ workspace: item, taken }) => (
              <div
                key={item.id}
                id={optionId(item.id)}
                role="option"
                aria-selected={item.id === selected}
                className={item.id === selected ? 'kc-wl-row is-selected is-cursor' : 'kc-wl-row'}
                onClick={() => {
                  setPicked(item.id)
                  enter(item.id)
                }}
              >
                <span className="kc-wl-col">{nameOf(item)}</span>
                <span className="kc-wl-col is-end">{taken ? t`在其他窗口` : ''}</span>
              </div>
            ))}
          </div>
        )}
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
          <Button variant="primary" disabled={entering} onClick={() => enter()}>
            {t`进入工作台`}
            <Keys combo="Enter" />
          </Button>
        </div>
        <p className="kc-gate-hint">{t`点一下水面，喂鱼`}</p>
      </section>
    </main>
  )
}
