import type { DimensionKey, DimensionSetting, Level } from './types'

export interface DimensionDef {
  key: DimensionKey
  name: string
  description: string
  anchors: { 0: string; 5: string; 10: string }
}

export const DIMENSIONS: readonly DimensionDef[] = [
  {
    key: 'education',
    name: '学历背景',
    description: '学历层次、院校、专业与 JD 要求的契合',
    anchors: {
      0: '学历明显低于 JD 底线，专业无关',
      5: '学历达标，专业部分相关',
      10: '学历高于要求，院校与专业都对口',
    },
  },
  {
    key: 'domain_fit',
    name: '专业/行业相关度',
    description: '过往行业、专业方向与岗位的相关程度',
    anchors: {
      0: '行业与岗位完全无关',
      5: '行业相邻，或只有部分经历相关',
      10: '过往全部在目标行业和岗位方向',
    },
  },
  {
    key: 'experience',
    name: '工作经验深度',
    description: '相关经验年限、职责复杂度、独立负责程度',
    anchors: {
      0: '没有相关工作经验',
      5: '经验年限接近要求，职责以执行为主',
      10: '年限超过要求，独立负责复杂事项',
    },
  },
  {
    key: 'skills',
    name: '核心技能匹配',
    description: 'JD 列出的硬技能、工具、方法在简历中的证据',
    anchors: {
      0: 'JD 要求的技能一项都没有出现',
      5: '覆盖约一半，或只写了接触过',
      10: 'JD 要求的技能全部有明确使用证据',
    },
  },
  {
    key: 'achievements',
    name: '量化业绩成果',
    description: '有数字支撑的成果、项目产出',
    anchors: {
      0: '只有职责描述，没有任何成果',
      5: '有成果描述，但数字少或口径不清',
      10: '多项成果有具体数字，且和岗位相关',
    },
  },
  {
    key: 'stability',
    name: '职业稳定性',
    description: '任职时长、跳槽频率、空窗期',
    anchors: {
      0: '多段任职不足一年，或长期空窗',
      5: '任职时长一般，偶有短期经历',
      10: '每段任职 3 年以上，履历连续',
    },
  },
  {
    key: 'growth',
    name: '成长轨迹',
    description: '职级、职责是否逐步提升',
    anchors: {
      0: '职级倒退，或长期原地不动',
      5: '职责有所扩大，但职级变化不明显',
      10: '职级或职责逐段明确提升',
    },
  },
  {
    key: 'credentials',
    name: '语言与证书',
    description: '外语水平、与岗位相关的资格证书',
    anchors: {
      0: '没有任何证书，外语不达 JD 要求',
      5: '有基础证书或外语勉强达标',
      10: '持有 JD 点名的证书，外语明显高于要求',
    },
  },
]

export type PresetKey = 'balanced' | 'experience' | 'potential'

export const PRESETS: Record<PresetKey, Partial<Record<DimensionKey, Level>>> = {
  balanced: { education: 3, domain_fit: 3, experience: 3, skills: 3, achievements: 3 },
  experience: { experience: 5, achievements: 5, skills: 4, domain_fit: 4, stability: 3, education: 2 },
  potential: { education: 5, skills: 4, credentials: 4, growth: 3, domain_fit: 3, achievements: 2 },
}

/** First five dimensions enabled, every level 3. A fresh array on each call. */
export function defaultDimensionSettings(): DimensionSetting[] {
  return DIMENSIONS.map((d, i) => ({ key: d.key, enabled: i < 5, level: 3 }))
}

/** Dimensions named by the preset are enabled at its level; all others are disabled. */
export function applyPreset(preset: PresetKey): DimensionSetting[] {
  const levels = PRESETS[preset]
  return DIMENSIONS.map((d) => {
    const level = levels[d.key]
    return { key: d.key, enabled: level !== undefined, level: level ?? 3 }
  })
}
