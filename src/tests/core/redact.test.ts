import { redactProtected } from '../../core/redact'

describe('redactProtected', () => {
  test.each([
    ['性别：男\n电话：131', '电话：131'],
    ['年龄：22岁\n邮箱：a@b.com', '邮箱：a@b.com'],
    ['出生年月：1988 年 3 月', ''],
    ['籍贯：宁波  民族：汉族  电话：131', '电话：131'], // 同一行多个字段，只删受保护的
    ['政治面貌：共青团员', ''],
    ['婚姻状况：已婚', ''],
    ['年\n龄： 22\n手 机： 191', '手 机： 191'], // 标签跨行（真实 PDF 抽取常见）
    ['姓\n名： 吴文志', '姓\n名： 吴文志'], // 姓名不剔除（展示与排行需要）
  ])('redacts %j', (input, expected) => {
    expect(redactProtected(input).trim()).toBe(expected)
  })

  test('keeps work content mentioning 年龄 in prose', () => {
    expect(redactProtected('负责不同年龄段用户调研')).toBe('负责不同年龄段用户调研')
  })

  test('removes a protected field that shares a line with other fields, keeping the others', () => {
    expect(redactProtected('性别：男  电话：131  邮箱：a@b.com').trim()).toBe('电话：131  邮箱：a@b.com')
  })

  test('removes several protected fields on one line', () => {
    expect(redactProtected('身高：175cm  体重：65kg  邮箱：a@b.com').trim()).toBe('邮箱：a@b.com')
  })

  test('handles half-width colons and spaces before the colon', () => {
    expect(redactProtected('性别:男\n年龄 : 30\n电话:131').trim()).toBe('电话:131')
  })

  test('removes every label in the protected list', () => {
    const labels = ['性别', '年龄', '出生年月', '出生日期', '出生', '生日', '籍贯', '民族', '政治面貌', '婚姻状况', '婚姻', '婚育', '婚否', '身高', '体重', '照片']
    for (const label of labels) {
      expect(redactProtected(`${label}：某值\n电话：131`).trim(), label).toBe('电话：131')
    }
  })

  test('removes a protected field glued to the previous value with no separator', () => {
    expect(redactProtected('电话：13185970007性别：男').trim()).toBe('电话：13185970007')
    expect(redactProtected('邮箱：a@b.com年龄：22 电话：131').trim()).toBe('邮箱：a@b.com 电话：131')
    expect(redactProtected('现居北京籍贯：宁波').trim()).toBe('现居北京')
  })

  test('keeps text that has no protected field exactly as it was', () => {
    const text = '教育背景\n2012.09-2016.06  上海财经大学  会计学\n工作经历\n- 负责月度经营分析'
    expect(redactProtected(text)).toBe(text)
  })

  test('is idempotent', () => {
    const once = redactProtected('性别：男  籍贯：宁波\n年\n龄：22\n电话：131')
    expect(redactProtected(once)).toBe(once)
  })
})
