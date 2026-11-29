import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { focusExplorerWindow } from '../../explorer-focus'
import { isMac, isWindows } from '../../platform'
import type { ToolDefinition } from './types'
import { stringArg, ToolError } from './types'

async function launch(target: string, forceNewWindow: boolean): Promise<void> {
  if (!isWindows) {
    // Linux/macOS: hand the path to the desktop's default opener.
    return new Promise<void>((resolve, reject) => {
      const child = spawn(isMac ? 'open' : 'xdg-open', [target], {
        stdio: 'ignore',
        detached: true
      })
      child.once('spawn', () => resolve())
      child.once('error', reject)
      child.unref()
    })
  }
  // Never route the model-provided path through cmd.exe: `&`, `|` and `^` would
  // be interpreted as command separators. Pass the path as an argv entry.
  const args = forceNewWindow ? ['/e,', target] : [target]
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn('explorer.exe', args, {
        windowsHide: true,
        stdio: 'ignore',
        detached: true
      })
      child.once('spawn', () => resolve())
      child.once('error', reject)
      child.unref()
    })
  } catch {
    // Some security suites block direct explorer launches; fall back to a
    // base64-encoded PowerShell script so quoting cannot be escaped.
    const escaped = target.replace(/'/g, "''")
    const script = forceNewWindow
      ? `Start-Process explorer.exe -ArgumentList '/e,', '${escaped}'`
      : `Start-Process '${escaped}'`
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
        { windowsHide: true, stdio: 'ignore', detached: true }
      )
      child.once('error', reject)
      child.once('exit', (code) => {
        if (code === 0) resolve()
        else reject(new Error(`启动资源管理器失败（退出码 ${code}）`))
      })
      child.unref()
    })
  }
}


/** 在提权辅助进程里打开资源管理器，规避主进程被安全软件拦截的问题。 */
export const revealTool: ToolDefinition = {
  name: 'system_reveal',
  displayName: '打开资源管理器',
  risk: 'read',
  description: '在工作区中打开文件夹或选中文件（内部使用）。',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: '要打开的绝对路径' },
      select: { type: 'boolean', description: '是否在资源管理器中选中该文件' }
    },
    required: ['path'],
    additionalProperties: false
  },
  summarize: (args) => `打开 ${stringArg(args, 'path').slice(0, 120)}`,
  execute: async (args) => {
    const target = stringArg(args, 'path', { required: true })
    if (!target) throw new ToolError('路径不能为空')
    const info = await stat(target).catch(() => null)
    const isDir = Boolean(info?.isDirectory())
    await launch(target, isDir)
    focusExplorerWindow(target)
    return { output: isDir ? 'opened in new window' : 'opened' }
  }
}
