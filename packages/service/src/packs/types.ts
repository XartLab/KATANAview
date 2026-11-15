// SPDX-License-Identifier: AGPL-3.0-only
// 扩展包装载层的公开接口（决策记录 0052，#2057）：类别注册表。
// `contributes` 的每一类（datasets、tools、boards、scripts、i18n、palettes、help，以及 M3 的 runners、M5 的 widgets）
// 各由一个「类别」登记自己的清单 schema 与装载、撤销；装载层只认这几个接口，不认任何一类的内容。
// 登记项的撤销由注册表保证：类别的 load 返回它登记的项，卸载时注册表把这些项原样摘掉，再调类别给的 dispose（关进程、断连接之类）。
import type { z } from 'zod'

export type Awaitable<T> = T | Promise<T>
/** 撤销函数：卸载与热重载时调；调几次都只生效一次。 */
export type Undo = () => Awaitable<void>

/** 扩展接口版本：清单的 `api` 只认这一个值；大版本变了直接换，不兼容（#2056「不做」）。 */
export const PACK_API = '1'

/** 清单里申请的权限。没有 trade：扩展永远不能下单、读账户、读密钥（0029）。 */
export type PackPermissions = {
  /** 允许连的域名（小写、不带端口与路径）。 */
  network: readonly string[]
  /** 允许起的运行器命令（可执行文件名，如 python3、node）。 */
  runner: readonly string[]
}

/** 一个扩展包是谁：id、版本、目录、它申请的权限。装载时传给每个类别。 */
export type PackIdentity = {
  readonly id: string
  readonly version: string
  /** 包目录的绝对路径（已解开符号链接）。 */
  readonly dir: string
  readonly permissions: PackPermissions
}

/** 读包里的文件：路径相对包目录，出了包目录、绝对路径、符号链接指到包外的一律拒绝。 */
export type PackFiles = {
  readText(path: string): Promise<string>
  readBytes(path: string): Promise<Uint8Array>
}

export type LoadContext = {
  readonly pack: PackIdentity
  readonly files: PackFiles
}

/** 类别登记的一项。`id` 在一个类别里全局唯一（两个包登记同一个 id 会被拒绝）。 */
export type PackItem = { id: string; data: unknown }

export type LoadResult = {
  /** 这次登记的项：注册表负责放进表里，卸载时摘掉。 */
  items: readonly PackItem[]
  /** 项之外还要收拾的东西（运行器进程、定时器）；卸载与热重载时调。 */
  dispose?: Undo
}

/** 一个类别要的权限（从它那一段清单里读出来）：装之前给人看，也据此查清单有没有声明。 */
export type PermissionNeeds = { network?: readonly string[]; runner?: readonly string[] }

export type PackCategory<Value = unknown> = {
  /** `contributes` 里的键。 */
  name: string
  /** 清单里这一段的 schema。校验不过的错误带着路径回给人。 */
  schema: z.ZodType<Value>
  /** 同一个包里要排在这些类别之后装（卸载时反过来）。 */
  after?: readonly string[]
  /** 这一段要用哪些网络域名与运行器命令；没写的权限一律拒绝。 */
  needs?(value: Value, files: PackFiles): Awaitable<PermissionNeeds>
  load(value: Value, context: LoadContext): Awaitable<LoadResult>
}

/** 登记表里的一行：补丁文件改过的行 `layers` 里多一个 `patch`。 */
export type RegisteredItem = {
  category: string
  /** 项的 id（类别内唯一）。 */
  id: string
  pack: string
  data: unknown
  /** 这一行从哪几层来，先到后：`pack:<id>`、`profile:<名字>`、`patch`。 */
  layers: readonly string[]
}

/** 补丁文件的一行（照 DSH 的用户补丁层）：按「类别/项 id」改一行，不用 fork 扩展包。 */
export type PatchRow = {
  /** 摘掉这一行（登记表里看不到，--dump 里仍列出并标明）。 */
  disabled?: boolean
  /** 盖在这一行 data 上的字段（对象逐层合并，别的类型整个替换）。 */
  set?: Record<string, unknown>
}
export type PackPatch = Readonly<Record<string, PatchRow>>

export type DumpRow = RegisteredItem & { disabled: boolean }

export type PackStatus =
  | {
      id: string
      version: string
      dir: string
      state: 'active'
      permissions: PackPermissions
      contributes: Readonly<Record<string, number>>
    }
  | { id: string; version: string | null; dir: string; state: 'failed'; error: string }

/** 装之前给人看的东西：包是谁、要什么权限、登记什么。 */
export type PackInspection = {
  id: string
  version: string
  markets: readonly string[]
  permissions: PackPermissions
  contributes: Readonly<Record<string, number>>
}

export type PackRegistry = {
  /** 只读清单并校验（含权限覆盖），不登记；不合格抛 PackError。装之前拿它给人确认权限。 */
  inspect(dir: string): Promise<PackInspection>
  /** 登记一个类别；返回撤销函数。名字重复报错。已装的包不会补装新类别（先登记类别，后装包）。 */
  registerCategory<Value>(category: PackCategory<Value>): Undo
  categories(): string[]
  /** 装：读 `dir/package.json` 的 `katana` 字段、校验、登记。失败不留半个包（已登记的一并撤销）并抛 PackError。 */
  load(dir: string): Promise<PackStatus & { state: 'active' }>
  /** 卸载：撤销这个包登记的所有项。没装的 id 抛 PackError。 */
  unload(id: string): Promise<void>
  /** 热重载：重读目录、先卸载再装；新清单不合格时包进入 failed、原来的项已撤销（开发模式的行为）。 */
  reload(id: string): Promise<PackStatus>
  list(): PackStatus[]
  /** 按类别取登记项（不给类别是全部）。 */
  items(category?: string): RegisteredItem[]
  get(category: string, id: string): RegisteredItem | undefined
  /** 登记表发生变化（装、卸载、热重载、补丁）时调；返回撤销函数。 */
  onChange(listener: () => void): Undo
  /** 换补丁层；已登记的项不用重装，下一次读就是新的。 */
  setPatch(patch: PackPatch): void
  /** 登记表的每一行从哪几层来，含被补丁摘掉的（--dump 用）。 */
  dump(): DumpRow[]
  /** 变化计数：每次登记表变化加一，给前端判断要不要重取。 */
  readonly revision: number
  /** 全部卸载并停止监听。 */
  dispose(): Promise<void>
}

/** 装载层的错误：message 是一句人能看懂的话，`problems` 是逐项的问题（路径加原因）。 */
export class PackError extends Error {
  readonly problems: readonly string[]
  constructor(message: string, problems: readonly string[] = []) {
    super(problems.length > 0 ? `${message}\n${problems.map((line) => `  - ${line}`).join('\n')}` : message)
    this.name = 'PackError'
    this.problems = problems
  }
}
