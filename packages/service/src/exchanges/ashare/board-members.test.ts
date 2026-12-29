// SPDX-License-Identifier: AGPL-3.0-only

import { expect, it, vi } from 'vite-plus/test'
import { createBoardMembers } from './board-members.ts'

type Provider = Parameters<typeof createBoardMembers>[0]

it.each(['gn_hwqc', 'new_blhy', 'gn_5Ggn'])('板块代码 %s 直接拿去问上游，不当板块名去清单里找', async (code) => {
  const boards = vi.fn(async () => [])
  const asked: string[] = []
  // 只看问的是哪个地址，上游怎么回不要紧。
  const provider = new Proxy({} as Provider, {
    get: () => (url: unknown) => {
      asked.push(String(url))
      return Promise.reject(new Error('停在这里'))
    },
  })
  await expect(createBoardMembers(provider, { boards }).members(code)).rejects.toThrow('停在这里')
  expect(boards).not.toHaveBeenCalled()
  expect(asked[0]).toContain(code)
})
