import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { GuardianEngine } from '../app/src/main/guardian/engine'
import { demoSeed } from '../app/src/main/guardian/seed'
import { createGuardianStore, type GuardianStore } from '../app/src/main/guardian/store'
import { createGuardianRuntime } from '../app/src/main/guardian/tools'
import type { RiskFactors } from '../app/src/main/guardian/types'

const dirs: string[] = []
const BASE = '2026-12-10T08:00:00.000Z'

function makeStore(): { store: GuardianStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'hq-guardian-'))
  dirs.push(dir)
  const store = createGuardianStore(dir)
  store.seedIfEmpty(demoSeed())
  return { store, dir }
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const factors = {
  blue: { symptom: 0, duration: 0, vulnerability: 0, history: 0, responded: 0 },
  yellow: { symptom: 10, duration: 0, vulnerability: 0, history: 0, responded: 0 },
  orange: { symptom: 8, duration: 7, vulnerability: 0.9, history: 3, responded: 0 },
  red: { symptom: 10, duration: 10, vulnerability: 1, history: 5, responded: 0 }
} satisfies Record<string, RiskFactors>

describe('guardian store', () => {
  it('seeds once and never overwrites existing files', () => {
    const { store } = makeStore()
    expect(store.listResidents()).toHaveLength(3)
    expect(store.listPolicies()).toHaveLength(3)
    store.seedIfEmpty({ residents: [], policies: [] })
    expect(store.listResidents()).toHaveLength(3)
  })

  it('persists events across store instances', () => {
    const { store, dir } = makeStore()
    const second = createGuardianStore(dir)
    store.upsertEvent({
      id: 'EV-1',
      residentId: 'R-1001',
      kind: 'fall',
      summary: '跌倒',
      source: 'sensor',
      at: BASE,
      factors: factors.red,
      risk: { score: 100, level: 'red', contributions: { symptom: 40, duration: 25, vulnerability: 25, history: 10, responded: 0 } },
      ticketId: null
    })
    expect(second.listEvents().map((event) => event.id)).toEqual(['EV-1'])
  })

  it('upserts by id instead of duplicating', () => {
    const { store } = makeStore()
    const engine = new GuardianEngine(store, { now: () => BASE })
    const { ticket } = engine.ingest({
      residentId: 'R-1001',
      kind: 'fall',
      summary: '跌倒',
      source: 'sensor',
      factors: factors.orange
    })
    expect(ticket).not.toBeNull()
    engine.advance(ticket!.id, 'accepted', '已联系')
    expect(store.listTickets()).toHaveLength(1)
    expect(store.findTicket(ticket!.id)?.status).toBe('accepted')
  })

  it('backs up a broken data file instead of crashing', () => {
    const { dir } = makeStore()
    writeFileSync(join(dir, 'events.json'), '{ broken json', 'utf8')
    const store = createGuardianStore(dir)
    expect(store.listEvents()).toEqual([])
    const backups = readdirSync(dir).filter((name) => name.startsWith('events.json.broken-'))
    expect(backups.length).toBeGreaterThan(0)
  })
})

describe('guardian engine', () => {
  it('records low risk without opening a ticket', () => {
    const { store } = makeStore()
    const engine = new GuardianEngine(store, { now: () => BASE })
    const blue = engine.ingest({ residentId: 'R-1001', kind: 'welfare', summary: '咨询', source: 'resident', factors: factors.blue })
    const yellow = engine.ingest({ residentId: 'R-1001', kind: 'vital', summary: '血压偏高', source: 'sensor', factors: factors.yellow })
    expect(blue.needsTicket).toBe(false)
    expect(blue.ticket).toBeNull()
    expect(yellow.needsTicket).toBe(false)
    expect(store.listTickets()).toEqual([])
  })

  it('opens a grid ticket for orange and a street ticket for red', () => {
    const { store } = makeStore()
    const engine = new GuardianEngine(store, { now: () => BASE })
    const orange = engine.ingest({ residentId: 'R-1001', kind: 'fall', summary: '跌倒', source: 'neighbor', factors: factors.orange })
    const red = engine.ingest({ residentId: 'R-1003', kind: 'sos', summary: '按下一键呼叫', source: 'sensor', factors: factors.red })

    expect(orange.event.id).toBe('EV-20261210-0001')
    expect(orange.ticket?.id).toBe('TK-20261210-0001')
    expect(orange.ticket?.assignee).toBe('grid-1')
    expect(orange.ticket?.status).toBe('pending_verify')
    expect(orange.event.ticketId).toBe(orange.ticket?.id)
    expect(red.event.id).toBe('EV-20261210-0002')
    expect(red.ticket?.id).toBe('TK-20261210-0002')
    expect(red.ticket?.assignee).toBe('street-1')
    expect(red.event.risk.level).toBe('red')
  })

  it('rejects illegal transitions without touching stored state', () => {
    const { store } = makeStore()
    const engine = new GuardianEngine(store, { now: () => BASE })
    const { ticket } = engine.ingest({ residentId: 'R-1001', kind: 'fall', summary: '跌倒', source: 'sensor', factors: factors.orange })
    expect(() => engine.advance(ticket!.id, 'closed')).toThrow('非法工单迁移')
    expect(store.findTicket(ticket!.id)?.status).toBe('pending_verify')
    expect(store.findTicket(ticket!.id)?.timeline).toHaveLength(1)
  })

  it('escalates the assignee when a ticket is reassigned', () => {
    let clock = BASE
    const { store } = makeStore()
    const engine = new GuardianEngine(store, { now: () => clock })
    const { ticket } = engine.ingest({ residentId: 'R-1001', kind: 'fall', summary: '跌倒', source: 'sensor', factors: factors.orange })
    clock = '2026-12-10T08:05:00.000Z'
    engine.advance(ticket!.id, 'accepted')
    clock = '2026-12-10T08:10:00.000Z'
    engine.advance(ticket!.id, 'in_progress')
    clock = '2026-12-10T09:30:00.000Z'
    const reassigned = engine.advance(ticket!.id, 'reassigned', '网格员无法处理')
    expect(reassigned.assignee).toBe('street-1')
    expect(reassigned.timeline).toHaveLength(4)
  })

  it('scans overdue tickets with the documented thresholds', () => {
    let clock = BASE
    const { store } = makeStore()
    const engine = new GuardianEngine(store, { now: () => clock })
    const a = engine.ingest({ residentId: 'R-1001', kind: 'fall', summary: 'A', source: 'sensor', factors: factors.orange })
    const b = engine.ingest({ residentId: 'R-1003', kind: 'sos', summary: 'B', source: 'sensor', factors: factors.red })

    clock = '2026-12-10T08:04:00.000Z'
    engine.advance(a.ticket!.id, 'accepted')
    clock = '2026-12-10T09:00:00.000Z'
    engine.advance(a.ticket!.id, 'in_progress')
    engine.advance(b.ticket!.id, 'accepted')
    engine.advance(b.ticket!.id, 'in_progress')

    clock = '2026-12-10T08:04:59.000Z'
    expect(engine.scanOverdue()).toEqual([])

    clock = '2026-12-10T10:05:00.000Z'
    const findings = engine.scanOverdue()
    expect(findings.map((item) => item.ticketId)).toEqual(['TK-20261210-0001', 'TK-20261210-0002'])
    expect(findings.every((item) => item.action === 'escalate')).toBe(true)
    expect(findings[0].overdueMinutes).toBe(65)
  })

  it('flags resolved tickets that were never followed up', () => {
    let clock = BASE
    const { store } = makeStore()
    const engine = new GuardianEngine(store, { now: () => clock })
    const { ticket } = engine.ingest({ residentId: 'R-1001', kind: 'fall', summary: '跌倒', source: 'sensor', factors: factors.orange })
    clock = '2026-12-10T08:01:00.000Z'
    engine.advance(ticket!.id, 'accepted')
    clock = '2026-12-10T08:02:00.000Z'
    engine.advance(ticket!.id, 'in_progress')
    clock = '2026-12-10T08:30:00.000Z'
    engine.advance(ticket!.id, 'resolved')

    clock = '2026-12-10T09:00:00.000Z'
    expect(engine.scanOverdue()).toEqual([])

    clock = '2026-12-11T09:00:00.000Z'
    const findings = engine.scanOverdue()
    expect(findings).toHaveLength(1)
    expect(findings[0].action).toBe('followup')
    expect(findings[0].overdueMinutes).toBe(1470)
  })

  it('summarises a day of events', () => {
    const { store } = makeStore()
    const engine = new GuardianEngine(store, { now: () => BASE })
    engine.ingest({ residentId: 'R-1001', kind: 'fall', summary: '跌倒', source: 'sensor', factors: factors.orange })
    engine.ingest({ residentId: 'R-1003', kind: 'sos', summary: '一键呼叫', source: 'sensor', factors: factors.red })
    engine.ingest({ residentId: 'R-1002', kind: 'welfare', summary: '咨询补贴', source: 'resident', factors: factors.blue })

    const brief = engine.dailyBrief('2026-12-10')
    expect(brief.events).toBe(3)
    expect(brief.byLevel).toEqual({ blue: 1, yellow: 0, orange: 1, red: 1 })
    expect(brief.ticketsOpened).toBe(2)
    expect(brief.openTickets).toBe(2)
    expect(brief.highlights).toHaveLength(2)
    expect(engine.dailyBrief('2026-12-11').events).toBe(0)
  })
})

describe('guardian tools', () => {
  const NOW = '2026-12-10T12:00:00.000Z'
  const runtime = (): ReturnType<typeof createGuardianRuntime> => {
    const { store } = makeStore()
    return createGuardianRuntime(store, () => NOW)
  }

  it('reports an event and explains the risk breakdown', () => {
    const tools = runtime()
    const out = tools.run('guardian_report_event', {
      residentId: 'R-1001',
      kind: 'fall',
      summary: '老人在卫生间跌倒',
      source: 'neighbor',
      factors: factors.orange,
      at: BASE
    })
    expect(out.isError).toBeFalsy()
    expect(out.text).toContain('风险：78 分（橙）')
    expect(out.text).toContain('TK-20261210-0001 已派给 grid-1')
  })

  it('rejects invalid event input before touching the store', () => {
    const tools = runtime()
    expect(tools.run('guardian_report_event', { residentId: 'R-1001', kind: 'fall', summary: '', factors: factors.orange }).isError).toBe(true)
    expect(tools.run('guardian_report_event', { residentId: 'R-1001', kind: 'volcano', summary: 'x', factors: factors.orange }).isError).toBe(true)
    expect(tools.run('guardian_report_event', { residentId: 'R-1001', kind: 'fall', summary: 'x', source: 'alien', factors: factors.orange }).isError).toBe(true)
    expect(tools.run('guardian_report_event', { residentId: 'R-9999', kind: 'fall', summary: 'x', factors: factors.orange }).isError).toBe(true)
    expect(tools.run('guardian_report_event', { residentId: 'R-1001', kind: 'fall', summary: 'x' })).toMatchObject({
      text: expect.stringContaining('事件')
    })
  })

  it('lists tickets and rejects an illegal ticket action', () => {
    const tools = runtime()
    tools.run('guardian_report_event', {
      residentId: 'R-1001',
      kind: 'fall',
      summary: '跌倒',
      factors: factors.orange,
      at: BASE
    })
    const list = tools.run('guardian_list_tickets', {})
    expect(list.text).toContain('TK-20261210-0001')
    expect(list.text).toContain('陈某某')
    const bad = tools.run('guardian_ticket_action', { ticketId: 'TK-20261210-0001', to: 'closed' })
    expect(bad.isError).toBe(true)
    expect(bad.text).toContain('非法工单迁移')
    const ok = tools.run('guardian_ticket_action', { ticketId: 'TK-20261210-0001', to: 'accepted', note: '已电话联系' })
    expect(ok.text).toContain('已更新为 accepted')
    expect(ok.text).toContain('in_progress')
  })

  it('reports an empty overdue scan and a quiet day', () => {
    const tools = runtime()
    expect(tools.run('guardian_overdue_scan', {}).text).toBe('没有超时工单。')
    expect(tools.run('guardian_daily_brief', {}).text).toContain('2026-12-10 守护简报')
  })

  it('matches policies with reasons for both hits and misses', () => {
    const tools = runtime()
    const hit = tools.run('guardian_match_policies', { residentId: 'R-1001' })
    expect(hit.text).toContain('命中 3 条政策')
    expect(hit.text).not.toContain('未命中：')

    const miss = tools.run('guardian_match_policies', { residentId: 'R-1002' })
    expect(miss.text).toContain('命中 0 条政策')
    expect(miss.text).toContain('高龄老人津贴：未通过 年龄 ≥ 70')
  })

  it('briefs a resident and errors on unknown ids or tools', () => {
    const tools = runtime()
    tools.run('guardian_report_event', {
      residentId: 'R-1001',
      kind: 'fall',
      summary: '跌倒',
      factors: factors.orange,
      at: BASE
    })
    const brief = tools.run('guardian_resident_brief', { residentId: 'R-1001' })
    expect(brief.text).toContain('陈某某')
    expect(brief.text).toContain('未闭环工单 1 张')
    expect(tools.run('guardian_resident_brief', { residentId: 'R-0' }).isError).toBe(true)
    expect(tools.run('guardian_nope', {}).isError).toBe(true)
  })
})