// SPDX-License-Identifier: AGPL-3.0-only

// 有连接行管着的自定义数据源 id（#1658，连着与否都算）：它们是只供表格的源，别的这类源（A 股公开数据）服务报了就能用，
// 这些要连接开着才能用。由 connection.ts 的 openSourceIds 在算开着的数据源时写下，sources.ts 读。
// 单独成文件、不引任何翻译：sources.ts 在画图 Worker 与成交流 Worker 的依赖图里（scripts/worker-translation-purity.test.ts），
// 而 connection.ts 里有界面文案。

let gated: ReadonlySet<string> = new Set()

export function setConnectionGatedSources(next: ReadonlySet<string>): void {
  gated = next
}

export const connectionGatedSources = (): ReadonlySet<string> => gated
