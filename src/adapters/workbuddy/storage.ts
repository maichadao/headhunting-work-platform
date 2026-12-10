import type { Candidate, Job, Resume } from '../../core/types'
import type { Storage } from '../types'
import type { DatabaseCloud, DbResult, StorageCloud } from './cloud'
import {
  candidateToRow,
  jobToRow,
  LEASE_COLUMNS,
  leaseFreeFilter,
  leaseToRow,
  resumeToRow,
  rowToCandidate,
  rowToJob,
  rowToResume,
  type CandidateRow,
  type JobRow,
  type ResumeRow,
} from './mapping'

const SIGNED_URL_SECONDS = 600
// Same rule as the local backend, so a file keeps the same name wherever it is stored.
const UNSAFE_FILE_NAME_CHARS = /[^\w.一-龥-]/g

const CONTENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}

function contentTypeOf(file: Blob, path: string): string | undefined {
  if (file.type) return file.type
  return CONTENT_TYPES[path.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '']
}

/** The rows of a database result, or an Error carrying the database's own message. */
function rowsOf<Row>(result: DbResult, action: string): Row[] {
  if (result.error) throw new Error(`${action}失败：${result.error.message}`)
  return Array.isArray(result.data) ? (result.data as Row[]) : []
}

function storageFailure(action: string, error: { message: string }): Error {
  return new Error(`${action}失败：${error.message}`)
}

export function createWorkBuddyStorage(cloud: DatabaseCloud & StorageCloud): Storage {
  const jobs = () => cloud.database.from('jobs')
  const candidates = () => cloud.database.from('candidates')
  const resumes = () => cloud.database.from('resumes')
  const files = cloud.storage

  async function removeFiles(paths: string[]): Promise<void> {
    if (paths.length === 0) return // the SDK rejects an empty list
    const { error } = await files.remove(paths)
    if (error) throw storageFailure('删除简历文件', error)
  }

  return {
    async listJobs() {
      const rows = rowsOf<JobRow>(await jobs().select('*').order('updated_at', { ascending: false }), '读取岗位列表')
      return rows.map(rowToJob)
    },

    async getJob(id) {
      const rows = rowsOf<JobRow>(await jobs().select('*').eq('id', id).limit(1), '读取岗位')
      return rows[0] ? rowToJob(rows[0]) : null
    },

    async saveJob(job: Job) {
      rowsOf(await jobs().upsert(jobToRow(job) as unknown as Record<string, unknown>), '保存岗位')
    },

    async deleteJob(id) {
      // The resumes stay in the library; only this job's scoring rows go.
      rowsOf(await candidates().delete().eq('job_id', id), '删除岗位的候选人')
      rowsOf(await jobs().delete().eq('id', id), '删除岗位')
    },

    async listResumes() {
      const rows = rowsOf<ResumeRow>(await resumes().select('*').order('created_at'), '读取人才库')
      return rows.map(rowToResume)
    },

    async getResumeByKey(fileKey) {
      const rows = rowsOf<ResumeRow>(await resumes().select('*').eq('file_key', fileKey).limit(1), '读取人才库')
      return rows[0] ? rowToResume(rows[0]) : null
    },

    async saveResume(resume: Resume) {
      rowsOf(await resumes().upsert(resumeToRow(resume) as unknown as Record<string, unknown>), '保存简历')
    },

    async deleteResume(id) {
      const rows = rowsOf<Pick<ResumeRow, 'resume_path'>>(await resumes().select('resume_path').eq('id', id).limit(1), '读取简历')
      await removeFiles(rows.map((r) => r.resume_path).filter((p) => p !== ''))
      rowsOf(await candidates().delete().eq('resume_id', id), '删除简历的评分记录')
      rowsOf(await resumes().delete().eq('id', id), '删除简历')
    },

    async listCandidates(jobId) {
      const rows = rowsOf<CandidateRow>(await candidates().select('*').eq('job_id', jobId).order('created_at'), '读取候选人列表')
      return rows.map(rowToCandidate)
    },

    async getCandidate(id) {
      const rows = rowsOf<CandidateRow>(await candidates().select('*').eq('id', id).limit(1), '读取候选人')
      return rows[0] ? rowToCandidate(rows[0]) : null
    },

    async saveCandidate(c: Candidate) {
      rowsOf(await candidates().upsert(candidateToRow(c) as unknown as Record<string, unknown>), '保存候选人')
    },

    async deleteCandidate(id) {
      // A row with a resume keeps the library entry and its file: another job may still score it.
      // A failed row has no library entry, so the file it managed to store goes with it.
      const rows = rowsOf<Pick<CandidateRow, 'resume_id' | 'resume_path'>>(
        await candidates().select('resume_id, resume_path').eq('id', id).limit(1),
        '读取候选人',
      )
      await removeFiles(rows.filter((r) => r.resume_id === null && r.resume_path !== '').map((r) => r.resume_path))
      rowsOf(await candidates().delete().eq('id', id), '删除候选人')
    },

    async claimCandidate(id, by, at, staleBefore) {
      if (!Number.isFinite(staleBefore)) throw new Error('claimCandidate: staleBefore 必须是数字')
      // One statement does the check and the write, so two members cannot both win. The filter
      // is: no lease at all, or a lease that started before `staleBefore`.
      const rows = rowsOf<{ id: string }>(
        await candidates()
          .update(leaseToRow(by, at))
          .eq('id', id)
          .or(leaseFreeFilter(staleBefore))
          .select('id'),
        '领取候选人',
      )
      return rows.length > 0
    },

    async saveIfLeased(c, by, at) {
      // One conditional UPDATE: it matches nothing when the lease changed or the row is gone, so it
      // can never insert (unlike upsert). The id stays out of the body, it only appears in the filter.
      const { id: _id, ...values } = candidateToRow(c)
      const rows = rowsOf<{ id: string }>(
        await candidates()
          .update(values as unknown as Record<string, unknown>)
          .eq('id', c.id)
          .eq(LEASE_COLUMNS.by, by)
          .eq(LEASE_COLUMNS.at, at)
          .select('id'),
        '保存候选人',
      )
      return rows.length > 0
    },

    async uploadResume(path, file) {
      const { error } = await files.upload(path, file, { contentType: contentTypeOf(file, path), upsert: false })
      if (error) throw storageFailure('上传简历', error)
    },

    async resumeUrl(path) {
      const { data, error } = await files.createSignedUrl(path, SIGNED_URL_SECONDS)
      if (error) throw storageFailure('获取简历下载地址', error)
      if (!data?.signedUrl) throw new Error('获取简历下载地址失败：服务没有返回地址')
      return data.signedUrl
    },

    resumePath(userId, resumeId, fileName) {
      return files.sharedPath(userId, `resumes/${resumeId}-${fileName.replace(UNSAFE_FILE_NAME_CHARS, '_')}`)
    },
  }
}
