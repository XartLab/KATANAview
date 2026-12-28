// SPDX-License-Identifier: AGPL-3.0-only

// 带正号的数字文本：画图 Worker 也用（All Prices、Bid/Ask Tape 的 Delta 列），所以这个文件不引翻译
// （scripts/worker-translation-purity.test.ts 守着 Worker 的依赖图里没有 t）。

/** 正数前面加 +（0 与写出来是 0 的不加），负数 formatQuantity 已带 -。 */
export const withPlus = (text: string, value: number): string => (value > 0 && /[1-9]/.test(text) ? `+${text}` : text)
