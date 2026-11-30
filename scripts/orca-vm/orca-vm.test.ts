// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'

// .mjs 是纯 JS，TS 侧不能 import（allowJs 关着），只能当子进程跑。
const scriptPath = fileURLToPath(new URL('./orca-vm.mjs', import.meta.url))

const credentialRequest = 'protocol=https\nhost=github.com\n\n'

type RunResult = { code: number; stdout: string; stderr: string }

function runScript(
  args: string[],
  options: { env?: Record<string, string | undefined>; stdin?: string; cwd?: string } = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => (stdout += chunk))
    child.stderr.on('data', (chunk: string) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code: code ?? 0, stdout, stderr }))
    child.stdin.end(options.stdin ?? '')
  })
}

describe('orca-vm 凭据助手', () => {
  it('用 GH_TOKEN 里的令牌作答', async () => {
    const result = await runScript(['credential-helper'], {
      env: { GH_TOKEN: 'token-from-gh-token', GITHUB_TOKEN: undefined },
      stdin: credentialRequest,
    })
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('username=x-access-token')
    expect(result.stdout).toContain('password=token-from-gh-token')
  })

  it('GH_TOKEN 没有时用 GITHUB_TOKEN', async () => {
    const result = await runScript(['credential-helper'], {
      env: { GH_TOKEN: undefined, GITHUB_TOKEN: 'token-from-github-token' },
      stdin: credentialRequest,
    })
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('password=token-from-github-token')
  })

  it('没有令牌就不出声（不能空口报错，免得 git 弹交互框）', async () => {
    const result = await runScript(['credential-helper'], {
      env: {
        GH_TOKEN: undefined,
        GITHUB_TOKEN: undefined,
        ORCA_VM_DISABLE_GH_CREDENTIAL: '1',
      },
      stdin: credentialRequest,
    })
    expect(result.code).toBe(0)
    expect(result.stdout).toBe('')
  })

  it('不是 github.com 就不作答', async () => {
    const result = await runScript(['credential-helper'], {
      env: { GH_TOKEN: 'token-for-other-host', GITHUB_TOKEN: undefined },
      stdin: 'protocol=https\nhost=gitlab.com\n\n',
    })
    expect(result.code).toBe(0)
    expect(result.stdout).toBe('')
  })
})

describe('orca-vm 生命周期', () => {
  let localAppData = ''

  beforeEach(async () => {
    localAppData = await mkdtemp(join(tmpdir(), 'orca-vm-test-'))
  })

  afterEach(async () => {
    await rm(localAppData, { recursive: true, force: true })
  })

  it('destroy 一个不存在的实例不报错，stdout 也不留东西', async () => {
    const result = await runScript(['destroy'], {
      env: { LOCALAPPDATA: localAppData },
      stdin: JSON.stringify({
        schemaVersion: 1,
        mode: 'destroy',
        recipeId: 'local-windows-host',
        instanceId: 'orca-missing-instance',
        projectId: 'test',
        workspaceId: 'test',
        workspaceName: 'test',
      }),
    })
    expect(result.code).toBe(0)
    expect(result.stdout).toBe('')
  })

  it('destroy 后实例目录没了', async () => {
    const instanceId = 'orca-destroy-me'
    const instanceDir = join(localAppData, 'orca-vm', instanceId)
    await runScript(['destroy'], {
      env: { LOCALAPPDATA: localAppData },
      stdin: JSON.stringify({ schemaVersion: 1, mode: 'destroy', instanceId }),
    })
    expect(await exists(instanceDir)).toBe(false)
  })
})

describe('orca-vm 配 Git 凭据助手', () => {
  let repo = ''

  beforeEach(async () => {
    repo = await mkdtemp(join(tmpdir(), 'orca-vm-git-'))
    await runGit(repo, ['init', '--quiet'])
  })

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true })
  })

  it('清掉继承来的 helper，只留我们这一条，并关掉 askpass', async () => {
    const result = await runScript(['setup-git'], { cwd: repo })
    expect(result.code).toBe(0)
    // 第一条是空值：清空从全局、系统继承来的 gh 与 GCM；第二条才是我们的助手。
    const helpers = configValues(repo, 'credential.https://github.com.helper')
    expect(helpers[0]).toBe('')
    expect(helpers[1]).toContain('credential-helper')
    // 关掉 askpass：没有令牌时 git 不弹 GUI 问框，快速失败。
    expect(configValues(repo, 'core.askPass')).toEqual([''])
  })

  it('配好之后令牌从环境变量走到 git，仓库里不落盘', async () => {
    await runScript(['setup-git'], { cwd: repo })
    const filled = await runGit(repo, ['credential', 'fill'], {
      stdin: credentialRequest,
      env: { GH_TOKEN: 'token-from-env' },
    })
    expect(filled.stdout).toContain('username=x-access-token')
    expect(filled.stdout).toContain('password=token-from-env')
    const config = await runGit(repo, ['config', '--local', '--list'])
    expect(config.stdout).not.toContain('token-from-env')
  })
})

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

/** 跑 git：cwd 定在要查的仓库里，stdin 可选。 */
function runGit(
  cwd: string,
  args: string[],
  options: { stdin?: string; env?: Record<string, string | undefined> } = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => (stdout += chunk))
    child.stderr.on('data', (chunk: string) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code: code ?? 0, stdout, stderr }))
    child.stdin.end(options.stdin ?? '')
  })
}

/** 读本地配置里的多值条目：空值也算一条（清空 helper 列表靠的就是它）。 */
function configValues(repo: string, key: string): string[] {
  const result = spawnSync('git', ['config', '--local', '--get-all', key], { cwd: repo, encoding: 'utf8' })
  return (result.stdout ?? '').replace(/\r?\n$/, '').split(/\r?\n/)
}
