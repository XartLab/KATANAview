// SPDX-License-Identifier: AGPL-3.0-only
// 「按 K 线估算」标记（#394，决策记录 0032）：这次回放交易回放到的那一段没有逐笔，成交是按已收盘的 K 线估算的。
// 永久显示、不能关：面板头上、结果弹窗、交易列表、暂停着的列表里都带，悬浮写规则摘要。

export const ESTIMATE_TITLE =
  '这一段回放没有逐笔，成交按已收盘的 1 分钟（现货可能是 1 秒）K 线估算：开盘价离最高价近就走开→高→低→收，否则开→低→高→收；' +
  '止损按触发价成交，开盘就跳过的按开盘价；同一根里止盈止损都到价时算止损先成交；提交时正在走的那一根不参与。和真实成交会有出入。'

export function EstimateBadge() {
  return (
    <span className="kc-rt-estimate" title={ESTIMATE_TITLE}>
      按 K 线估算
    </span>
  )
}
