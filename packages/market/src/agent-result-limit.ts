// SPDX-License-Identifier: AGPL-3.0-only

// 一次工具结果最多交回多少字：起步值（待定，没有实测；测量票 #2385）。服务收的请求体上限是 1 MiB（packages/service/src/page-calls/route.ts），
// 这里留够余量。自带助手与 MCP 共用同一张工具表（决策记录 0060），无人值守运行里本机服务直接执行的四个只读数据集工具也用它（决策记录 0064），
// 所以这一个数管页面与服务两边；放在市场包里（非 wire 子路径），两边都引这一份。
export const MAX_RESULT_CHARS = 200_000

/** 给结果里「行以外的部分」（出处、说明、字段）留的字数：起步值（待定，测量票 #2385）。出处几百字、说明一两百字，留 4000 是宽裕的。 */
const RESERVED_CHARS = 4_000

/**
 * 一张表的行能放进预算的有几行（头一个估计，按每行自己的 JSON 字数；外部内容拼成字符串后转义会变长，
 * 最终以整个结果序列化后的长度为准，见 agent-datasets.ts 的 readAgentDataset）：从头数，放不下的这一行与后面的不要（只截尾，不跳着取，免得模型把没取到的当成没有）。
 * 一行都放不下返回 0。
 */
export function rowsThatFit(rows: readonly unknown[], budget = MAX_RESULT_CHARS - RESERVED_CHARS): number {
  let used = 0
  for (let index = 0; index < rows.length; index += 1) {
    // +1：行与行之间的逗号（外部内容里是换行）。
    used += (JSON.stringify(rows[index])?.length ?? 4) + 1
    if (used > budget) return index
  }
  return rows.length
}
