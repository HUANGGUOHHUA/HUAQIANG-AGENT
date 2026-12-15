import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { GuardianEngine } from '../app/src/main/guardian/engine'
import { demoSeed } from '../app/src/main/guardian/seed'
import { createGuardianStore, type GuardianStore } from '../app/src/main/guardian/store'
import { buildSnapshot, policyHits } from '../app/src/main/guardian/view'
import type { RiskFactors } from '../app/src/main/guardian/types'

const dirs: string[] = []
const BASE = '2026-12-10T08:00:00.000Z'
const FALL: RiskFactors = {
  symptom: 8,
  duration: 7,
  vulnerability: 0.9,
  history: 3,
  responded: 0
}

function makeStore(): GuardianStore {
  const dir = mkdtempSync(join(tmpdir(), 'hq-guardian-view-'))
  dirs.push(dir)
  const store = createGuardianStore(dir)
  store.seedIfEmpty(demoSeed())
  return store
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('guardian snapshot view', () => {
  it('renders residents with no events as quiet', () => {
    const snapshot = buildSnapshot(makeStore(), BASE)
    expect(snapshot.date).toBe('2026-12-10')
    expect(snapshot.residents).toHaveLength(3)
    expect(snapshot.residents.every((item) => item.lastEvent === null)).toBe(true)
    expect(snapshot.residents.every((item) => item.openTickets === 0)).toBe(true)
    expect(snapshot.events).toEqual([])
    expect(snapshot.tickets).toEqual([])
    expect(snapshot.overdue).toEqual([])
    expect(snapshot.daily).toEqual({
      events: 0,
      byLevel: { blue: 0, yellow: 0, orange: 0, red: 0 },
      ticketsOpened: 0,
      openTickets: 0,
      overdue: 0
    })
  })

  it('maps an orange event and its ticket to the flat view', () => {
    const store = makeStore()
    const engine = new GuardianEngine(store, { now: () => BASE })
    engine.ingest({
      residentId: 'R-1001',
      kind: 'fall',
      summary: '卫生间跌倒',
      source: 'neighbor',
      factors: FALL
    })
    engine.advance('TK-20261210-0001', 'accepted', '已联系')

    const snapshot = buildSnapshot(store, '2026-12-10T08:03:00.000Z')
    const resident = snapshot.residents.find((item) => item.id === 'R-1001')
    expect(resident?.lastEvent).toEqual({
      at: BASE,
      summary: '卫生间跌倒',
      score: 78,
      level: 'orange'
    })
    expect(resident?.openTickets).toBe(1)
    expect(snapshot.residents.filter((item) => item.openTickets === 1)).toHaveLength(1)

    expect(snapshot.events[0]).toMatchObject({
      residentName: '陈某某',
      kind: 'fall',
      source: 'neighbor',
      ticketId: 'TK-20261210-0001'
    })
    expect(snapshot.events[0].risk.contributions.symptom).toBe(32)

    const ticket = snapshot.tickets[0]
    expect(ticket).toMatchObject({
      id: 'TK-20261210-0001',
      residentId: 'R-1001',
      residentName: '陈某某',
      summary: '卫生间跌倒',
      status: 'accepted',
      assignee: 'grid-1',
      updatedAt: BASE
    })
    expect(ticket.next).toEqual(['in_progress', 'rejected'])
    expect(ticket.timeline).toHaveLength(2)
  })

  it('counts only open tickets and closes them out', () => {
    const store = makeStore()
    let clock = BASE
    const engine = new GuardianEngine(store, { now: () => clock })
    const { ticket } = engine.ingest({
      residentId: 'R-1001',
      kind: 'fall',
      summary: '跌倒',
      source: 'sensor',
      factors: FALL
    })

    clock = '2026-12-10T08:01:00.000Z'
    engine.advance(ticket!.id, 'accepted')
    clock = '2026-12-10T08:02:00.000Z'
    engine.advance(ticket!.id, 'in_progress')
    clock = '2026-12-10T08:30:00.000Z'
    engine.advance(ticket!.id, 'resolved')
    clock = '2026-12-10T08:40:00.000Z'
    engine.advance(ticket!.id, 'followup_due')
    clock = '2026-12-10T08:50:00.000Z'
    engine.advance(ticket!.id, 'closed')

    const snapshot = buildSnapshot(store, clock)
    expect(snapshot.residents.find((item) => item.id === 'R-1001')?.openTickets).toBe(0)
    expect(snapshot.daily.openTickets).toBe(0)
    expect(snapshot.tickets[0].next).toEqual([])
  })

  it('uses the same overdue clock for the KPI and the list', () => {
    const store = makeStore()
    const engine = new GuardianEngine(store, { now: () => BASE })
    engine.ingest({
      residentId: 'R-1001',
      kind: 'fall',
      summary: '跌倒',
      source: 'sensor',
      factors: FALL
    })

    const early = buildSnapshot(store, '2026-12-10T08:03:00.000Z')
    expect(early.overdue).toEqual([])
    expect(early.daily.overdue).toBe(0)

    const late = buildSnapshot(store, '2026-12-10T08:06:00.000Z')
    expect(late.overdue).toHaveLength(1)
    expect(late.overdue[0]).toMatchObject({
      ticketId: 'TK-20261210-0001',
      status: 'pending_verify',
      action: 'remind',
      overdueMinutes: 6
    })
    expect(late.daily.overdue).toBe(1)
  })

  it('returns matched policies with reasons and nothing for unknown ids', () => {
    const store = makeStore()
    const hits = policyHits(store, 'R-1001')
    // 三条政策各通过 2 个条件，属于并列，保持政策库原顺序。
    expect(hits.map((item) => item.policyId)).toEqual(['POL-AGE-70', 'POL-MEAL', 'POL-ADAPT'])
    expect(hits.every((item) => item.passed.length === 2)).toBe(true)
    expect(policyHits(store, 'R-404')).toEqual([])
  })
})