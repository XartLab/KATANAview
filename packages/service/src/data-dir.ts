// SPDX-License-Identifier: AGPL-3.0-only
// 服务的数据目录位置：从 web.ts 拆出来，让命令行（packs/cli.ts）不必引入整个服务。
import { homedir } from 'node:os'
import { join } from 'node:path'

const APP_DIR = 'katana-console'

/** 默认的数据目录：Windows 的 LOCALAPPDATA、macOS 的 Application Support、其余照 XDG。 */
export function defaultDataDir(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env) {
  if (platform === 'win32') return join(env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), APP_DIR)
  if (platform === 'darwin') return join(homedir(), 'Library', 'Application Support', APP_DIR)
  return join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), APP_DIR)
}
