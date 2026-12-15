import type { GuardianReportInput, GuardianTicketStatus } from '../../shared/types'
import {
  getGuardianMonitor,
  getGuardianNotifier,
  getGuardianRuntime,
  getGuardianStore
} from '../guardian/runtime'
import { buildSnapshot, policyHits } from '../guardian/view'
import { handleTrusted } from './trust'

/** 守护视图 IPC：快照、上报、推进、政策，以及检测源与主动通知。 */
export function registerGuardianIpc(): void {
  handleTrusted('guardian:state', () => buildSnapshot(getGuardianStore()))

  handleTrusted('guardian:report', (_event, input: GuardianReportInput) => {
    const outcome = getGuardianRuntime().run('guardian_report_event', {
      residentId: input.residentId,
      kind: input.kind,
      summary: input.summary,
      source: input.source ?? 'grid_staff',
      factors: input.factors
    })
    if (outcome.isError) throw new Error(outcome.text)
    return buildSnapshot(getGuardianStore())
  })

  handleTrusted(
    'guardian:advance',
    (_event, ticketId: string, to: GuardianTicketStatus, note?: string) => {
      const outcome = getGuardianRuntime().run('guardian_ticket_action', { ticketId, to, note })
      if (outcome.isError) throw new Error(outcome.text)
      return buildSnapshot(getGuardianStore())
    }
  )

  handleTrusted('guardian:policies', (_event, residentId: string) =>
    policyHits(getGuardianStore(), residentId)
  )

  handleTrusted('guardian:notices', () => getGuardianNotifier().list())

  handleTrusted('guardian:dismiss-notice', (_event, id?: string) => {
    getGuardianNotifier().dismiss(id)
    return getGuardianNotifier().list()
  })

  handleTrusted('guardian:detection-status', () => getGuardianMonitor().detectionStatuses())

  handleTrusted('guardian:poll-detection', () => {
    const monitor = getGuardianMonitor()
    const result = monitor.pollDetection()
    return {
      snapshot: buildSnapshot(getGuardianStore()),
      notices: result.notices,
      detection: monitor.detectionStatuses()
    }
  })
}