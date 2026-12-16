import { describe, expect, it } from 'vitest'
import { ApprovalService } from '../app/src/main/approval'
import type { ApprovalRequest } from '../app/src/shared/types'

const sender = { isDestroyed: () => false, send: () => undefined } as never

function makeRequest(id: string, sticky?: boolean): ApprovalRequest {
  return {
    id,
    runId: 'run-1',
    toolName: 'write_file',
    displayName: '写文件',
    risk: 'write',
    summary: 'write_file',
    preview: '',
    sticky
  }
}

describe('ApprovalService.resolvePendingForSession', () => {
  it('releases only sticky-safe approvals of the given session', async () => {
    const service = new ApprovalService()
    const normal = service.request(makeRequest('normal'), 'session-1', sender)
    const dangerous = service.request(makeRequest('dangerous', false), 'session-1', sender)
    const other = service.request(makeRequest('other'), 'session-2', sender)

    expect(service.resolvePendingForSession('session-1', 'allow', true)).toBe(1)
    expect(await normal).toBe('allow')

    // Dangerous requests keep waiting until the user answers or the run stops.
    service.cancelRun('run-1')
    expect(await dangerous).toBe('deny')
    expect(await other).toBe('deny')
  })

  it('never session-allowlists exec or MCP tools', async () => {
    const service = new ApprovalService()
    const execRequest: ApprovalRequest = {
      ...makeRequest('exec-1'),
      toolName: 'run_command',
      displayName: '运行命令',
      risk: 'exec'
    }
    const first = service.request(execRequest, 'session-1', sender)
    service.decide('exec-1', 'always')
    expect(await first).toBe('always')

    // A second command must ask again instead of riding the allowlist.
    let settled = false
    const second = service
      .request({ ...execRequest, id: 'exec-2' }, 'session-1', sender)
      .then((decision) => {
        settled = true
        return decision
      })
    await Promise.resolve()
    expect(settled).toBe(false)
    service.decide('exec-2', 'deny')
    expect(await second).toBe('deny')

    // Switching to auto mode must not release a pending exec approval.
    const pendingExec = service.request({ ...execRequest, id: 'exec-3' }, 'session-1', sender)
    expect(service.resolvePendingForSession('session-1', 'allow', true)).toBe(0)
    service.cancelRun('run-1')
    expect(await pendingExec).toBe('deny')
  })

  it('does nothing when switching back to ask mode', () => {
    const service = new ApprovalService()
    void service.request(makeRequest('pending'), 'session-1', sender)
    expect(service.resolvePendingForSession('session-1', 'deny', false)).toBe(1)
  })
})