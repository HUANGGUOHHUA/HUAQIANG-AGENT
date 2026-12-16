import type { WebContents } from 'electron'
import type { ApprovalDecision, ApprovalRequest } from '../shared/types'

interface PendingApproval {
  request: ApprovalRequest
  sessionId: string
  sender: WebContents
  resolve: (decision: ApprovalDecision) => void
}

/**
 * Tools that must never be allowlisted for a whole session. A sticky approval
 * is keyed by tool name only, so one "always allow" on run_command would
 * silently approve every later command, whatever it does. Exec/MCP/desktop
 * approvals are therefore always one-shot, regardless of what the caller
 * put in `sticky`.
 */
export function isNeverSticky(request: ApprovalRequest): boolean {
  return (
    request.risk === 'exec' ||
    request.risk === 'mcp' ||
    request.toolName === 'run_command' ||
    request.toolName === 'desktop_control'
  )
}

export class ApprovalService {
  private pending = new Map<string, PendingApproval>()
  private allowlists = new Map<string, Set<string>>()

  async request(
    request: ApprovalRequest,
    sessionId: string,
    sender: WebContents
  ): Promise<ApprovalDecision> {
    // Normalize so the modal never offers "always allow" for these tools.
    if (isNeverSticky(request) && request.sticky !== false) {
      request = { ...request, sticky: false }
    }
    if (
      request.sticky !== false &&
      !isNeverSticky(request) &&
      this.allowlists.get(sessionId)?.has(request.toolName)
    ) {
      return 'always'
    }
    if (sender.isDestroyed()) return 'deny'
    return new Promise<ApprovalDecision>((resolve) => {
      this.pending.set(request.id, { request, sessionId, sender, resolve })
      sender.send('agent:event', {
        type: 'approval-request',
        runId: request.runId,
        sessionId,
        request
      })
    })
  }

  decide(id: string, decision: ApprovalDecision): void {
    const pending = this.pending.get(id)
    if (!pending) return
    this.pending.delete(id)
    if (decision === 'always' && pending.request.sticky !== false && !isNeverSticky(pending.request)) {
      const set = this.allowlists.get(pending.sessionId) ?? new Set<string>()
      set.add(pending.request.toolName)
      this.allowlists.set(pending.sessionId, set)
    }
    if (!pending.sender.isDestroyed()) {
      pending.sender.send('agent:event', {
        type: 'approval-closed',
        runId: pending.request.runId,
        sessionId: pending.sessionId,
        requestId: id
      })
    }
    pending.resolve(decision)
  }

  /**
   * Resolve waiting approvals, optionally limited to one session. Switching to
   * auto mode releases only requests that are safe to pre-approve; dangerous
   * ones (sticky === false, e.g. desktop takeover or risky shell) still wait.
   */
  resolvePendingForSession(
    sessionId: string | undefined,
    decision: ApprovalDecision = 'allow',
    onlyStickySafe = true
  ): number {
    let resolved = 0
    for (const [id, pending] of [...this.pending]) {
      if (sessionId && pending.sessionId !== sessionId) continue
      if (onlyStickySafe && (pending.request.sticky === false || isNeverSticky(pending.request))) continue
      this.decide(id, decision)
      resolved++
    }
    return resolved
  }

  cancelRun(runId: string): void {
    for (const [id, pending] of this.pending) {
      if (pending.request.runId !== runId) continue
      this.pending.delete(id)
      if (!pending.sender.isDestroyed()) {
        pending.sender.send('agent:event', {
          type: 'approval-closed',
          runId: pending.request.runId,
          sessionId: pending.sessionId,
          requestId: id
        })
      }
      pending.resolve('deny')
    }
  }

  forgetSession(sessionId: string): void {
    this.allowlists.delete(sessionId)
  }
}
