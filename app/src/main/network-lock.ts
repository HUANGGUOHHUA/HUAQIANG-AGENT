import type { ToolDefinition } from './agent/tools/types'
import { NETWORK_LOCKED_ERROR, state } from './state'

/**
 * Best-effort command screening for the network lock. This is a blacklist,
 * not an OS firewall: a determined local program can still find a way out.
 * It therefore also blocks the usual indirection routes (running a script
 * file the model just wrote, inline interpreters, expression evaluation,
 * .NET download APIs), because "write net.py, then run it" was a trivial
 * bypass of the original URL/keyword list.
 */
const NETWORK_COMMAND_RE =
  /(https?:\/\/|ftp:\/\/|\bcurl\b|\bwget\b|Invoke-WebRequest|Invoke-RestMethod|Start-BitsTransfer|Test-NetConnection|Resolve-DnsName|\bnslookup\b|\bping\b|\bssh\b|\bscp\b|\bsftp\b|\bftp\b|\btelnet\b|\bbitsadmin\b|\bcertutil\b[^\n]*-urlcache\b|\bmshta\b|\brundll32\b[^\n]*url\.dll|\bexplorer(\.exe)?\b[^\n]*https?:\/\/|git\s+(?:pull|push|fetch|remote\s+update|clone|ls-remote)|\bnpx\b|pnpm\s+dlx|\biwr\b|\birm\b|\btnc\b|WebClient|HttpClient|DownloadString|DownloadFile|DownloadData|TcpClient|UdpClient|GetHostAddresses|GetHostEntry|System\.Net|Net\.Sockets|-EncodedCommand|npm\s+(install|i|exec)\b|pnpm\s+(add|install|dlx)\b|yarn\s+(add|dlx)\b|pip\s+install|winget\s+install|choco\s+install|\bpython[0-9.]*\b[^\n]*-m\s+pip|node\s+[^\n]*fetch|\bInvoke-Expression\b|\biex\b|\bStart-Process\b|\bAdd-Type\b|\bpython[0-9.]*\b[^\n]*(?:\s-c\b|\.py\b)|\bnode\b[^\n]*\.(?:js|mjs|cjs)\b|\bnode\b[^\n]*\s-e\b|\bpowershell\b[^\n]*-(?:File|Command|EncodedCommand)\b|&\s*['"]?[^\s'"]+\.(?:ps1|py|js|mjs|cjs|bat|cmd|vbs)\b|^\s*\.\s+['"]?[^\s'"]+\.ps1\b|\burllib\b|\brequests\s*\.|\bsocket\s*\.|\bhttpx\b|\baiohttp\b)/i

export function isNetworkCommand(command: string): boolean {
  return NETWORK_COMMAND_RE.test(command)
}

/**
 * 断网锁：模型 API 不经过这里，但网页抓取、下载类命令一律拒绝。
 * 只包装真正联网的两个工具，其余原样透传。
 */
export function withNetworkLock(tool: ToolDefinition): ToolDefinition {
  if (tool.name !== 'web_fetch' && tool.name !== 'run_command') return tool
  return {
    ...tool,
    execute: async (args, context) => {
      if (!state.settings.getRaw().networkLocked) return tool.execute(args, context)
      if (tool.name === 'web_fetch') throw new Error(NETWORK_LOCKED_ERROR)
      const command = typeof args.command === 'string' ? args.command : ''
      if (isNetworkCommand(command)) throw new Error(NETWORK_LOCKED_ERROR)
      return tool.execute(args, context)
    }
  }
}
