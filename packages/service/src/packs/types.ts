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

/** 读包里的文件：路径相对包目录，出了包目录、绝对路径、符号链接指到包外的一律拒绝；读之前先 stat，超限或不是普通文件不读。 */
export type PackFiles = {
  readText(path: string): Promise<string>
  readBytes(path: string): Promise<Uint8Array>
  /** 文件在包内的绝对路径（已解开符号链接，越界拒绝），给要按路径提供静态资源的类别（M5）。 */
  resolve(path: string): Promise<string>
  /** 文件内容的 sha256（十六进制），流式算，不整份读进内存；给带内容哈希的资源地址用。 */
  hash(path: string): Promise<string>
}

/** 装载层的日志：类别和装载层都写这里；每条自带「包/类别」前缀。 */
export type PackLog = {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
}

export type LoadContext = {
  readonly pack: PackIdentity
  readonly files: PackFiles
  readonly log: PackLog
  /** 包卸载或热重载开始时中止：进行中的请求、定时任务看它收尾；之后 `update` 是空操作。 */
  readonly signal: AbortSignal
  /**
   * 装载之后原子地换掉**本类别、本包**的全部项（M3 的运行器在崩溃、恢复、任务完成时更新状态）：
   * 算出与现有项的差集一次换完，监听方只看到一次变化，不会有「全空」的中间态。不能写别的类别、别的包。
   * `load` 返回之前调用：不抛，缓存起来，load 返回后以它为准、随提交一起进表（同一次通知）；包卸载后调用什么都不做。项 id 在包内、类别内唯一。
   */
  update(items: readonly PackItem[]): void
}

/** 类别登记的一项。`id` 只要求在「包 + 类别」内唯一：两个包可以各有一个同名项（用 `<包>/<id>` 区分）。 */
export type PackItem = { id: string; data: unknown }

export type LoadResult = {
  /** 这次登记的项：注册表负责放进表里，卸载时摘掉。 */
  items: readonly PackItem[]
  /**
   * 项之外还要收拾的东西（运行器进程、定时器）；卸载与热重载时调。
   * 热重载先装新的、再拆旧的：新旧两份资源会短暂并存（复审实测并发峰值 2），类别要按此设计（端口、文件锁、单例别假定独占）。
   */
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
  /** 项自己的 id（在这个包的这个类别内唯一）；对外引用写 `<pack>/<id>`。 */
  id: string
  pack: string
  data: unknown
  /** 这一行从哪几层来，先到后：`pack:<id>`、`profile:<名字>`、`patch`。 */
  layers: readonly string[]
}

/** 补丁文件的一行（照 DSH 的用户补丁层）：按「类别/包/项 id」改一行，不用 fork 扩展包。 */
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
  | {
      id: string
      version: string | null
      dir: string
      state: 'failed'
      error: string
      /** 清单的权限比人确认过的多：包没装载，等人重新确认（`katana packs confirm`）。 */
      needsConfirmation?: PackPermissions
    }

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
  /**
   * 装：读 `dir/package.json` 的 `katana` 字段、校验、登记。失败不留半个包（已装载的类别一并撤销）并抛 PackError。
   * 给了 `confirmed`（人确认过的权限）而清单申请的比它多，包不装载，状态写「权限变了，待确认」。
   */
  load(dir: string, options?: { confirmed?: PackPermissions }): Promise<PackStatus & { state: 'active' }>
  /** 卸载：撤销这个包登记的所有项。没装的 id 抛 PackError。 */
  unload(id: string): Promise<void>
  /**
   * 热重载：重读目录，新内容全部装好后一次换掉旧的（监听方只看到一次变化，登记表没有「全空」的中间态），再撤销旧的。
   * 新清单不合格时包进入 failed、旧的项撤销（开发模式的行为）。权限比确认过的多也进 failed。
   */
  reload(id: string, options?: { confirmed?: PackPermissions }): Promise<PackStatus>
  list(): PackStatus[]
  /** 按类别（和包）取登记项；都不给是全部。 */
  items(category?: string, pack?: string): RegisteredItem[]
  /** 键是（类别、包、项 id）。 */
  get(category: string, pack: string, id: string): RegisteredItem | undefined
  /** 清单的 JSON Schema（草稿 7）：外壳加上已登记类别各自的 schema，给作者文档与编辑器补全。 */
  jsonSchema(): Record<string, unknown>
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
