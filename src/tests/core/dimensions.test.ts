import { DIMENSIONS, PRESETS, applyPreset, defaultDimensionSettings } from '../../core/dimensions'

describe('DIMENSIONS', () => {
  test('has 8 dimensions in the order of design doc section 6', () => {
    expect(DIMENSIONS.map((d) => d.key)).toEqual([
      'education',
      'domain_fit',
      'experience',
      'skills',
      'achievements',
      'stability',
      'growth',
      'credentials',
    ])
  })

  test('uses the Chinese names from design doc section 6', () => {
    expect(DIMENSIONS.map((d) => d.name)).toEqual([
      '学历背景',
      '专业/行业相关度',
      '工作经验深度',
      '核心技能匹配',
      '量化业绩成果',
      '职业稳定性',
      '成长轨迹',
      '语言与证书',
    ])
  })

  test('every dimension has a description and 0/5/10 anchors of at most 30 characters', () => {
    for (const d of DIMENSIONS) {
      expect(d.description.length).toBeGreaterThan(0)
      for (const level of [0, 5, 10] as const) {
        const anchor = d.anchors[level]
        expect(anchor, `${d.key} anchor ${level}`).toBeTruthy()
        expect([...anchor].length, `${d.key} anchor ${level} length`).toBeLessThanOrEqual(30)
      }
    }
  })
})

describe('defaultDimensionSettings', () => {
  test('enables the first 5 dimensions only, all at level 3', () => {
    const settings = defaultDimensionSettings()
    expect(settings).toHaveLength(8)
    expect(settings.map((s) => s.enabled)).toEqual([true, true, true, true, true, false, false, false])
    expect(settings.every((s) => s.level === 3)).toBe(true)
    expect(settings.map((s) => s.key)).toEqual(DIMENSIONS.map((d) => d.key))
  })

  test('returns a fresh array each call so callers can mutate safely', () => {
    const a = defaultDimensionSettings()
    a[0].level = 5
    expect(defaultDimensionSettings()[0].level).toBe(3)
  })
})

describe('presets', () => {
  test('PRESETS holds the values decided in the plan', () => {
    expect(PRESETS.balanced).toEqual({ education: 3, domain_fit: 3, experience: 3, skills: 3, achievements: 3 })
    expect(PRESETS.experience).toEqual({
      experience: 5,
      achievements: 5,
      skills: 4,
      domain_fit: 4,
      stability: 3,
      education: 2,
    })
    expect(PRESETS.potential).toEqual({
      education: 5,
      skills: 4,
      credentials: 4,
      growth: 3,
      domain_fit: 3,
      achievements: 2,
    })
  })

  test('applyPreset(experience) sets levels and disables dimensions the preset omits', () => {
    const byKey = Object.fromEntries(applyPreset('experience').map((s) => [s.key, s]))
    expect(byKey.experience).toMatchObject({ enabled: true, level: 5 })
    expect(byKey.achievements).toMatchObject({ enabled: true, level: 5 })
    expect(byKey.education).toMatchObject({ enabled: true, level: 2 })
    expect(byKey.growth.enabled).toBe(false)
    expect(byKey.credentials.enabled).toBe(false)
  })

  test('applyPreset returns all 8 dimensions in DIMENSIONS order', () => {
    expect(applyPreset('potential').map((s) => s.key)).toEqual(DIMENSIONS.map((d) => d.key))
  })

  test('applyPreset(balanced) matches the default selection', () => {
    expect(applyPreset('balanced')).toEqual(defaultDimensionSettings())
  })
})
