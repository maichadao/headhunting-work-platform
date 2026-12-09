// Chinese filler words, longest first so "个人简历" is removed whole rather than leaving "个人".
const CHINESE_NOISE = /个人简历|求职简历|我的简历|的简历|简历/g
const ENGLISH_NOISE = /\b(?:curriculum vitae|resume|cv)\b/gi
const BRACKETED = /[（(【[][^）)】\]]*[）)】\]]/g
const YEAR_TOKEN = /(^|[\s\-_.])(?:19|20)\d{2}(?=$|[\s\-_.])/g
const EDGE_SEPARATORS = /^[\s\-_.·,，、]+|[\s\-_.·,，、]+$/g
const EXTENSION = /\.[A-Za-z0-9]{1,5}$/

/**
 * A first guess at the candidate's name from the file name: no extension, no "简历"/"resume"
 * filler, no bracketed notes, no year. The model's name replaces it once the resume is scored.
 */
export function nameFromFileName(fileName: string): string {
  const withoutExtension = fileName.trim().replace(EXTENSION, '').trim()
  const cleaned = withoutExtension
    .replace(BRACKETED, ' ')
    .replace(/_/g, ' ')
    .replace(CHINESE_NOISE, ' ')
    .replace(ENGLISH_NOISE, ' ')
    .replace(YEAR_TOKEN, '$1 ')
    .replace(/\s+/g, ' ')
    .replace(EDGE_SEPARATORS, '')
  return cleaned || withoutExtension
}
