// SPDX-License-Identifier: AGPL-3.0-only
// 前端插件宿主的契约（决策记录 0056 第 2 步）。只有随应用发的内置包走这条进程内的路；外来的包仍然只能经 0052、0055 的声明式 / 沙箱通道。

/** 撤销：调几次都只生效一次。 */
export type Undo = () => void

/** 一个扩展点：名字加登记项的类型。规范（T）留在它所在的那一层，宿主只认名字。 */
export type ExtensionPoint<T> = { readonly name: string; readonly __type?: T }

export function definePoint<T>(name: string): ExtensionPoint<T> {
  return { name }
}

/** 登记表的一行。键是（扩展点、项 id）；同一个扩展点里 id 重复报错。 */
export type Registered<T> = {
  readonly point: string
  readonly id: string
  readonly pack: string
  readonly value: T
  /** 这一行从哪几层来：pack:<id>，以后还有 profile:<名字>、patch（同服务端 RegisteredItem.layers）。 */
  readonly layers: readonly string[]
}

export type PackInfo = { readonly id: string; readonly version: string; readonly builtin: boolean }

export type PluginContext = {
  readonly pack: PackInfo
  /** 登记一项。返回撤销；包停用时宿主替它撤销，不用自己记。 */
  register<T>(point: ExtensionPoint<T>, id: string, value: T): Undo
  /** 登记项之外要收拾的东西（订阅、定时器）；停用时按登记的反序调用。 */
  onDispose(undo: Undo): void
}

export type Plugin = PackInfo & {
  /** 要排在这些包之后激活（停用时反过来）；同服务端 PackCategory.after。只在 activateAll 里起作用。 */
  readonly after?: readonly string[]
  /** 同步：面板的规范在渲染里同步读，激活不能是异步的。 */
  activate(ctx: PluginContext): void
}

export type DumpRow = Registered<unknown> & {
  /** 被补丁摘掉的；补丁还没接前端，现在恒为 false。 */
  readonly disabled: boolean
}

export type PluginHost = {
  /** 激活一个包；中途抛错就把它已经登记的全撤掉再抛。重复激活报错。 */
  activate(plugin: Plugin): void
  /** 按 `after` 排好次序后逐个激活；`after` 指向不在这批里的包时忽略，成环报错。某个包失败，已激活的这批整体撤回再抛。 */
  activateAll(plugins: readonly Plugin[]): void
  /** 停用一个包：它的登记项与 onDispose 全部撤掉。没激活的包调用是空操作。 */
  deactivate(id: string): void
  /** 激活中的包，按激活次序。 */
  packs(): readonly PackInfo[]
  get<T>(point: ExtensionPoint<T>, id: string): Registered<T> | undefined
  /** 某个扩展点的全部登记项，按登记次序。登记表没变时返回同一个数组。 */
  items<T>(point: ExtensionPoint<T>): readonly Registered<T>[]
  /** 登记表变了就调（一次激活或停用只调一次）；给 useSyncExternalStore 用。 */
  subscribe(listener: () => void): Undo
  /** 登记表每变一次加一。 */
  readonly revision: number
  /** 每一行从哪来，含被补丁摘掉的。 */
  dump(): readonly DumpRow[]
}
