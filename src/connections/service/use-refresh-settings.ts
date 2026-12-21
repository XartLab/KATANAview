// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useEffect } from 'react'
import { panelRefreshOn, refreshSettings, type PanelRefreshKey, type RefreshState } from './refresh-settings'

// 面板与设置页读行情刷新设置的入口：用到的地方一起跟着本机服务读，最后一个卸载才停。

/** 设置页用：设置、落不落盘、读到没有。 */
export function useRefreshSettings(): RefreshState {
  useEffect(() => refreshSettings.start(), [])
  return useSelector(refreshSettings.store, (state) => state)
}

/** 面板用：这个面板现在要不要自动刷新。从没读到过设置时是真（照常刷新）；假时面板只在打开时取一次。 */
export function usePanelRefresh(key: PanelRefreshKey): boolean {
  useEffect(() => refreshSettings.start(), [])
  return useSelector(refreshSettings.store, (state) => panelRefreshOn(state.settings, key))
}
