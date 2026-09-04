'use client'

// useHotkeys —— HotkeyRegistry 的唯一 window 接线点（issue #20）。
// 薄 hook：把 lib/hotkey-registry.ts 的纯逻辑（resolveDispatch）接到真实 keydown/keyup 事件上，
// 不在这里塞任何业务分支——具体某个 binding.id 触发后要做什么，由调用方传入的 onDispatch 决定。
//
// 输入框聚焦守卫：判断 target 是否为 <input>/<textarea>/[contenteditable]，对齐文档
// "输入框聚焦时热键不抢（除 Esc 类）"的要求。
// hold 语义（tempReduceOnly 等）：keydown 触发 onDispatch(binding, 'down')，keyup 触发
// onDispatch(binding, 'up')；非 hold 绑定只在 keydown 触发一次 'down'，不理会 keyup。

import { useEffect, useRef } from 'react'
import {
  comboFromEvent,
  resolveDispatch,
  type DispatchContext,
  type HotkeyBinding,
  type HotkeyRegistry,
} from '@/lib/hotkey-registry'

export type HotkeyPhase = 'down' | 'up'

export function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  // Material Web 的 md-outlined-text-field 是自定义元素，内部 shadow DOM 里才是真正的 <input>，
  // 但 keydown 事件会从其自定义元素上冒泡，tagName 形如 'MD-OUTLINED-TEXT-FIELD'
  if (tag.startsWith('MD-') && tag.includes('FIELD')) return true
  return false
}

export function useHotkeys(
  registry: HotkeyRegistry,
  focusedPanelType: string | null,
  dispatchCtx: Omit<DispatchContext, 'isTextInputFocused'>,
  onDispatch: (binding: HotkeyBinding, phase: HotkeyPhase, event: KeyboardEvent) => void,
) {
  // 用 ref 持有最新闭包依赖，避免每次 registry/focusedPanelType 变化都拆装 window 监听器
  const stateRef = useRef({ registry, focusedPanelType, dispatchCtx, onDispatch })
  useEffect(() => {
    stateRef.current = { registry, focusedPanelType, dispatchCtx, onDispatch }
  }, [registry, focusedPanelType, dispatchCtx, onDispatch])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const { registry, focusedPanelType, dispatchCtx, onDispatch } = stateRef.current
      const combo = comboFromEvent(e)
      const decision = resolveDispatch(registry, combo, focusedPanelType, {
        ...dispatchCtx,
        isTextInputFocused: isTextInputTarget(e.target),
      })
      if (!decision.should) return
      onDispatch(decision.binding, 'down', e)
    }
    function onKeyUp(e: KeyboardEvent) {
      const { registry, focusedPanelType, onDispatch } = stateRef.current
      const combo = comboFromEvent(e)
      const binding = registry.resolve(combo, focusedPanelType)
      if (!binding?.hold) return
      onDispatch(binding, 'up', e)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])
}
