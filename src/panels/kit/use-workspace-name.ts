// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react'
import { workspaceName } from './workspace-name'

/** 界面上显示工作区名用：自动起的名字按当前语言翻；切语言、改翻译开关时用它的组件跟着重画。 */
export function useWorkspaceName(): typeof workspaceName {
  useLingui()
  return workspaceName
}
