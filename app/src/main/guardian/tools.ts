/** Agent-facing tools: thin, deterministic wrappers over the engine and store. */
import { GuardianEngine, type DailyBrief } from './engine'
import { evaluatePolicy } from './policy'
import type { GuardianStore } from './store'
import type {
  EventKind,
  EventSource,
  GuardianRecord,
  RiskFactors,
  TicketStatus
} from './types'
import { nextStatuses } from './ticket'

export interface ToolOutcome {
  text: string
  isError?: boolean
}

export interface GuardianToolDefinition {
  name: string
  description: string
  inputSchema: {
    type: 'object'
    properties?: Record<string, unknown>
    required?: string[]
    additionalProperties?: boolean
  }
}

export interface GuardianRuntime {
  definitions: GuardianToolDefinition[]
  run(name: string, args: Record<string, unknown>): ToolOutcome
}

const EVENT_KINDS: EventKind[] = ['fall', 'sos', 'vital', 'ebike', 'silence', 'welfare']
const SOURCES: EventSource[] = ['resident', 'neighbor', 'sensor', 'grid_staff']
const TICKET_STATUSES: TicketStatus[] = [
  'pending_verify',
  'accepted',
  'in_progress',
  'resolved',
  'followup_due',
  'closed',
  'rejected',
  'reassigned'
]

const FACTORS_SCHEMA = {
  type: 'object',
  properties: {
    symptom: { type: 'number', description: '症状严重度 0-10' },
    duration: { type: 'number', description: '持续时长归一化 0-10' },
    vulnerability: { type: 'number', description: '脆弱系数 0-1：独居 0.4 + 高龄 0.3 + 失能 0.3' },
    history: { type: 'number', description: '近 30 天同类事件次数，内部截断到 5' },
    responded: { type: 'number', description: '已响应程度 0-1' }
  },
  required: ['symptom', 'duration', 'vulnerability'],
  additionalProperties: false
}

export const GUARDIAN_TOOL_DEFINITIONS: GuardianToolDefinition[] = [
  {
    name: 'guardian_report_event',
    description:
      '上报一条社区守护事件（跌倒、求助、体征异常、电动车进电梯、久未活动、福利咨询），由确定性规则评分并自动开工单。适用于独居老人安全守护场景。',
    inputSchema: {
      type: 'object',
      properties: {
        residentId: { type: 'string', description: '居民档案号，如 R-1001' },
        kind: { type: 'string', enum: EVENT_KINDS },
        summary: { type: 'string', description: '一句话描述发生了什么' },
        source: { type: 'string', enum: SOURCES, description: '事件来源，默认 resident' },
        factors: FACTORS_SCHEMA,
        at: { type: 'string', description: 'ISO 时间，省略则取当前时间' }
      },
      required: ['residentId', 'kind', 'summary', 'factors'],
      additionalProperties: false
    }
  },
  {
    name: 'guardian_list_tickets',
    description: '查看守护工单看板，可按状态过滤。返回工单、事件摘要与当前责任人。',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: TICKET_STATUSES, description: '只看该状态的工单' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'guardian_ticket_action',
    description:
      '推进一张工单的状态（受理、处理中、办结、回访、关闭、驳回、改派）。状态机之外的目标会被拒绝。',
    inputSchema: {
      type: 'object',
      properties: {
        ticketId: { type: 'string' },
        to: { type: 'string', enum: TICKET_STATUSES },
        note: { type: 'string', description: '处理说明，会写入时间线' }
      },
      required: ['ticketId', 'to'],
      additionalProperties: false
    }
  },
  {
    name: 'guardian_overdue_scan',
    description: '扫描超时工单并给出催办、改派或回访建议（只读，不自动改状态）。',
    inputSchema: {
      type: 'object',
      properties: { at: { type: 'string', description: '以该 ISO 时间计算超时，省略则取当前时间' } },
      additionalProperties: false
    }
  },
  {
    name: 'guardian_match_policies',
    description: '按老人档案逐条比对政策条件，输出命中项、未命中原因、材料与办理渠道。',
    inputSchema: {
      type: 'object',
      properties: { residentId: { type: 'string' } },
      required: ['residentId'],
      additionalProperties: false
    }
  },
  {
    name: 'guardian_resident_brief',
    description: '查看一位老人的档案摘要：基本信息、慢病、近期事件与未闭环工单。',
    inputSchema: {
      type: 'object',
      properties: { residentId: { type: 'string' } },
      required: ['residentId'],
      additionalProperties: false
    }
  },
  {
    name: 'guardian_daily_brief',
    description: '生成某一天的守护简报：事件数、风险分布、新开工单、未闭环与超时。',
    inputSchema: {
      type: 'object',
      properties: { date: { type: 'string', description: 'YYYY-MM-DD，省略则取今天' } },
      additionalProperties: false
    }
  }
]

function readNumber(source: Record<string, unknown>, key: string, fallback = 0): number {
  const value = Number(source[key])
  return Number.isFinite(value) ? value : fallback
}

function readFactors(args: Record<string, unknown>): RiskFactors {
  const raw = (args.factors ?? {}) as Record<string, unknown>
  return {
    symptom: readNumber(raw, 'symptom'),
    duration: readNumber(raw, 'duration'),
    vulnerability: readNumber(raw, 'vulnerability'),
    history: readNumber(raw, 'history'),
    responded: readNumber(raw, 'responded')
  }
}

function levelLabel(level: string): string {
  return { blue: '蓝', yellow: '黄', orange: '橙', red: '红' }[level] ?? level
}

function describeResident(resident: GuardianRecord): string {
  const profile = resident.profile
  const parts = [`${resident.name}（${resident.id}，${profile.age} 岁`]
  parts.push(profile.livingAlone ? '独居' : '非独居')
  if (profile.disabilityLevel > 0) parts.push(`失能 ${profile.disabilityLevel} 级`)
  const diseases = profile.chronicDiseases ?? []
  if (diseases.length > 0) parts.push(`慢病：${diseases.join('、')}`)
  return `${parts.join('，')}）\n地址：${resident.address}\n电话：${resident.phone}`
}

function renderBrief(brief: DailyBrief): string {
  const lines = [
    `${brief.date} 守护简报`,
    `事件 ${brief.events} 条（蓝 ${brief.byLevel.blue} / 黄 ${brief.byLevel.yellow} / 橙 ${brief.byLevel.orange} / 红 ${brief.byLevel.red}）`,
    `新开工单 ${brief.ticketsOpened} 张，未闭环 ${brief.openTickets} 张，超时待处理 ${brief.overdue} 条`
  ]
  if (brief.highlights.length > 0) lines.push('重点：', ...brief.highlights.map((item) => `- ${item}`))
  return lines.join('\n')
}

export function createGuardianRuntime(
  store: GuardianStore,
  now?: () => string
): GuardianRuntime {
  const engine = new GuardianEngine(store, now ? { now } : {})

  const run = (name: string, args: Record<string, unknown>): ToolOutcome => {
    if (name === 'guardian_report_event') {
      const residentId = String(args.residentId ?? '').trim()
      const summary = String(args.summary ?? '').trim()
      const kind = String(args.kind ?? '')
      const source = String(args.source ?? 'resident')
      if (!residentId || !summary) return { text: 'residentId 与 summary 不能为空', isError: true }
      if (!EVENT_KINDS.includes(kind as EventKind)) {
        return { text: `kind 必须是：${EVENT_KINDS.join(' / ')}`, isError: true }
      }
      if (!SOURCES.includes(source as EventSource)) {
        return { text: `source 必须是：${SOURCES.join(' / ')}`, isError: true }
      }
      const resident = store.findResident(residentId)
      if (!resident) return { text: `档案不存在：${residentId}`, isError: true }

      const result = engine.ingest({
        residentId,
        kind: kind as EventKind,
        summary,
        source: source as EventSource,
        factors: readFactors(args),
        at: typeof args.at === 'string' ? args.at : undefined
      })
      const risk = result.event.risk
      const lines = [
        `事件 ${result.event.id} 已记录：${summary}`,
        `居民：${resident.name}（${residentId}）`,
        `风险：${risk.score} 分（${levelLabel(risk.level)}）`,
        `分项：症状 ${risk.contributions.symptom} / 时长 ${risk.contributions.duration} / 脆弱 ${risk.contributions.vulnerability} / 频次 ${risk.contributions.history} / 已响应 ${risk.contributions.responded}`
      ]
      if (result.ticket) {
        lines.push(`工单：${result.ticket.id} 已派给 ${result.ticket.assignee}（pending_verify）`)
      } else {
        lines.push('未达建单阈值（橙/红），仅记录事件并建议持续观察。')
      }
      return { text: lines.join('\n') }
    }

    if (name === 'guardian_list_tickets') {
      const filter = typeof args.status === 'string' ? (args.status as TicketStatus) : null
      const tickets = store.listTickets().filter((ticket) => !filter || ticket.status === filter)
      if (tickets.length === 0) return { text: '没有符合条件的工单。' }
      const lines = tickets.map((ticket) => {
        const event = store.findEvent(ticket.eventId)
        const resident = event ? store.findResident(event.residentId) : null
        const who = resident ? `${resident.name}（${resident.id}）` : (event?.residentId ?? '未知居民')
        const summary = event?.summary ?? ''
        return `${ticket.id} [${ticket.status}] ${who} → ${ticket.assignee}\n  ${summary}`
      })
      return { text: `共 ${tickets.length} 张工单：\n${lines.join('\n')}` }
    }

    if (name === 'guardian_ticket_action') {
      const ticketId = String(args.ticketId ?? '').trim()
      const to = String(args.to ?? '') as TicketStatus
      if (!ticketId) return { text: 'ticketId 不能为空', isError: true }
      if (!TICKET_STATUSES.includes(to)) {
        return { text: `to 必须是：${TICKET_STATUSES.join(' / ')}`, isError: true }
      }
      const updated = engine.advance(ticketId, to, typeof args.note === 'string' ? args.note : undefined)
      return {
        text: `${updated.id} 已更新为 ${updated.status}，责任人 ${updated.assignee}。\n可继续流转：${
          nextStatuses(updated.status).join(' / ') || '无（终态）'
        }`
      }
    }

    if (name === 'guardian_overdue_scan') {
      const findings = engine.scanOverdue(typeof args.at === 'string' ? args.at : undefined)
      if (findings.length === 0) return { text: '没有超时工单。' }
      return { text: `超时 ${findings.length} 条：\n${findings.map((item) => `- ${item.suggestion}`).join('\n')}` }
    }

    if (name === 'guardian_match_policies') {
      const residentId = String(args.residentId ?? '').trim()
      const resident = store.findResident(residentId)
      if (!resident) return { text: `档案不存在：${residentId}`, isError: true }
      const policies = store.listPolicies()
      if (policies.length === 0) return { text: '政策库为空。', isError: true }
      const evaluations = policies.map((policy) => evaluatePolicy(resident.profile, policy))
      const matched = evaluations
        .filter((item) => item.matched)
        .sort((a, b) => b.passed.length - a.passed.length)
      const missed = evaluations.filter((item) => !item.matched)

      const lines: string[] = [`${describeResident(resident)}\n命中 ${matched.length} 条政策：`]
      if (matched.length === 0) lines.push('- 无')
      matched.forEach((item, index) => {
        lines.push(
          `${index + 1}. ${item.policy.name}（通过：${item.passed.join('、') || '无条件'}）`,
          `   待遇：${item.policy.benefit}`,
          `   材料：${item.policy.materials.join('、')}`,
          `   渠道：${item.policy.channel}`,
          `   依据：${item.policy.source}`
        )
      })
      if (missed.length > 0) {
        lines.push('未命中：')
        for (const item of missed) {
          lines.push(`- ${item.policy.name}：未通过 ${item.failed.join('、')}`)
        }
      }
      return { text: lines.join('\n') }
    }

    if (name === 'guardian_resident_brief') {
      const residentId = String(args.residentId ?? '').trim()
      const resident = store.findResident(residentId)
      if (!resident) return { text: `档案不存在：${residentId}`, isError: true }
      const events = store.listEvents().filter((event) => event.residentId === residentId)
      const openTickets = store.listTickets().filter((ticket) => {
        const event = store.findEvent(ticket.eventId)
        return (
          event?.residentId === residentId &&
          ticket.status !== 'closed' &&
          ticket.status !== 'rejected'
        )
      })
      const recent = events.slice(-3).reverse()
      const lines = [describeResident(resident), `事件 ${events.length} 条，未闭环工单 ${openTickets.length} 张`]
      for (const event of recent) {
        lines.push(`- ${event.at.slice(0, 16).replace('T', ' ')} ${event.summary}（${event.risk.score} 分）`)
      }
      return { text: lines.join('\n') }
    }

    if (name === 'guardian_daily_brief') {
      const fallback = now ? now().slice(0, 10) : new Date().toISOString().slice(0, 10)
      const date = typeof args.date === 'string' && args.date ? args.date.slice(0, 10) : fallback
      return { text: renderBrief(engine.dailyBrief(date)) }
    }

    return { text: `未知守护工具：${name}`, isError: true }
  }

  return {
    definitions: GUARDIAN_TOOL_DEFINITIONS,
    run(name, args) {
      try {
        return run(name, args)
      } catch (error) {
        return { text: error instanceof Error ? error.message : String(error), isError: true }
      }
    }
  }
}