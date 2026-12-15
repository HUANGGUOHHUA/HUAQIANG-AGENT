import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Bike,
  HeartPulse,
  RefreshCw,
  ShieldCheck,
  Siren,
  UserRound
} from 'lucide-react'
import type {
  GuardianDetectionStatusView,
  GuardianEventKind,
  GuardianNoticeView,
  GuardianPolicyHitView,
  GuardianReportInput,
  GuardianResidentView,
  GuardianRiskLevel,
  GuardianSnapshot,
  GuardianTicketStatus,
  GuardianTicketView
} from '../../../shared/types'
import { cn, stripIpcError } from '../lib/utils'

const LEVEL_LABEL: Record<GuardianRiskLevel, string> = {
  blue: '蓝',
  yellow: '黄',
  orange: '橙',
  red: '红'
}

const STATUS_LABEL: Record<GuardianTicketStatus, string> = {
  pending_verify: '待核实',
  accepted: '已受理',
  in_progress: '处理中',
  resolved: '已办结',
  followup_due: '待回访',
  closed: '已关闭',
  rejected: '已驳回',
  reassigned: '已改派'
}

const KIND_LABEL: Record<GuardianEventKind, string> = {
  fall: '跌倒',
  sos: '一键呼叫',
  vital: '体征异常',
  ebike: '电动车进楼',
  silence: '久未活动',
  welfare: '福利咨询'
}

const SOURCE_LABEL: Record<string, string> = {
  resident: '本人',
  neighbor: '邻居',
  sensor: '传感器',
  grid_staff: '网格员'
}

const SCENARIOS: Array<{
  kind: GuardianEventKind
  label: string
  summary: string
  symptom: number
  duration: number
  history: number
  icon: typeof AlertTriangle
}> = [
  {
    kind: 'fall',
    label: '跌倒',
    summary: '卫生间跌倒，邻居听到呼救',
    symptom: 8,
    duration: 7,
    history: 3,
    icon: AlertTriangle
  },
  {
    kind: 'sos',
    label: '一键呼叫',
    summary: '按下一键呼叫，对讲无人应答',
    symptom: 10,
    duration: 10,
    history: 5,
    icon: Siren
  },
  {
    kind: 'vital',
    label: '体征异常',
    summary: '血压测量异常，自述头晕',
    symptom: 6,
    duration: 4,
    history: 1,
    icon: HeartPulse
  },
  {
    kind: 'ebike',
    label: '电动车进楼',
    summary: '电动车被推进电梯，存在消防隐患',
    symptom: 8,
    duration: 2,
    history: 0,
    icon: Bike
  }
]

/** 同样的症状，独居高龄失能老人的脆弱系数更高，这正是评分要表达的东西。 */
function vulnerabilityOf(resident: GuardianResidentView): number {
  let value = resident.livingAlone ? 0.4 : 0
  if (resident.age >= 80) value += 0.3
  if (resident.disabilityLevel > 0) value += 0.3
  return Math.round(Math.min(1, value) * 10) / 10
}

function timeLabel(iso: string): string {
  return iso.length >= 16 ? iso.slice(11, 16) : iso
}

function errorText(err: unknown): string {
  return stripIpcError(err instanceof Error ? err.message : String(err))
}

function ticketLevel(ticket: GuardianTicketView, snapshot: GuardianSnapshot): GuardianRiskLevel {
  return snapshot.events.find((event) => event.id === ticket.eventId)?.risk.level ?? 'blue'
}

export default function GuardianBoard(): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<GuardianSnapshot | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [policies, setPolicies] = useState<GuardianPolicyHitView[]>([])
  const [notices, setNotices] = useState<GuardianNoticeView[]>([])
  const [detection, setDetection] = useState<GuardianDetectionStatusView[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(async (): Promise<void> => {
    try {
      const [next, noticeList, detections] = await Promise.all([
        window.hq.guardianState(),
        window.hq.guardianNotices(),
        window.hq.guardianDetectionStatus()
      ])
      setSnapshot(next)
      setNotices(noticeList)
      setDetection(detections)
      setSelectedId((current) => current || next.residents[0]?.id || '')
      setError('')
    } catch (err) {
      setError(errorText(err))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const generatedAt = snapshot?.generatedAt ?? ''

  useEffect(() => {
    if (!selectedId) {
      setPolicies([])
      return
    }
    let alive = true
    window.hq
      .guardianPolicies(selectedId)
      .then((items) => {
        if (alive) setPolicies(items)
      })
      .catch(() => {
        if (alive) setPolicies([])
      })
    return () => {
      alive = false
    }
  }, [selectedId, generatedAt])

  const selected = useMemo(
    () => snapshot?.residents.find((resident) => resident.id === selectedId) ?? null,
    [snapshot, selectedId]
  )

  const report = async (scenario: (typeof SCENARIOS)[number]): Promise<void> => {
    if (!selected) return
    setBusy(scenario.kind)
    try {
      const input: GuardianReportInput = {
        residentId: selected.id,
        kind: scenario.kind,
        summary: scenario.summary,
        source: 'grid_staff',
        factors: {
          symptom: scenario.symptom,
          duration: scenario.duration,
          vulnerability: vulnerabilityOf(selected),
          history: scenario.history
        }
      }
      setSnapshot(await window.hq.guardianReport(input))
      setNotices(await window.hq.guardianNotices())
      setError('')
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy('')
    }
  }

  const advance = async (ticketId: string, to: GuardianTicketStatus): Promise<void> => {
    setBusy(`${ticketId}:${to}`)
    try {
      setSnapshot(await window.hq.guardianAdvance(ticketId, to))
      setNotices(await window.hq.guardianNotices())
      setError('')
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy('')
    }
  }

  const poll = async (): Promise<void> => {
    setBusy('poll')
    try {
      const result = await window.hq.guardianPollDetection()
      setSnapshot(result.snapshot)
      setNotices(result.notices)
      setDetection(result.detection)
      setError('')
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy('')
    }
  }

  const dismiss = async (id?: string): Promise<void> => {
    try {
      setNotices(await window.hq.guardianDismissNotice(id))
      setError('')
    } catch (err) {
      setError(errorText(err))
    }
  }

  if (!snapshot) {
    return (
      <div className="guardian-board">
        <div className="guardian-empty">{error || '正在读取守护数据…'}</div>
      </div>
    )
  }

  const { residents, events, tickets, daily, overdue } = snapshot
  const selectedEvents = events.filter((event) => event.residentId === selectedId)

  return (
    <div className="guardian-board">
      <header className="guardian-head">
        <div className="guardian-head-title">
          <ShieldCheck size={18} />
          <div>
            <strong>社区守护</strong>
            <span>
              {snapshot.date} · {residents.length} 位重点老人 · 当日事件 {daily.events} 条
            </span>
          </div>
        </div>
        <div className="guardian-kpis">
          <Kpi label="今日事件" value={daily.events} />
          <Kpi label="橙/红预警" value={daily.byLevel.orange + daily.byLevel.red} tone="warn" />
          <Kpi label="未闭环工单" value={daily.openTickets} />
          <Kpi label="超时待办" value={daily.overdue} tone="bad" />
        </div>
        <button className="guardian-refresh" type="button" onClick={() => void load()}>
          <RefreshCw size={14} />
          刷新
        </button>
      </header>

      {error && <div className="guardian-error">{error}</div>}

      <div className="guardian-columns">
        <section className="guardian-col guardian-residents">
          <div className="guardian-col-head">
            <h3>重点老人</h3>
            <span>{residents.length} 人</span>
          </div>
          {residents.map((resident) => (
            <button
              key={resident.id}
              type="button"
              className={cn('guardian-resident', selectedId === resident.id && 'active')}
              onClick={() => setSelectedId(resident.id)}
            >
              <span
                className={cn(
                  'guardian-dot',
                  resident.lastEvent ? `level-${resident.lastEvent.level}` : 'level-none'
                )}
              />
              <span className="guardian-resident-main">
                <strong>
                  {resident.name}
                  <em>{resident.age} 岁</em>
                </strong>
                <span>
                  {resident.livingAlone ? '独居' : '非独居'}
                  {resident.disabilityLevel > 0 ? ` · 失能 ${resident.disabilityLevel} 级` : ''}
                </span>
                <i>
                  {resident.lastEvent
                    ? `${LEVEL_LABEL[resident.lastEvent.level]} ${resident.lastEvent.score} 分 · ${resident.lastEvent.summary}`
                    : '暂无事件'}
                </i>
              </span>
              {resident.openTickets > 0 && <b className="guardian-badge">{resident.openTickets}</b>}
            </button>
          ))}
        </section>

        <section className="guardian-col guardian-stream">
          <div className="guardian-col-head">
            <h3>事件流 · {selected?.name ?? '未选择'}</h3>
            <span>档案 {selected?.id ?? '-'}</span>
          </div>

          <div className="guardian-profile">
            <UserRound size={15} />
            <div>
              <strong>
                {selected?.name} · {selected?.age} 岁 ·{' '}
                {selected?.livingAlone ? '独居' : '非独居'}
              </strong>
              <span>
                {selected?.address} · {selected?.phone}
              </span>
              <span>
                慢病：{selected?.chronicDiseases.join('、') || '无'} · 脆弱系数{' '}
                {selected ? vulnerabilityOf(selected).toFixed(1) : '-'}
              </span>
            </div>
          </div>

          <div className="guardian-scenarios">
            {SCENARIOS.map((scenario) => {
              const Icon = scenario.icon
              return (
                <button
                  key={scenario.kind}
                  type="button"
                  className="guardian-scenario"
                  disabled={Boolean(busy) || !selected}
                  onClick={() => void report(scenario)}
                >
                  <Icon size={14} />
                  {scenario.label}
                </button>
              )
            })}
          </div>

          <div className="guardian-events">
            {selectedEvents.length === 0 && (
              <div className="guardian-empty-sm">今天还没有事件，点上面的场景按钮演示一次。</div>
            )}
            {selectedEvents.map((event) => (
              <article key={event.id} className={cn('guardian-event', `level-${event.risk.level}`)}>
                <header>
                  <span className="guardian-kind">{KIND_LABEL[event.kind]}</span>
                  <time>{timeLabel(event.at)}</time>
                  <span className="guardian-score">
                    {event.risk.score} 分 · {LEVEL_LABEL[event.risk.level]}
                  </span>
                </header>
                <p>{event.summary}</p>
                <footer>
                  <span>来源：{SOURCE_LABEL[event.source] ?? event.source}</span>
                  <span>{event.ticketId ? `已建单 ${event.ticketId}` : '未达建单阈值'}</span>
                  <span>
                    症状 {event.risk.contributions.symptom} / 时长{' '}
                    {event.risk.contributions.duration} / 脆弱{' '}
                    {event.risk.contributions.vulnerability}
                  </span>
                </footer>
              </article>
            ))}
          </div>

          <div className="guardian-detection">
            <div className="guardian-col-head">
              <h3>检测源</h3>
              <button
                type="button"
                className="guardian-poll"
                disabled={Boolean(busy)}
                onClick={() => void poll()}
              >
                <Activity size={13} />
                {busy === 'poll' ? '巡检中…' : '模拟巡检'}
              </button>
            </div>
            {detection.length === 0 && <div className="guardian-empty-sm">正在读取检测源…</div>}
            {detection.map((source) => (
              <div key={source.id} className="guardian-source">
                <span className={cn('guardian-source-led', source.available ? 'on' : 'off')} />
                <strong>{source.label}</strong>
                <span className={cn('guardian-source-state', source.available ? 'on' : 'off')}>
                  {source.available ? '可用' : '未接入'}
                </span>
                <em>{source.reason}</em>
              </div>
            ))}
          </div>
        </section>

        <section className="guardian-col guardian-side">
          <div className="guardian-notices">
            <div className="guardian-col-head">
              <h3>智能体通知</h3>
              <span>{notices.length} 条</span>
            </div>
            {notices.length === 0 && (
              <div className="guardian-empty-sm">暂无主动通知，橙/红事件与超时工单会自动推送。</div>
            )}
            {notices.map((notice) => (
              <article key={notice.id} className={cn('guardian-notice', `tone-${notice.tone}`)}>
                <header>
                  <strong>{notice.title}</strong>
                  <time>{timeLabel(notice.at)}</time>
                  <button
                    type="button"
                    className="guardian-notice-close"
                    aria-label="关闭这条通知"
                    onClick={() => void dismiss(notice.id)}
                  >
                    ×
                  </button>
                </header>
                <p>{notice.message}</p>
              </article>
            ))}
            {notices.length > 0 && (
              <button type="button" className="guardian-notice-clear" onClick={() => void dismiss()}>
                全部清空
              </button>
            )}
          </div>

          <div className="guardian-col-head">
            <h3>工单看板</h3>
            <span>{tickets.length} 张</span>
          </div>
          <div className="guardian-tickets">
            {tickets.length === 0 && <div className="guardian-empty-sm">暂无工单。</div>}
            {tickets.map((ticket) => {
              const late = overdue.find((item) => item.ticketId === ticket.id)
              return (
                <article
                  key={ticket.id}
                  className={cn('guardian-ticket', `level-${ticketLevel(ticket, snapshot)}`)}
                >
                  <header>
                    <strong>{ticket.id}</strong>
                    <span className={cn('guardian-status', `status-${ticket.status}`)}>
                      {STATUS_LABEL[ticket.status]}
                    </span>
                  </header>
                  <p>
                    {ticket.residentName} · {ticket.summary}
                  </p>
                  <p className="guardian-assignee">责任人：{ticket.assignee}</p>
                  {late && (
                    <p className="guardian-late">
                      超时 {late.overdueMinutes} 分钟 · 建议{late.action === 'escalate' ? '改派上级' : late.action === 'followup' ? '回访' : '催办'}
                    </p>
                  )}
                  <div className="guardian-actions">
                    {ticket.next.map((status) => (
                      <button
                        key={status}
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => void advance(ticket.id, status)}
                      >
                        {STATUS_LABEL[status]}
                      </button>
                    ))}
                  </div>
                </article>
              )
            })}
          </div>

          <div className="guardian-policies">
            <div className="guardian-col-head">
              <h3>政策匹配 · {selected?.name ?? '-'}</h3>
              <span>{policies.length} 条</span>
            </div>
            {policies.length === 0 && <div className="guardian-empty-sm">暂无命中政策。</div>}
            {policies.map((policy) => (
              <article key={policy.policyId} className="guardian-policy">
                <strong>{policy.name}</strong>
                <p>{policy.benefit}</p>
                <span>材料：{policy.materials.join('、')}</span>
                <span>渠道：{policy.channel}</span>
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}

function Kpi({
  label,
  value,
  tone
}: {
  label: string
  value: number
  tone?: 'warn' | 'bad'
}): React.JSX.Element {
  return (
    <div className={cn('guardian-kpi', tone && `tone-${tone}`)}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}