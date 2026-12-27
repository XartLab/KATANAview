// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
execFileSync('cargo', ['build', '--release', '--features', 'node'], { cwd: root, stdio: 'inherit' })
const ext = process.platform === 'darwin' ? 'dylib' : process.platform === 'win32' ? 'dll' : 'so'
const prefix = process.platform === 'win32' ? '' : 'lib'
const built = resolve(root, 'target', 'release', `${prefix}katana_replay_engine.${ext}`)
const destDir = resolve(root, 'native')
mkdirSync(destDir, { recursive: true })
const dest = resolve(destDir, `replay-engine.${process.platform}-${process.arch}.node`)
copyFileSync(built, dest)
console.log(`Built native addon: ${dest}`)
