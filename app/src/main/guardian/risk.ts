/** Deterministic risk scoring. The model may classify, but never decides the level. */
import type { RiskContributions, RiskFactors, RiskLevel, RiskResult } from './types'

const SYMPTOM_WEIGHT = 0.4
const DURATION_WEIGHT = 0.25
const VULNERABILITY_WEIGHT = 0.25
const HISTORY_WEIGHT = 0.1
const RESPONDED_DISCOUNT = 0.2

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function levelOf(score: number): RiskLevel {
  if (score < 40) return 'blue'
  if (score < 60) return 'yellow'
  if (score < 80) return 'orange'
  return 'red'
}

/**
 * risk = 10 × (0.40·S + 0.25·D + 0.25·(V×10) + 0.10·H − 0.20·R)
 * S/D/H/R are 0-10 after normalization, V is 0-1, history caps at 5.
 */
export function computeRisk(factors: RiskFactors): RiskResult {
  const symptom = clamp(factors.symptom, 0, 10)
  const duration = clamp(factors.duration, 0, 10)
  const vulnerability = clamp(factors.vulnerability, 0, 1)
  const history = clamp(factors.history, 0, 5)
  const responded = clamp(factors.responded, 0, 1)

  const contributions: RiskContributions = {
    symptom: round1(10 * SYMPTOM_WEIGHT * symptom),
    duration: round1(10 * DURATION_WEIGHT * duration),
    vulnerability: round1(10 * VULNERABILITY_WEIGHT * vulnerability * 10),
    history: round1(10 * HISTORY_WEIGHT * (history / 5) * 10),
    responded: round1(-10 * RESPONDED_DISCOUNT * responded * 10)
  }

  const raw =
    contributions.symptom +
    contributions.duration +
    contributions.vulnerability +
    contributions.history +
    contributions.responded
  const score = round1(clamp(raw, 0, 100))
  return { score, level: levelOf(score), contributions }
}