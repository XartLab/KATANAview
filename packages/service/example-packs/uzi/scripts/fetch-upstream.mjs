// SPDX-License-Identifier: MIT
// 按钉死的提交克隆 UZI-Skill（2233admin/UZI-Skill，MIT）到 vendor/UZI-Skill；不改上游。需要 git；UZI 自己还要 Python 与 requirements.txt（含 akshare）。
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PINNED_COMMIT } from '../runner/uzi.mjs'

const target = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'UZI-Skill')
if (!existsSync(target))
  execFileSync('git', ['clone', 'https://github.com/2233admin/UZI-Skill.git', target], { stdio: 'inherit' })
execFileSync('git', ['-C', target, 'checkout', '--detach', PINNED_COMMIT], { stdio: 'inherit' })
console.log(`UZI-Skill at ${PINNED_COMMIT} in ${target}; next: pip install -r ${join(target, 'requirements.txt')}`)
