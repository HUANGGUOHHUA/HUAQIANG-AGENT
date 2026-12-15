/** Maps domain records to the flat views the renderer consumes. */
import type {
  GuardianPolicyHitView,
  GuardianRiskView,
  GuardianSnapshot,
  GuardianTicketView
} from '../../shared/types'
import { GuardianEngine } from './engine'
import { matchPolicies } from './policy'
import type { GuardianStore } from './store'
import { nextStatuses } from './ticket'
import type { GuardianEvent, GuardianTicket } from './types'

const OPEN_STATUSES = new Set(['pending_verify', 'accepted', 'in_progress', 'resolved', 'followup_due', 'reassigned'])

function toRisk(risk: GuardianEvent['risk']): GuardianRiskView {
  return {
    score: risk.score,
    level: risk.level,
    contributions: { ...risk.contributions }
  }
}

function updatedAt(ticket: GuardianTicket): string {
  return ticket.timeline[ticket.timeline.length - 1]?.at ?? ''
}

function toTicketView(
  ticket: GuardianTicket,
  events: Map<string, GuardianEvent>,
  residentNames: Map<string, string>
): GuardianTicketView {
  const event = events.get(ticket.eventId)
  const residentId = event?.residentId ?? ''
  return {
    id: ticket.id,
    eventId: ticket.eventId,
    residentId,
    residentName: residentNames.get(residentId) ?? '未知居民',
    summary: event?.summary ?? '',
    status: ticket.status,
    assignee: ticket.assignee,
    updatedAt: updatedAt(ticket),
    next: nextStatuses(ticket.status),
    timeline: ticket.timeline.map((entry) => ({ ...entry }))
  }
}

export function buildSnapshot(store: GuardianStore, now = new Date().toISOString()): GuardianSnapshot {
  const date = now.slice(0, 10)
  const engine = new GuardianEngine(store, { now: () => now })
  const residents = store.listResidents()
  const events = store.listEvents()
  const tickets = store.listTickets()

  const eventsById = new Map(events.map((event) => [event.id, event]))
  const residentNames = new Map(residents.map((resident) => [resident.id, resident.name]))

  const eventsDesc = [...events].sort((a, b) => b.at.localeCompare(a.at))
  const ticketsDesc = [...tickets].sort((a, b) => updatedAt(b).localeCompare(updatedAt(a)))

  const residentViews = residents.map((resident) => {
    const own = eventsDesc.filter((event) => event.residentId === resident.id)
    const last = own[0]
    const openTickets = tickets.filter((ticket) => {
      const event = eventsById.get(ticket.eventId)
      return event?.residentId === resident.id && OPEN_STATUSES.has(ticket.status)
    }).length
    return {
      id: resident.id,
      name: resident.name,
      address: resident.address,
      phone: resident.phone,
      age: resident.profile.age,
      livingAlone: resident.profile.livingAlone,
      disabilityLevel: resident.profile.disabilityLevel,
      chronicDiseases: resident.profile.chronicDiseases ?? [],
      openTickets,
      lastEvent: last
        ? { at: last.at, summary: last.summary, score: last.risk.score, level: last.risk.level }
        : null
    }
  })

  const daily = engine.dailyBrief(date)
  // KPI 里的「超时待办」要与右侧列表同一口径：都按当前时刻计算。
  const overdue = engine.scanOverdue(now)

  return {
    generatedAt: now,
    date,
    residents: residentViews,
    events: eventsDesc.map((event) => ({
      id: event.id,
      residentId: event.residentId,
      residentName: residentNames.get(event.residentId) ?? '未知居民',
      kind: event.kind,
      summary: event.summary,
      source: event.source,
      at: event.at,
      risk: toRisk(event.risk),
      ticketId: event.ticketId
    })),
    tickets: ticketsDesc.map((ticket) => toTicketView(ticket, eventsById, residentNames)),
    overdue,
    daily: {
      events: daily.events,
      byLevel: daily.byLevel,
      ticketsOpened: daily.ticketsOpened,
      openTickets: daily.openTickets,
      overdue: overdue.length
    }
  }
}

export function policyHits(store: GuardianStore, residentId: string): GuardianPolicyHitView[] {
  const resident = store.findResident(residentId)
  if (!resident) return []
  return matchPolicies(resident.profile, store.listPolicies()).map((item) => ({
    policyId: item.policy.id,
    name: item.policy.name,
    benefit: item.policy.benefit,
    materials: [...item.policy.materials],
    channel: item.policy.channel,
    source: item.policy.source,
    passed: [...item.passed]
  }))
}