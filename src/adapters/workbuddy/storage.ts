import type { Candidate, Job } from '../../core/types'
import type { Storage } from '../types'
import type { DatabaseCloud, DbResult, StorageCloud } from './cloud'
import { candidateToRow, jobToRow, rowToCandidate, rowToJob, type CandidateRow, type JobRow } from './mapping'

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
      const rows = rowsOf<Pick<CandidateRow, 'resume_path'>>(
        await candidates().select('resume_path').eq('job_id', id),
        '读取岗位的候选人',
      )
      await removeFiles(rows.map((r) => r.resume_path).filter((p) => p !== ''))
      rowsOf(await candidates().delete().eq('job_id', id), '删除岗位的候选人')
      rowsOf(await jobs().delete().eq('id', id), '删除岗位')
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
      const rows = rowsOf<Pick<CandidateRow, 'resume_path'>>(await candidates().select('resume_path').eq('id', id).limit(1), '读取候选人')
      await removeFiles(rows.map((r) => r.resume_path).filter((p) => p !== ''))
      rowsOf(await candidates().delete().eq('id', id), '删除候选人')
    },

    async claimCandidate(id, by, at, staleBefore) {
      if (!Number.isFinite(staleBefore)) throw new Error('claimCandidate: staleBefore 必须是数字')
      // One statement does the check and the write, so two members cannot both win. The filter
      // is: no lease at all, or a lease that started before `staleBefore`.
      const rows = rowsOf<{ id: string }>(
        await candidates()
          .update({ scoring_by: by, scoring_started_at: at })
          .eq('id', id)
          .or(`scoring_started_at.is.null,scoring_started_at.lt.${staleBefore}`)
          .select('id'),
        '领取候选人',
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

    resumePath(userId, jobId, candidateId, fileName) {
      return files.sharedPath(userId, `resumes/${jobId}/${candidateId}-${fileName.replace(UNSAFE_FILE_NAME_CHARS, '_')}`)
    },
  }
}
