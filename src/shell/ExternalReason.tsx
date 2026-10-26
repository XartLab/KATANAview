// SPDX-License-Identifier: AGPL-3.0-only
import { useExternalReason } from './use-external-reason'

/** 待确认卡片上的原因（#713）：Agent 本轮读过外部内容才进待确认的，写「本轮读过外部内容：新闻」；不是就不画。 */
export function ExternalReason({ ids }: { ids: readonly string[] | undefined }) {
  const reason = useExternalReason(ids)
  return reason ? <small className="kc-external-reason">{reason}</small> : null
}
