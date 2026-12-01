// SPDX-License-Identifier: AGPL-3.0-only

// 看板格里「没有数据源提供」的一行：点阵小标签加一句大白话，不放按钮（入口只在看板顶上的横幅里给一次），不写数据集编号。
export function TileLack({ tag, text }: { tag: string; text: string }) {
  return (
    <div className="kc-board-lack" role="status">
      <span className="kc-board-lack-tag">{tag}</span>
      <span className="kc-board-lack-text">{text}</span>
    </div>
  )
}
