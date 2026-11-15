// SPDX-License-Identifier: AGPL-3.0-only
// 装载层的数字上限（#2057）。**全部「待定」**：没有实测，也没有上游规定，先取一个宽松的值挡住明显的滥用，
// 测量票 #2065 收齐真实扩展包的大小后再定。改一个数在这里改，不在各处散着写。
export const LIMITS = {
  /** 单个文件字节数：声明与帮助是几 KB 到几百 KB，WASM 指标脚本几百字节（0036 实测 212 字节）；4 MiB 同 0036 的 WASM 内存页上限。 */
  fileBytes: 4 * 1024 * 1024,
  /** 每个类别最多多少项（待定）。 */
  datasetEntries: 256,
  toolEntries: 256,
  boardEntries: 64,
  scriptEntries: 256,
  i18nEntries: 32,
  paletteEntries: 32,
  helpEntries: 256,
  /** 一份分析工具里最多多少个组件：同 `src/analysis/definition.ts` 的 MAX_COMPONENTS（200）。 */
  toolComponents: 200,
  boardPanes: 16,
  /** 一套配色最多多少个 token（待定）。 */
  paletteTokens: 1024,
  /** 清单里 network 域名、runner 命令、markets 的个数（待定）。 */
  permissionNetwork: 64,
  permissionRunner: 16,
  markets: 32,
  /** 包内文件路径的长度（待定）。 */
  pathChars: 256,
  /** 名字类字符串的长度（待定）。 */
  title: 200,
  name: 100,
  tokenName: 96,
  tokenValue: 200,
  /** 一次 pnpm 命令最长等多久（毫秒）：待定。git 依赖要先克隆，慢网络下几分钟都可能；先取 10 分钟，别让命令行永远挂着。 */
  pnpmTimeoutMs: 10 * 60_000,
  /** 热重载监听的去抖（毫秒）：待定；编辑器一次保存常触发几次事件。 */
  watchDebounceMs: 100,
} as const
