// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from 'node:child_process'
import { signalTree } from '../runners/process-tree.ts'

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
    const win = process.platform === 'win32'
    // cmd.exe 默认先在当前目录找命令：包目录里放一个 pnpm.cmd 就会被执行，这个变量关掉那条查找。
    const env = { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' }
    // POSIX 上 detached 让子进程自成进程组，超时才能整组杀。
    const child = win
      ? spawn(windowsCommandLine(args), { cwd: options.cwd, env, shell: true, windowsHide: true })
      : spawn('pnpm', [...args], { cwd: options.cwd, env, detached: true })
    let stdout = ''
    let stderr = ''
    let failure: Error | undefined
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))
    // 超时要杀整棵树：只杀 cmd.exe 的话 pnpm 还在改目录，调用方紧接着的撤回会和它撞上。
    const timer =
      options.timeout === undefined
        ? undefined
        : setTimeout(() => {
            failure = new Error(`超过 ${options.timeout} 毫秒没跑完，已结束`)
            if (child.pid !== undefined) signalTree(child.pid, 'SIGKILL')
          }, options.timeout)
    child.on('error', (error) => (failure = error))
    // close 在进程退出且输出管道都关了之后才来：到这里树上没有还在写的进程了。
    child.on('close', (code) => {
      clearTimeout(timer)
      if (!failure && code !== 0) failure = new Error(`pnpm 退出码 ${code}`)
      if (failure) reject(Object.assign(failure, { stdout, stderr }))
      else resolve({ stdout, stderr })
    })
  })
}
