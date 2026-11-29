import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Workspace of the run that is currently executing a built-in MCP tool.
 * Keeps concurrent conversations on different workspaces isolated, even though
 * the built-in service itself is a process-wide singleton.
 */
export const builtinWorkspace = new AsyncLocalStorage<string>()