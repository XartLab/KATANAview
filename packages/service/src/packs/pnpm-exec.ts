// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from 'node:child_process'

// Windows 上 pnpm 是 `pnpm.cmd`，execFile 直接调会报 ENOENT，只能经 cmd.exe。
// 引号里 `& | < > ^` 都是字面值；`" % !` 和换行引号挡不住，带这些字符的参数直接拒绝。
export function windowsCommandLine(args: readonly string[]): string {
  const quoted = args.map((arg) => {
    if (/["%!\r\n]/.test(arg)) throw new Error(`参数里有不能传给 pnpm 的字符：${arg}`)
    return `"${arg.replace(/\\+$/, '$&$&')}"`
  })
  return ['pnpm', ...quoted].join(' ')
}

export function execPnpm(
  args: readonly string[],
  options: { cwd: string; timeout?: number },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const done = (error: Error | null, stdout: string, stderr: string) => {
      if (error) reject(Object.assign(error, { stdout, stderr }))
      else resolve({ stdout, stderr })
    }
    if (process.platform === 'win32') execFile(windowsCommandLine(args), { ...options, shell: true }, done)
    else execFile('pnpm', [...args], options, done)
  })
}
