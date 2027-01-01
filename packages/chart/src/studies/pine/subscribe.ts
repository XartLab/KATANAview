// SPDX-License-Identifier: AGPL-3.0-only

const listeners = new Set<() => void>()

/** 指标算法下载完时调；图表面板据此让引擎重算。 */
export function subscribeStudyModules(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function notifyStudyModules(): void {
  for (const listener of listeners) listener()
}
