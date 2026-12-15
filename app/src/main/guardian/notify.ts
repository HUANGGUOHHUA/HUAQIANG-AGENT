/**
 * 主动通知器：把确定性的风险结果翻译成「数字人可以说出口」的通知。
 * 只有橙 / 红事件和超时工单会产生通知；蓝 / 黄只入库不打扰，避免制造噪音。
 */
import { GuardianEngine } from './engine'
import type { GuardianStore } from './store'
import type { GuardianEvent, GuardianRecord, OverdueAction, RiskLevel } from './types'

export type GuardianNoticeTone = 'danger' | 'warn' | 'info'
export type GuardianNoticeKind = 'event' | 'overdue'

export interface GuardianNotice {
  id: string
  at: string
  kind: GuardianNoticeKind
  tone: GuardianNoticeTone
  /** 用于界面与数字人着色；超时通知按紧急度取橙 / 红。 */
  level: RiskLevel
  title: string
  message: string
  residentId?: string
  ticketId?: string
}

export interface GuardianNotifierOptions {
  store: GuardianStore
  now?: () => string
}

export interface GuardianNotifier {
  /** 事件通知：橙 / 红返回通知，蓝 / 黄返回 null（只记事件不打扰）。 */
  notifyEvent(event: GuardianEvent, resident: GuardianRecord | null): GuardianNotice | null
  /** 超时轮询：同一 (工单, 状态, 动作) 只提醒一次。 */
  pollOverdue(): GuardianNotice[]
  /** 当前未读（未关闭）通知，按产生顺序。 */
  list(): GuardianNotice[]
  /** 传 id 关闭一条；不传 id 清空全部。 */
  dismiss(id?: string): void
}

const ACTION_TEXT: Record<OverdueAction, string> = {
  remind: '催办',
  escalate: '改派上级',
  followup: '回访'
}

export function createGuardianNotifier(options: GuardianNotifierOptions): GuardianNotifier {
  const now = options.now ?? (() => new Date().toISOString())
  const engine = new GuardianEngine(options.store, { now })
  const pending: GuardianNotice[] = []
  const seenEvents = new Set<string>()
  const seenOverdue = new Set<string>()

  return {
    notifyEvent(event, resident) {
      if (seenEvents.has(event.id)) return null
      seenEvents.add(event.id)
      if (event.risk.level !== 'orange' && event.risk.level !== 'red') return null

      const name = resident?.name ?? event.residentId
      const notice: GuardianNotice = {
        id: `NT-${event.id}`,
        at: event.at,
        kind: 'event',
        tone: event.risk.level === 'red' ? 'danger' : 'warn',
        level: event.risk.level,
        title: event.risk.level === 'red' ? '红色预警' : '橙色预警',
        message: `${name}${event.summary}，风险 ${event.risk.score} 分，${
          event.ticketId ? `已生成工单 ${event.ticketId}` : '未达建单阈值'
        }。`,
        residentId: event.residentId,
        ticketId: event.ticketId ?? undefined
      }
      pending.push(notice)
      return notice
    },

    pollOverdue() {
      const at = now()
      const fresh: GuardianNotice[] = []
      for (const finding of engine.scanOverdue(at)) {
        const key = `${finding.ticketId}:${finding.status}:${finding.action}`
        if (seenOverdue.has(key)) continue
        seenOverdue.add(key)
        const notice: GuardianNotice = {
          id: `NT-OD-${finding.ticketId}-${finding.status}-${finding.action}`,
          at,
          kind: 'overdue',
          tone: finding.action === 'escalate' ? 'danger' : 'warn',
          level: finding.action === 'escalate' ? 'red' : 'orange',
          title: `工单超时：建议${ACTION_TEXT[finding.action]}`,
          message: finding.suggestion,
          ticketId: finding.ticketId
        }
        pending.push(notice)
        fresh.push(notice)
      }
      return fresh
    },

    list: () => [...pending],

    dismiss(id) {
      if (id === undefined) {
        pending.length = 0
        return
      }
      const index = pending.findIndex((notice) => notice.id === id)
      if (index >= 0) pending.splice(index, 1)
    }
  }
}