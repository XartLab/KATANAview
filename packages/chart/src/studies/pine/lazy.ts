// SPDX-License-Identifier: AGPL-3.0-only
import { emptyOutput, type StudyDef } from '../types'
import { pineStudy, type PineModule } from './adapter'
import { notifyStudyModules } from './subscribe'

export { subscribeStudyModules } from './subscribe'

export type LazyPineEntry<Id extends string> = {
  readonly id: string
  readonly moduleId?: Id
  readonly title: string
  readonly short: string
  readonly overlay: boolean
  readonly notes?: readonly (readonly [key: string, text: string])[]
}

/** 一组按需下载算法的 Pine 指标：首屏只挂元数据壳子，首次算到或显式 load 时下载模块并通知订阅者重算。 */
export function createLazyPineGroup<Id extends string>(
  importModules: () => Promise<Record<Id, PineModule>>,
  label: string,
) {
  let modules: Record<Id, PineModule> | undefined
  let loading: Promise<void> | undefined
  let warned = false

  function load(): Promise<void> {
    loading ??= importModules().then(
      (loaded) => {
        modules = loaded
        notifyStudyModules()
      },
      (error: unknown) => {
        loading = undefined
        throw error
      },
    )
    return loading
  }

  function study(entry: LazyPineEntry<Id>): StudyDef {
    const { id, title, short, overlay } = entry
    const moduleKey = (entry.moduleId ?? id) as Id
    let made: StudyDef | undefined
    const real = () => (made ??= modules && pineStudy(id, title, short, modules[moduleKey]))
    return {
      id,
      title,
      short,
      overlay,
      precision: overlay ? null : 2,
      ...(entry.notes ? { notes: entry.notes } : {}),
      get inputs() {
        return real()?.inputs ?? []
      },
      ready: () => modules !== undefined,
      load,
      compute(bars, inputs, env) {
        const def = real()
        if (def) return def.compute(bars, inputs, env)
        // 下载失败的下次重算再试；实时行情每一笔都重算，只记第一次。
        load().catch((error: unknown) => {
          if (!warned) console.warn(`${label}: download failed`, error)
          warned = true
        })
        return emptyOutput()
      },
    }
  }

  return { load, study }
}
