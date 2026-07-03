'use client'

// SourceStatusBar —— 顶部系统状态条：数据源 / 案例 / 协议 / 序列 / 回放速率 / 质量
// 消费 lib/kd-feed.ts 的 subscribeFeedStatus（签名冻结），seq 随主时钟跳动。
// 系统状态色调（蓝青），非品牌金色——与 command-bar 右侧时钟并列，占用此前的空白区。

import { useEffect, useState } from 'react'
import { getFeedStatus, subscribeFeedStatus, type FeedStatus } from '@/lib/kd-feed'

export function SourceStatusBar({ caseId }: { caseId: string }) {
  const [status, setStatus] = useState<FeedStatus>(() => getFeedStatus())

  useEffect(() => {
    return subscribeFeedStatus(setStatus)
  }, [])

  return (
    <div className="kd-source-status" role="status" aria-label="数据源状态">
      <span className="kd-source-seg kd-source-mode">
        <md-icon aria-hidden="true">sensors</md-icon>
        SOURCE {status.mode}
      </span>
      <span className="kd-source-sep" aria-hidden="true">·</span>
      <span className="kd-source-seg">CASE {caseId}</span>
      <span className="kd-source-sep" aria-hidden="true">·</span>
      <span className="kd-source-seg">PROTO {status.protocol}</span>
      <span className="kd-source-sep" aria-hidden="true">·</span>
      <span className="kd-source-seg kd-source-seq num">SEQ {status.seq}</span>
      <span className="kd-source-sep" aria-hidden="true">·</span>
      <span className="kd-source-seg">CLOCK {status.clock.toFixed(1)}x</span>
      <span className="kd-source-sep" aria-hidden="true">·</span>
      <span className="kd-source-seg kd-source-quality">QUALITY {status.quality}</span>
    </div>
  )
}
