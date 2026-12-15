/** 演示种子数据。人员为虚构；政策条目仅示意字段结构，申报前须替换为本地街道正式文件。 */
import type { GuardianRecord, PolicyRule } from './types'

export interface DemoSeed {
  residents: GuardianRecord[]
  policies: PolicyRule[]
}

export function demoSeed(): DemoSeed {
  return {
    residents: [
      {
        id: 'R-1001',
        name: '陈某某',
        address: '幸福里小区 3 栋',
        phone: '已脱敏',
        profile: {
          age: 72,
          livingAlone: true,
          disabilityLevel: 2,
          hukou: 'local',
          incomeLevel: 'low',
          chronicDiseases: ['高血压']
        }
      },
      {
        id: 'R-1002',
        name: '李某某',
        address: '幸福里小区 5 栋',
        phone: '已脱敏',
        profile: {
          age: 68,
          livingAlone: false,
          disabilityLevel: 0,
          hukou: 'local',
          incomeLevel: 'normal',
          chronicDiseases: ['糖尿病']
        }
      },
      {
        id: 'R-1003',
        name: '王某某',
        address: '幸福里小区 1 栋',
        phone: '已脱敏',
        profile: {
          age: 85,
          livingAlone: true,
          disabilityLevel: 3,
          hukou: 'local',
          incomeLevel: 'low',
          chronicDiseases: ['高血压', '冠心病']
        }
      }
    ],
    policies: [
      {
        id: 'POL-AGE-70',
        name: '高龄老人津贴',
        conditions: { ageMin: 70, hukou: 'local' },
        benefit: '按月发放（标准以本地文件为准）',
        materials: ['身份证', '户口簿', '本人银行卡'],
        channel: '社区工作站',
        source: '示例条目，以本地街道正式文件为准'
      },
      {
        id: 'POL-MEAL',
        name: '独居老人助餐补贴',
        conditions: { ageMin: 60, livingAlone: true },
        benefit: '社区食堂就餐优惠（标准以本地文件为准）',
        materials: ['身份证', '独居证明'],
        channel: '社区食堂 / 社区工作站',
        source: '示例条目，以本地街道正式文件为准'
      },
      {
        id: 'POL-ADAPT',
        name: '居家适老化改造',
        conditions: { ageMin: 60, disabilityLevelMin: 1 },
        benefit: '按户给予改造补助（标准以本地文件为准）',
        materials: ['身份证', '失能等级评估结论'],
        channel: '社区工作站',
        source: '示例条目，以本地街道正式文件为准'
      }
    ]
  }
}