// SPDX-License-Identifier: AGPL-3.0-only
// 内存里的保险箱（#405，只在开发 / 测试入口里有）：不经桌面外壳单独起的服务（pnpm dev:service、浏览器测试）没有系统钥匙串，
// 开发时又要能填一把假密钥走完整条流程，所以放一个不落盘的保险箱：服务一停就没了。
// 值存的是 JSON 文本（和文件保险箱一样经一次序列化，不会把调用方的对象引用留在里面）。
// 正式入口不引它（依赖规则 service-dev-only-via-dev-entry）：正式入口没有钥匙串就是「不可用」，不退到内存里装作能存。

import { MISSING, VaultError, type SecretVault } from '../secrets/vault.ts'

const NAME = /^[a-z][a-z0-9-]{0,47}$/

export function createMemoryVault(): SecretVault & { names(): string[] } {
  const stored = new Map<string, string>()
  const check = (name: string) => {
    if (!NAME.test(name)) throw new VaultError(`保险箱里的名字不合规矩：${name}`)
  }
  return {
    status: () => ({ state: 'ready' }),
    read(name) {
      check(name)
      const text = stored.get(name)
      if (text === undefined) return { ok: false, reason: 'missing', message: MISSING }
      return { ok: true, value: JSON.parse(text) as unknown }
    },
    write(name, value) {
      check(name)
      stored.set(name, JSON.stringify(value))
    },
    remove(name) {
      check(name)
      stored.delete(name)
    },
    list: () => [...stored.keys()].sort(),
    names: () => [...stored.keys()],
  }
}
