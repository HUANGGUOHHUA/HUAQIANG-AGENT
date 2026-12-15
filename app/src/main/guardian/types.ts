/** Guardian domain types shared by risk scoring, tickets and policy matching. */

export type RiskLevel = 'blue' | 'yellow' | 'orange' | 'red'

export interface RiskFactors {
  /** 症状严重度，0-10 */
  symptom: number
  /** 持续时长归一化，0-10 */
  duration: number
  /** 脆弱系数，0-1（独居 0.4 + 高龄 0.3 + 失能 0.3） */
  vulnerability: number
  /** 近 30 天同类事件次数，内部截断到 5 次 */
  history: number
  /** 已响应程度，0-1 */
  responded: number
}

export interface RiskContributions {
  symptom: number
  duration: number
  vulnerability: number
  history: number
  responded: number
}

export interface RiskResult {
  score: number
  level: RiskLevel
  contributions: RiskContributions
}

export type TicketStatus =
  | 'pending_verify'
  | 'accepted'
  | 'in_progress'
  | 'resolved'
  | 'followup_due'
  | 'closed'
  | 'rejected'
  | 'reassigned'

export interface TicketTimelineEntry {
  at: string
  from: TicketStatus | null
  to: TicketStatus
  note?: string
}

export interface GuardianTicket {
  id: string
  eventId: string
  status: TicketStatus
  assignee: string
  timeline: TicketTimelineEntry[]
}

export type Hukou = 'local' | 'non_local'
export type IncomeLevel = 'low' | 'normal'

export interface GuardianProfile {
  age: number
  livingAlone: boolean
  disabilityLevel: number
  hukou: Hukou
  incomeLevel?: IncomeLevel
  chronicDiseases?: string[]
}

export interface PolicyConditions {
  ageMin?: number
  ageMax?: number
  livingAlone?: boolean
  disabilityLevelMin?: number
  hukou?: Hukou
  incomeLevel?: IncomeLevel
  chronicDisease?: string
}

export interface PolicyRule {
  id: string
  name: string
  conditions: PolicyConditions
  benefit: string
  materials: string[]
  channel: string
  source: string
}

export interface PolicyEvaluation {
  policy: PolicyRule
  matched: boolean
  passed: string[]
  failed: string[]
}
export type EventKind = 'fall' | 'sos' | 'vital' | 'ebike' | 'silence' | 'welfare'

/** 事件来源：老人本人、邻居、传感器、网格员。 */
export type EventSource = 'resident' | 'neighbor' | 'sensor' | 'grid_staff'

export interface GuardianEvent {
  id: string
  residentId: string
  kind: EventKind
  summary: string
  source: EventSource
  /** ISO 时间 */
  at: string
  factors: RiskFactors
  risk: RiskResult
  ticketId: string | null
}

/** 档案记录：联系方式与政策匹配所需的画像分开存放。 */
export interface GuardianRecord {
  id: string
  name: string
  address: string
  phone: string
  profile: GuardianProfile
}

export type OverdueAction = 'remind' | 'escalate' | 'followup'

export interface OverdueFinding {
  ticketId: string
  status: TicketStatus
  action: OverdueAction
  overdueMinutes: number
  suggestion: string
}