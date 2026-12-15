/** Guardian data lives in plain JSON files so it can be inspected and tested off-Electron. */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { GuardianEvent, GuardianRecord, GuardianTicket, PolicyRule } from './types'

export interface GuardianSeed {
  residents: GuardianRecord[]
  policies: PolicyRule[]
}

export interface GuardianStore {
  listResidents(): GuardianRecord[]
  findResident(id: string): GuardianRecord | null
  listPolicies(): PolicyRule[]
  listEvents(): GuardianEvent[]
  findEvent(id: string): GuardianEvent | null
  listTickets(): GuardianTicket[]
  findTicket(id: string): GuardianTicket | null
  upsertEvent(event: GuardianEvent): void
  upsertTicket(ticket: GuardianTicket): void
  /** 只在对应文件还不存在时写入种子数据，重复启动不会覆盖用户改动。 */
  seedIfEmpty(seed: GuardianSeed): void
}

function readArray<T>(file: string, fallback: T[]): T[] {
  if (!existsSync(file)) return fallback
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return Array.isArray(parsed) ? (parsed as T[]) : fallback
  } catch {
    // Keep the broken file instead of silently overwriting the scene.
    try {
      renameSync(file, `${file}.broken-${Date.now()}`)
    } catch {
      // Backup failure must not make the app unusable.
    }
    return fallback
  }
}

function writeArray<T>(file: string, rows: T[]): void {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(temp, JSON.stringify(rows, null, 2), 'utf8')
  try {
    renameSync(temp, file)
  } catch (error) {
    try {
      unlinkSync(temp)
    } catch {
      // Ignore cleanup failures.
    }
    throw error
  }
}

function upsertRow<T extends { id: string }>(rows: T[], row: T): T[] {
  const index = rows.findIndex((item) => item.id === row.id)
  if (index === -1) return [...rows, row]
  const next = [...rows]
  next[index] = row
  return next
}

export function createGuardianStore(dir: string): GuardianStore {
  mkdirSync(dir, { recursive: true })
  const files = {
    residents: join(dir, 'residents.json'),
    policies: join(dir, 'policies.json'),
    events: join(dir, 'events.json'),
    tickets: join(dir, 'tickets.json')
  }
  const cache: {
    residents?: GuardianRecord[]
    policies?: PolicyRule[]
    events?: GuardianEvent[]
    tickets?: GuardianTicket[]
  } = {}

  const residents = (): GuardianRecord[] =>
    (cache.residents ??= readArray<GuardianRecord>(files.residents, []))
  const policies = (): PolicyRule[] =>
    (cache.policies ??= readArray<PolicyRule>(files.policies, []))
  const events = (): GuardianEvent[] => (cache.events ??= readArray<GuardianEvent>(files.events, []))
  const tickets = (): GuardianTicket[] =>
    (cache.tickets ??= readArray<GuardianTicket>(files.tickets, []))

  return {
    listResidents: residents,
    findResident: (id) => residents().find((item) => item.id === id) ?? null,
    listPolicies: policies,
    listEvents: events,
    findEvent: (id) => events().find((item) => item.id === id) ?? null,
    listTickets: tickets,
    findTicket: (id) => tickets().find((item) => item.id === id) ?? null,
    upsertEvent(event) {
      cache.events = upsertRow(events(), event)
      writeArray(files.events, cache.events)
    },
    upsertTicket(ticket) {
      cache.tickets = upsertRow(tickets(), ticket)
      writeArray(files.tickets, cache.tickets)
    },
    seedIfEmpty(seed) {
      if (!existsSync(files.residents)) {
        cache.residents = seed.residents
        writeArray(files.residents, seed.residents)
      }
      if (!existsSync(files.policies)) {
        cache.policies = seed.policies
        writeArray(files.policies, seed.policies)
      }
    }
  }
}