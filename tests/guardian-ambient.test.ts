import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createDetectionSource, listDetectionSources } from '../app/src/main/guardian/detect'
import { createGuardianNotifier } from '../app/src/main/guardian/notify'
import { createGuardianMonitor } from '../app/src/main/guardian/monitor'
import { GuardianEngine } from '../app/src/main/guardian/engine'
import { demoSeed } from '../app/src/main/guardian/seed'
import { createGuardianStore, type GuardianStore } from '../app/src/main/guardian/store'
import type { RiskFactors } from '../app/src/main/guardian/types'

const dirs: string[] = []
const BASE = '2026-12-10T08:00:00.000Z'

function makeStore(): GuardianStore {
  const dir = mkdtempSync(join(tmpdir(), 'hq-guardian-ambient-'))
  dirs.push(dir)
  const store = createGuardianStore(dir)
  store.seedIfEmpty(demoSeed())
  return store
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const orangeFactors: RiskFactors = {
  symptom: 8,
  duration: 7,
  vulnerability: 0.9,
  history: 3,
  responded: 0
}

describe('detection sources', () => {
  it('rotates mock signals in a reproducible order', () => {
    const source = createDetectionSource('mock')
    expect(source.status().available).toBe(true)
    expect(source.poll(BASE).map((signal) => signal.kind)).toEqual(['ebike'])
    expect(source.poll(BASE).map((signal) => signal.kind)).toEqual(['fall'])
    expect(source.poll(BASE).map((signal) => signal.kind)).toEqual(['vital'])
    expect(source.poll(BASE).map((signal) => signal.kind)).toEqual(['ebike'])
  })

  it('keeps video / yolo unavailable with an explicit reason', () => {
    const video = createDetectionSource('video')
    const yolo = createDetectionSource('yolo')
    expect(video.status().available).toBe(false)
    expect(video.status().reason).toContain('未配置视频源')
    expect(video.poll(BASE)).toEqual([])
    expect(yolo.status().available).toBe(false)
    expect(yolo.status().reason).toContain('未配置 YOLO 模型权重')
    expect(yolo.poll(BASE)).toEqual([])
  })

  it('stays honest about missing decoders even when configured', () => {
    const video = createDetectionSource('video', { videoPath: 'rtsp://cam' })
    const yolo = createDetectionSource('yolo', { yoloModelPath: 'best.pt' })
    expect(video.status().available).toBe(false)
    expect(video.status().reason).toContain('尚未接入')
    expect(yolo.status().available).toBe(false)
    expect(yolo.status().reason).toContain('尚未接入')
  })

  it('lists exactly one usable source', () => {
    const statuses = listDetectionSources()
    expect(statuses).toHaveLength(3)
    expect(statuses.filter((item) => item.available).map((item) => item.id)).toEqual(['mock'])
    expect(statuses.every((item) => item.id === 'mock' || item.reason.length > 0)).toBe(true)
  })
})

describe('guardian notifier', () => {
  it('notifies orange events and ignores blue ones', () => {
    const store = makeStore()
    const notifier = createGuardianNotifier({ store, now: () => BASE })
    const engine = new GuardianEngine(store, { now: () => BASE })

    const blue = engine.ingest({
      residentId: 'R-1001',
      kind: 'welfare',
      summary: '咨询',
      source: 'resident',
      factors: { symptom: 0, duration: 0, vulnerability: 0, history: 0, responded: 0 }
    })
    expect(notifier.notifyEvent(blue.event, store.findResident('R-1001'))).toBeNull()

    const hot = engine.ingest({
      residentId: 'R-1003',
      kind: 'sos',
      summary: '一键呼叫',
      source: 'sensor',
      factors: { symptom: 10, duration: 10, vulnerability: 1, history: 5, responded: 0 }
    })
    const notice = notifier.notifyEvent(hot.event, store.findResident('R-1003'))
    expect(notice).not.toBeNull()
    expect(notice?.tone).toBe('danger')
    expect(notice?.message).toContain('王某某')
    expect(notice?.ticketId).toBe(hot.ticket?.id)
    expect(notifier.list()).toHaveLength(1)
  })

  it('dedupes repeated event notifications', () => {
    const store = makeStore()
    const notifier = createGuardianNotifier({ store, now: () => BASE })
    const engine = new GuardianEngine(store, { now: () => BASE })
    const result = engine.ingest({
      residentId: 'R-1001',
      kind: 'fall',
      summary: '跌倒',
      source: 'sensor',
      factors: orangeFactors
    })
    expect(notifier.notifyEvent(result.event, store.findResident('R-1001'))).not.toBeNull()
    expect(notifier.notifyEvent(result.event, store.findResident('R-1001'))).toBeNull()
    expect(notifier.list()).toHaveLength(1)
  })

  it('reports each overdue ticket once and dismisses by id', () => {
    let clock = BASE
    const store = makeStore()
    const notifier = createGuardianNotifier({ store, now: () => clock })
    const engine = new GuardianEngine(store, { now: () => clock })
    engine.ingest({
      residentId: 'R-1001',
      kind: 'fall',
      summary: '跌倒',
      source: 'sensor',
      factors: orangeFactors
    })

    clock = '2026-12-10T08:06:00.000Z'
    expect(engine.scanOverdue()).toHaveLength(1)
    const first = notifier.pollOverdue()
    expect(first).toHaveLength(1)
    expect(first[0].kind).toBe('overdue')
    expect(first[0].title).toContain('催办')
    expect(notifier.pollOverdue()).toHaveLength(0)

    notifier.dismiss(first[0].id)
    expect(notifier.list()).toHaveLength(0)
  })
})

describe('guardian monitor', () => {
  it('ticks overdue only and sends notices', () => {
    let clock = BASE
    const store = makeStore()
    const notifier = createGuardianNotifier({ store, now: () => clock })
    const engine = new GuardianEngine(store, { now: () => clock })
    engine.ingest({
      residentId: 'R-1001',
      kind: 'fall',
      summary: '跌倒',
      source: 'sensor',
      factors: orangeFactors
    })

    const sent: string[] = []
    const monitor = createGuardianMonitor({
      store,
      notifier,
      send: (notice) => sent.push(notice.id),
      now: () => clock
    })

    clock = '2026-12-10T08:06:00.000Z'
    expect(monitor.tick()).toHaveLength(1)
    expect(sent).toHaveLength(1)
    expect(monitor.tick()).toHaveLength(0)
  })

  it('pollDetection ingests mock signals and notifies high risk', () => {
    const store = makeStore()
    const notifier = createGuardianNotifier({ store, now: () => BASE })
    const sent: string[] = []
    const monitor = createGuardianMonitor({
      store,
      notifier,
      send: (notice) => sent.push(notice.id),
      now: () => BASE
    })

    const first = monitor.pollDetection()
    expect(first.signals).toHaveLength(1)
    expect(first.signals[0].kind).toBe('ebike')
    expect(first.notices).toHaveLength(1)
    expect(sent).toHaveLength(1)

    const second = monitor.pollDetection()
    expect(second.signals[0].kind).toBe('fall')
    expect(second.notices).toHaveLength(1)
  })

  it('registers and clears the background timer once', () => {
    const store = makeStore()
    const notifier = createGuardianNotifier({ store, now: () => BASE })
    const unref = vi.fn()
    const setIntervalFn = vi.fn(() => ({ unref })) as unknown as typeof globalThis.setInterval
    const clearIntervalFn = vi.fn() as unknown as typeof globalThis.clearInterval
    const monitor = createGuardianMonitor({
      store,
      notifier,
      send: () => undefined,
      now: () => BASE,
      setInterval: setIntervalFn,
      clearInterval: clearIntervalFn
    })

    monitor.start()
    monitor.start()
    expect(setIntervalFn).toHaveBeenCalledTimes(1)
    expect(unref).toHaveBeenCalledTimes(1)
    monitor.stop()
    expect(clearIntervalFn).toHaveBeenCalledTimes(1)
  })

  it('exposes detection statuses with mock available', () => {
    const store = makeStore()
    const notifier = createGuardianNotifier({ store, now: () => BASE })
    const monitor = createGuardianMonitor({ store, notifier, send: () => undefined, now: () => BASE })
    const statuses = monitor.detectionStatuses()
    expect(statuses).toHaveLength(3)
    expect(statuses.find((item) => item.id === 'mock')?.available).toBe(true)
    expect(statuses.filter((item) => item.id !== 'mock').every((item) => !item.available)).toBe(true)
  })
})