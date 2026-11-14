// SPDX-License-Identifier: AGPL-3.0-only
import { LINK_GROUPS as PACKAGE_LINK_GROUPS } from '@katana-ui/react'
import { describe, expect, it } from 'vite-plus/test'
import { LINK_GROUPS } from './link-groups'

describe('联动组字母表', () => {
  it('跟 @katana-ui/react 的 LINK_GROUPS 一致', () => {
    expect([...LINK_GROUPS]).toEqual([...PACKAGE_LINK_GROUPS])
  })
})
