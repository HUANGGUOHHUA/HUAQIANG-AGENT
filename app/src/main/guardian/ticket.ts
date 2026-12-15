/** Ticket state machine. Only these edges are allowed; the model cannot invent one. */
import type { GuardianTicket, TicketStatus } from './types'

const TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  pending_verify: ['accepted', 'rejected'],
  accepted: ['in_progress', 'rejected'],
  in_progress: ['resolved', 'reassigned'],
  resolved: ['followup_due'],
  followup_due: ['closed'],
  closed: [],
  rejected: ['reassigned'],
  reassigned: ['pending_verify']
}

export function canTransition(from: TicketStatus, to: TicketStatus): boolean {
  return TRANSITIONS[from].includes(to)
}

export function nextStatuses(status: TicketStatus): TicketStatus[] {
  return [...TRANSITIONS[status]]
}

export function isTerminal(status: TicketStatus): boolean {
  return TRANSITIONS[status].length === 0
}

export function transition(
  ticket: GuardianTicket,
  to: TicketStatus,
  at: string,
  note?: string
): GuardianTicket {
  if (!canTransition(ticket.status, to)) {
    throw new Error(`非法工单迁移：${ticket.status} → ${to}`)
  }
  return {
    ...ticket,
    status: to,
    timeline: [...ticket.timeline, { at, from: ticket.status, to, note }]
  }
}