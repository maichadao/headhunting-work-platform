// Protected attributes are removed from a resume before it reaches the model, so a score can
// never depend on them. Labels are matched as "label + colon + value"; prose such as
// "负责不同年龄段用户调研" has no colon after the word and is left alone.
const PROTECTED_LABELS = [
  '性别',
  '年龄',
  '出生年月',
  '出生日期',
  '出生地',
  '出生',
  '生日',
  '籍贯',
  '户籍',
  '民族',
  '政治面貌',
  '婚姻状况',
  '婚姻',
  '婚育',
  '婚否',
  '身高',
  '体重',
  '照片',
]

// PDF text extraction often puts whitespace or a line break between the characters of a label
// ("年\n龄："), so any whitespace is allowed between them.
const LABEL = [...PROTECTED_LABELS]
  .sort((a, b) => b.length - a.length)
  .map((label) => [...label].join('[\\s\\u3000]*'))
  .join('|')

// A value runs to the end of the line, or to the next whitespace-separated "label：" on the
// same line, so "籍贯：宁波  民族：汉族  电话：131" only loses its protected fields.
// No lookbehind on purpose: PDF extraction can glue a field to the previous value
// ("电话：131性别：男"), and the mandatory colon already keeps prose safe.
const PROTECTED_FIELD = new RegExp(
  `(?:${LABEL})\\s*[：:][ \\t\\u3000]*[^\\n]*?(?=[ \\t\\u3000]+[^\\s：:]{1,8}[ \\t]*[：:]|\\n|$)`,
  'g',
)

export function redactProtected(text: string): string {
  return text.replace(PROTECTED_FIELD, '')
}
