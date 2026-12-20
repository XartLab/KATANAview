// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertBook } from '@katanaview/alerts'
import { useSelector } from '@tanstack/react-store'
import { useEffect } from 'react'
import { alertMirror, initialAlertMirror, type AlertMirrorState } from './alerts-mirror'

// 面板读价格告警镜像的入口（面板与 src/ui 不直接碰轮询）：用到的地方一起开着每秒一次的读，最后一个卸载才停。

const EMPTY = initialAlertMirror().book

/** 镜像的全部状态：要分清「还没读到 / 连不上 / 读到了」的地方用它（告警面板、建告警窗）。 */
export function useAlertMirror(): AlertMirrorState {
  useEffect(() => alertMirror.start(), [])
  return useSelector(alertMirror.store, (state) => state)
}

/** 现在的告警簿：只有这一刻读得到服务才有内容，连不上给空簿（不拿最后一次读到的旧簿冒充现在的）。 */
export function useAlertBook(): AlertBook {
  useEffect(() => alertMirror.start(), [])
  return useSelector(alertMirror.store, (state) => (state.link === 'online' ? state.book : EMPTY))
}
