import { describe, expect, it } from 'vitest'
import { computeRisk } from '../app/src/main/guardian/risk'
import { canTransition, isTerminal, nextStatuses, transition } from '../app/src/main/guardian/ticket'
import { evaluatePolicy, matchPolicies } from '../app/src/main/guardian/policy'
import type { GuardianProfile, GuardianTicket, PolicyRule } from '../app/src/main/guardian/types'

const zero = { symptom: 0, duration: 0, vulnerability: 0, history: 0, responded: 0 }

describe('computeRisk', () => {
  it('returns blue at zero', () => {
    const result = computeRisk(zero)
    expect(result.score).toBe(0)
    expect(result.level).toBe('blue')
  })

  it('reaches 100 and red at full severity without response', () => {
    const result = computeRisk({ symptom: 10, duration: 10, vulnerability: 1, history: 5, responded: 0 })
    expect(result.score).toBe(100)
    expect(result.level).toBe('red')
  })

  it('applies the response discount', () => {
    const result = computeRisk({ symptom: 10, duration: 10, vulnerability: 1, history: 5, responded: 1 })
    expect(result.score).toBe(80)
    expect(result.level).toBe('red')
  })

  it('matches the documented 78 example', () => {
    const result = computeRisk({ symptom: 8, duration: 7, vulnerability: 0.9, history: 3, responded: 0 })
    expect(result.score).toBe(78)
    expect(result.level).toBe('orange')
  })

  it('puts thresholds on the documented boundaries', () => {
    expect(computeRisk({ ...zero, symptom: 9.975 }).level).toBe('blue')
    expect(computeRisk({ ...zero, symptom: 10 }).level).toBe('yellow')
    expect(computeRisk({ ...zero, symptom: 10, duration: 8 }).level).toBe('orange')
    expect(computeRisk({ ...zero, symptom: 10, duration: 8, vulnerability: 0.796 }).level).toBe('orange')
    expect(computeRisk({ ...zero, symptom: 10, duration: 8, vulnerability: 0.8 }).level).toBe('red')
  })

  it('clamps out-of-range and non-finite input', () => {
    expect(computeRisk({ ...zero, symptom: -5 }).score).toBe(0)
    expect(computeRisk({ ...zero, symptom: Number.NaN }).score).toBe(0)
    expect(computeRisk({ ...zero, history: 99, vulnerability: 2, responded: 2 }).score).toBe(15)
  })
})

function makeTicket(): GuardianTicket {
  return {
    id: 'G-1',
    eventId: 'E-1',
    status: 'pending_verify',
    assignee: 'grid-1',
    timeline: [{ at: '2026-12-10T08:00:00Z', from: null, to: 'pending_verify' }]
  }
}

describe('ticket state machine', () => {
  it('walks the happy path and appends timeline entries', () => {
    let ticket = makeTicket()
    const path = ['accepted', 'in_progress', 'resolved', 'followup_due', 'closed'] as const
    for (const [index, status] of path.entries()) {
      ticket = transition(ticket, status, `2026-12-10T09:0${index}:00Z`)
    }
    expect(ticket.status).toBe('closed')
    expect(ticket.timeline).toHaveLength(6)
    expect(ticket.timeline[ticket.timeline.length - 1].from).toBe('followup_due')
  })

  it('rejects illegal jumps without mutating the input', () => {
    const ticket = makeTicket()
    expect(() => transition(ticket, 'closed', 'now')).toThrow('非法工单迁移')
    expect(ticket.status).toBe('pending_verify')
    expect(ticket.timeline).toHaveLength(1)
  })

  it('exposes terminal and next states', () => {
    expect(isTerminal('closed')).toBe(true)
    expect(isTerminal('pending_verify')).toBe(false)
    expect(nextStatuses('pending_verify')).toEqual(['accepted', 'rejected'])
    expect(canTransition('accepted', 'in_progress')).toBe(true)
    expect(canTransition('accepted', 'closed')).toBe(false)
  })
})

const profile: GuardianProfile = {
  age: 72,
  livingAlone: true,
  disabilityLevel: 2,
  hukou: 'local',
  incomeLevel: 'low',
  chronicDiseases: ['高血压']
}

const adaptive: PolicyRule = {
  id: 'adaptive',
  name: '适老化改造',
  conditions: { ageMin: 60, disabilityLevelMin: 1, hukou: 'local', chronicDisease: '高血压' },
  benefit: '每户最高 3000 元',
  materials: ['身份证'],
  channel: '社区工作站',
  source: '待回填'
}

const meal: PolicyRule = {
  id: 'meal',
  name: '助餐补贴',
  conditions: { ageMin: 65 },
  benefit: '每餐补贴',
  materials: ['身份证'],
  channel: '社区食堂',
  source: '待回填'
}

const far: PolicyRule = {
  id: 'far',
  name: '高龄津贴',
  conditions: { ageMin: 90 },
  benefit: '每月津贴',
  materials: ['身份证'],
  channel: '民政',
  source: '待回填'
}

describe('policy matching', () => {
  it('matches when every condition passes and explains why', () => {
    const result = evaluatePolicy(profile, adaptive)
    expect(result.matched).toBe(true)
    expect(result.failed).toEqual([])
    expect(result.passed).toHaveLength(4)
  })

  it('reports the failed condition instead of guessing', () => {
    const result = evaluatePolicy(profile, far)
    expect(result.matched).toBe(false)
    expect(result.failed).toEqual(['年龄 ≥ 90'])
  })

  it('treats an empty condition set as universally matched', () => {
    const result = evaluatePolicy(profile, { ...meal, conditions: {} })
    expect(result.matched).toBe(true)
    expect(result.passed).toEqual([])
  })

  it('returns matched policies only, most specific first', () => {
    const result = matchPolicies(profile, [meal, far, adaptive])
    expect(result.map((item) => item.policy.id)).toEqual(['adaptive', 'meal'])
  })
})