// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { connectionAccountName } from '../../connections/connect/account-names'

/** 外部下单告警的正文：几个账户同时连着，要写明是哪个账户的。 */
export function externalOrderText({ account, message }: { account?: string; message: string }): string {
  if (account === undefined) return message
  const name = connectionAccountName(account) ?? account
  return t`账户「${name}」：${message}`
}
