// SPDX-License-Identifier: AGPL-3.0-only
// 交易所的客户端委托号（OKX 的 clOrdId）：网关从台账委托号确定性地算出来，同一张委托重试永远是同一个号，交易所拒重复，不会下两次；
// 重连以后也能按它认领结果未知的订单（#407 第 3 条，ADR 0029 第 7 节）。
// OKX 对 clOrdId 的规则：字母开头、1 到 32 位字母数字（OKX v5 文档 Trade → Place order 的 clOrdId，读自记忆，待核对）。
// 做法照 NautilusTrader 的 OKX 适配器（ClientOrderId 直接当 clOrdId，超过 32 位按规则截断；
// 2026-11-07 读自 https://nautilustrader.io/docs/latest/integrations/okx/ 的 Order types / client order IDs 一节，待核对）。

const MAX = 32

/** 台账委托号 → clOrdId：k 打头，去掉非字母数字，截到 32 位。 */
export const clientOrderIdOf = (orderId: string): string => `k${orderId.replace(/[^A-Za-z0-9]/g, '')}`.slice(0, MAX)
