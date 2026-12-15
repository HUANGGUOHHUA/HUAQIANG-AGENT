/**
 * 可插拔检测源。mock 源真实产出信号用于演示；video / yolo 只登记适配器，
 * 在缺少解码器或模型运行时时如实标记为不可用，绝不伪造画面或识别结果。
 */
import type { EventKind, EventSource, RiskFactors } from './types'

export type DetectionSourceKind = 'mock' | 'video' | 'yolo'

export interface DetectionSignal {
  residentId: string
  kind: EventKind
  summary: string
  source: EventSource
  factors: RiskFactors
  at?: string
}

export interface DetectionSourceStatus {
  id: DetectionSourceKind
  label: string
  available: boolean
  /** 不可用时的明确原因；可用时为空字符串。 */
  reason: string
}

export interface DetectionSource {
  id: DetectionSourceKind
  label: string
  status(): DetectionSourceStatus
  /** 每次轮询返回本次新检测到的信号；不可用源始终返回空数组。 */
  poll(now?: string): DetectionSignal[]
}

export interface DetectionSourceOptions {
  /** video 源：本地视频文件或 RTSP 地址。缺省即不可用。 */
  videoPath?: string
  /** yolo 源：本地模型权重路径。缺省即不可用。 */
  yoloModelPath?: string
}

/** 演示脚本按固定顺序轮转，保证每次「模拟巡检」都能复现。 */
const MOCK_SCRIPT: DetectionSignal[] = [
  {
    residentId: 'R-1001',
    kind: 'ebike',
    summary: '电动车被推进电梯，存在消防隐患',
    source: 'sensor',
    factors: { symptom: 9, duration: 3, vulnerability: 0.9, history: 0, responded: 0 }
  },
  {
    residentId: 'R-1003',
    kind: 'fall',
    summary: '卫生间跌倒，邻居听到呼救',
    source: 'neighbor',
    factors: { symptom: 8, duration: 6, vulnerability: 1, history: 0, responded: 0 }
  },
  {
    residentId: 'R-1002',
    kind: 'vital',
    summary: '血压测量异常，自述头晕',
    source: 'sensor',
    factors: { symptom: 6, duration: 4, vulnerability: 0, history: 0, responded: 0 }
  }
]

export function createMockSource(): DetectionSource {
  let cursor = 0
  return {
    id: 'mock',
    label: '模拟传感器',
    status: () => ({ id: 'mock', label: '模拟传感器', available: true, reason: '' }),
    poll(now) {
      const signal = MOCK_SCRIPT[cursor % MOCK_SCRIPT.length]
      cursor += 1
      return [{ ...signal, factors: { ...signal.factors }, at: now }]
    }
  }
}

export function createVideoSource(options: DetectionSourceOptions = {}): DetectionSource {
  const label = '视频流（摄像头 / RTSP）'
  const configured = Boolean(options.videoPath?.trim())
  return {
    id: 'video',
    label,
    status: () => ({
      id: 'video',
      label,
      available: false,
      reason: configured
        ? '已登记视频源，但本地解码与视觉检测器尚未接入，暂不产出信号'
        : '未配置视频源（videoPath），无法采集画面'
    }),
    poll: () => []
  }
}

export function createYoloSource(options: DetectionSourceOptions = {}): DetectionSource {
  const label = 'YOLO 视觉识别'
  const configured = Boolean(options.yoloModelPath?.trim())
  return {
    id: 'yolo',
    label,
    status: () => ({
      id: 'yolo',
      label,
      available: false,
      reason: configured
        ? '已登记模型权重，但本地推理运行时尚未接入，暂不产出信号'
        : '未配置 YOLO 模型权重（yoloModelPath），无法识别画面'
    }),
    poll: () => []
  }
}

export function createDetectionSource(
  kind: DetectionSourceKind,
  options: DetectionSourceOptions = {}
): DetectionSource {
  if (kind === 'video') return createVideoSource(options)
  if (kind === 'yolo') return createYoloSource(options)
  return createMockSource()
}

/** 供界面与答辩展示：当前哪些检测源可用、其余为何不可用。 */
export function listDetectionSources(options: DetectionSourceOptions = {}): DetectionSourceStatus[] {
  return (['mock', 'video', 'yolo'] as DetectionSourceKind[]).map((kind) =>
    createDetectionSource(kind, options).status()
  )
}