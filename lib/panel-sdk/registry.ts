// 面板注册表 —— 单例。面板定义在此登记，Dock 表面按 type 实例化。
import type { PanelDefinition } from './types'

class PanelRegistryImpl {
  private map = new Map<string, PanelDefinition>()

  register(def: PanelDefinition) {
    this.map.set(def.type, def)
  }

  registerAll(defs: PanelDefinition[]) {
    for (const d of defs) this.register(d)
  }

  get(type: string): PanelDefinition | undefined {
    return this.map.get(type)
  }

  has(type: string): boolean {
    return this.map.has(type)
  }

  list(): PanelDefinition[] {
    return [...this.map.values()]
  }

  byCategory(): Record<string, PanelDefinition[]> {
    const out: Record<string, PanelDefinition[]> = {}
    for (const d of this.map.values()) {
      ;(out[d.category] ??= []).push(d)
    }
    return out
  }
}

export const PanelRegistry = new PanelRegistryImpl()
export type { PanelDefinition }
