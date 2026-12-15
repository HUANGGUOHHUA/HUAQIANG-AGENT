/**
 * 后台守护协调器。
 * - 定时只做「超时轮询」，不会凭空产生事件，避免污染真实数据。
 * - 检测源巡检由界面或演示显式触发，mock 源产出的信号才入库。
 */
import { GuardianEngine } from './engine'
import {
  createDetectionSource,
  listDetectionSources,
  type DetectionSignal,
  type DetectionSource,
  type DetectionSourceKind,
  type DetectionSourceStatus
} from './detect'
import type { GuardianNotice, GuardianNotifier } from './notify'
import type { GuardianStore } from './store'

export interface GuardianMonitorOptions {
  store: GuardianStore
  notifier: GuardianNotifier
  /** 后台产生的通知（超时、巡检），主进程通过它推送到渲染层。 */
  send: (notice: GuardianNotice) => void
  detection?: DetectionSource
  detectionKind?: DetectionSourceKind
  detectionOptions?: { videoPath?: string; yoloModelPath?: string }
  intervalMs?: number
  now?: () => string
  setInterval?: typeof setInterval
  clearInterval?: typeof clearInterval
}

export interface GuardianMonitor {
  start(): void
  stop(): void
  /** 后台单步：只扫描超时，返回本次新通知。 */
  tick(): GuardianNotice[]
  /** 显式巡检检测源：可用源产出的信号入库并生成通知。 */
  pollDetection(): { signals: DetectionSignal[]; notices: GuardianNotice[] }
  /** 当前检测源状态，供界面展示可插拔情况。 */
  detectionStatuses(): DetectionSourceStatus[]
}

export function createGuardianMonitor(options: GuardianMonitorOptions): GuardianMonitor {
  const now = options.now ?? (() => new Date().toISOString())
  const engine = new GuardianEngine(options.store, { now })
  const source =
    options.detection ?? createDetectionSource(options.detectionKind ?? 'mock', options.detectionOptions)
  const intervalMs = options.intervalMs ?? 60_000
  const setIntervalFn = options.setInterval ?? setInterval
  const clearIntervalFn = options.clearInterval ?? clearInterval
  let timer: ReturnType<typeof setInterval> | null = null

  const emit = (notices: GuardianNotice[]): GuardianNotice[] => {
    for (const notice of notices) options.send(notice)
    return notices
  }

  return {
    start() {
      if (timer) return
      timer = setIntervalFn(() => {
        emit(options.notifier.pollOverdue())
      }, intervalMs)
      // 后台轮询不应阻止应用退出。
      ;(timer as unknown as { unref?: () => void }).unref?.()
    },

    stop() {
      if (!timer) return
      clearIntervalFn(timer)
      timer = null
    },

    tick() {
      return emit(options.notifier.pollOverdue())
    },

    pollDetection() {
      const at = now()
      const signals = source.poll(at)
      const notices: GuardianNotice[] = []
      for (const signal of signals) {
        const resident = options.store.findResident(signal.residentId)
        const result = engine.ingest({
          residentId: signal.residentId,
          kind: signal.kind,
          summary: signal.summary,
          source: signal.source,
          factors: signal.factors,
          at: signal.at ?? at
        })
        const notice = options.notifier.notifyEvent(result.event, resident)
        if (notice) notices.push(notice)
      }
      return { signals, notices: emit(notices) }
    },

    detectionStatuses() {
      const statuses = listDetectionSources(options.detectionOptions)
      const override = source.status()
      const index = statuses.findIndex((item) => item.id === override.id)
      if (index >= 0) statuses[index] = override
      else statuses.push(override)
      return statuses
    }
  }
}