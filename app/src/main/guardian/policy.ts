/** Explainable policy matching. A miss must stay a miss; never let the model fill the gap. */
import type { GuardianProfile, PolicyEvaluation, PolicyRule } from './types'

function record(ok: boolean, label: string, passed: string[], failed: string[]): void {
  if (ok) passed.push(label)
  else failed.push(label)
}

export function evaluatePolicy(profile: GuardianProfile, policy: PolicyRule): PolicyEvaluation {
  const passed: string[] = []
  const failed: string[] = []
  const conditions = policy.conditions

  if (conditions.ageMin !== undefined) {
    record(profile.age >= conditions.ageMin, `年龄 ≥ ${conditions.ageMin}`, passed, failed)
  }
  if (conditions.ageMax !== undefined) {
    record(profile.age <= conditions.ageMax, `年龄 ≤ ${conditions.ageMax}`, passed, failed)
  }
  if (conditions.livingAlone !== undefined) {
    record(profile.livingAlone === conditions.livingAlone, '独居状态符合', passed, failed)
  }
  if (conditions.disabilityLevelMin !== undefined) {
    record(
      profile.disabilityLevel >= conditions.disabilityLevelMin,
      `失能等级 ≥ ${conditions.disabilityLevelMin}`,
      passed,
      failed
    )
  }
  if (conditions.hukou !== undefined) {
    record(profile.hukou === conditions.hukou, '户籍符合', passed, failed)
  }
  if (conditions.incomeLevel !== undefined) {
    record(
      profile.incomeLevel === conditions.incomeLevel,
      `收入水平为 ${conditions.incomeLevel}`,
      passed,
      failed
    )
  }
  if (conditions.chronicDisease !== undefined) {
    const diseases = profile.chronicDiseases ?? []
    record(
      diseases.includes(conditions.chronicDisease),
      `患有 ${conditions.chronicDisease}`,
      passed,
      failed
    )
  }

  return { policy, matched: failed.length === 0, passed, failed }
}

/** Matched policies only, most specific (most passed conditions) first. */
export function matchPolicies(profile: GuardianProfile, policies: PolicyRule[]): PolicyEvaluation[] {
  return policies
    .map((policy) => evaluatePolicy(profile, policy))
    .filter((item) => item.matched)
    .sort((a, b) => b.passed.length - a.passed.length)
}