/** Event orchestration. Every state change here is deterministic and auditable. */
import { computeRisk } from './risk'
import { transition } from './ticket'
import type { GuardianStore } from './store'
import type {
  EventKind,
  EventSource,
  GuardianEvent,
  GuardianTicket,
  OverdueAction,
  OverdueFinding,
  RiskFactors,
  RiskLevel,
  TicketStatus
} from './types'

export interface EventInput {
  residentId: string
  kind: EventKind
  summary: string
  source: EventSource
  factors: RiskFactors
  at?: string
}

export interface IngestResult {
  event: GuardianEvent
  ticket: GuardianTicket | null
  /** 是否达到需要人工工单的等级（橙/红）。 */
  needsTicket: boolean
}

export interface GuardianEngineOptions {
  now?: () => string
}

export interface DailyBrief {
  date: string
  events: number
  byLevel: Record<RiskLevel, number>
  ticketsOpened: number
  openTickets: number
  overdue: number
  highlights: string[]
}

const NEEDS_TICKET = new Set<RiskLevel>(['orange', 'red'])
const OPEN_STATUSES = new Set<TicketStatus>([
  'pending_verify',
  'accepted',
  'in_progress',
  'resolved',
  'followup_due',
  'reassigned'
])

/** 首派与升级链：网格员 → 街道 → 区。 */
const ASSIGNEE_CHAIN = ['grid-1', 'street-1', 'district-1']

const OVERDUE_RULES: Partial<Record<TicketStatus, { minutes: number; action: OverdueAction }>> = {
  pending_verify: { minutes: 5, action: 'remind' },
  accepted: { minutes: 15, action: 'remind' },
  in_progress: { minutes: 60, action: 'escalate' },
  resolved: { minutes: 24 * 60, action: 'followup' }
}

const ACTION_LABELS: Record<OverdueAction, string> = {
  remind: '催办',
  escalate: '改派上级',
  followup: '回访'
}

function pad(value: number, width = 4): string {
  return String(value).padStart(width, '0')
}

function dayKey(iso: string): string {
  return iso.slice(0, 10).replace(/-/g, '')
}

function minutesBetween(from: string, to: string): number {
  const start = Date.parse(from)
  const end = Date.parse(to)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0
  return Math.max(0, Math.round((end - start) / 60000))
}

function nextId(prefix: string, rows: { id: string }[]): string {
  let max = 0
  for (const row of rows) {
    if (!row.id.startsWith(prefix)) continue
    const value = Number(row.id.slice(prefix.length))
    if (Number.isFinite(value) && value > max) max = value
  }
  return `${prefix}${pad(max + 1)}`
}

function firstAssignee(level: RiskLevel): string {
  return level === 'red' ? 'street-1' : 'grid-1'
}

function elevate(assignee: string): string {
  const index = ASSIGNEE_CHAIN.indexOf(assignee)
  if (index === -1 || index >= ASSIGNEE_CHAIN.length - 1) return assignee
  return ASSIGNEE_CHAIN[index + 1]
}

export class GuardianEngine {
  private readonly store: GuardianStore
  private readonly options: GuardianEngineOptions

  constructor(store: GuardianStore, options: GuardianEngineOptions = {}) {
    this.store = store
    this.options = options
  }

  private now(): string {
    return this.options.now?.() ?? new Date().toISOString()
  }

  ingest(input: EventInput): IngestResult {
    const at = input.at ?? this.now()
    const risk = computeRisk(input.factors)
    const needsTicket = NEEDS_TICKET.has(risk.level)
    const day = dayKey(at)
    const eventId = nextId(`EV-${day}-`, this.store.listEvents())

    const event: GuardianEvent = {
      id: eventId,
      residentId: input.residentId,
      kind: input.kind,
      summary: input.summary,
      source: input.source,
      at,
      factors: input.factors,
      risk,
      ticketId: null
    }

    let ticket: GuardianTicket | null = null
    if (needsTicket) {
      const ticketId = nextId(`TK-${day}-`, this.store.listTickets())
      ticket = {
        id: ticketId,
        eventId,
        status: 'pending_verify',
        assignee: firstAssignee(risk.level),
        timeline: [
          {
            at,
            from: null,
            to: 'pending_verify',
            note: `风险 ${risk.score} 分（${risk.level}），来源 ${input.source}`
          }
        ]
      }
      event.ticketId = ticketId
    }

    this.store.upsertEvent(event)
    if (ticket) this.store.upsertTicket(ticket)
    return { event, ticket, needsTicket }
  }

  advance(ticketId: string, to: TicketStatus, note?: string): GuardianTicket {
    const ticket = this.store.findTicket(ticketId)
    if (!ticket) throw new Error(`工单不存在：${ticketId}`)
    let next = transition(ticket, to, this.now(), note)
    if (to === 'reassigned') next = { ...next, assignee: elevate(next.assignee) }
    this.store.upsertTicket(next)
    return next
  }

  /** 只读扫描，不自动改状态，便于演示时逐条人工确认。 */
  scanOverdue(at = this.now()): OverdueFinding[] {
    const findings: OverdueFinding[] = []
    for (const ticket of this.store.listTickets()) {
      const rule = OVERDUE_RULES[ticket.status]
      if (!rule) continue
      const last = ticket.timeline[ticket.timeline.length - 1]
      if (!last) continue
      const minutes = minutesBetween(last.at, at)
      if (minutes < rule.minutes) continue
      findings.push({
        ticketId: ticket.id,
        status: ticket.status,
        action: rule.action,
        overdueMinutes: minutes,
        suggestion: `${ticket.id} 在 ${ticket.status} 停留 ${minutes} 分钟，建议${ACTION_LABELS[rule.action]}（当前 ${
          ticket.assignee
        }）`
      })
    }
    return findings.sort((a, b) => b.overdueMinutes - a.overdueMinutes)
  }

  dailyBrief(date: string): DailyBrief {
    const events = this.store.listEvents().filter((event) => event.at.startsWith(date))
    const tickets = this.store.listTickets()
    const opened = tickets.filter((ticket) => (ticket.timeline[0]?.at ?? '').startsWith(date))
    const open = tickets.filter((ticket) => OPEN_STATUSES.has(ticket.status))
    const overdue = this.scanOverdue(`${date}T23:59:59.999Z`).length

    const byLevel: Record<RiskLevel, number> = { blue: 0, yellow: 0, orange: 0, red: 0 }
    for (const event of events) byLevel[event.risk.level] += 1

    return {
      date,
      events: events.length,
      byLevel,
      ticketsOpened: opened.length,
      openTickets: open.length,
      overdue,
      highlights: events
        .filter((event) => event.risk.level === 'orange' || event.risk.level === 'red')
        .map((event) => `${event.risk.level} ${event.risk.score} 分 · ${event.summary}`)
    }
  }
}