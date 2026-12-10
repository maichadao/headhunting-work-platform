import type { Resume } from '../../core/types'
import type { Storage } from '../types'
import { openResumeDb, type ResumeDatabase } from './db'

const UNSAFE_FILE_NAME_CHARS = /[^\w.一-龥-]/g

export function createLocalStorage(dbName: string): Storage {
  let opened: Promise<ResumeDatabase> | undefined
  const db = () => (opened ??= openResumeDb(dbName))

  return {
    async listJobs() {
      const jobs = await (await db()).getAll('jobs')
      return jobs.sort((a, b) => b.updatedAt - a.updatedAt)
    },

    async getJob(id) {
      return (await (await db()).get('jobs', id)) ?? null
    },

    async saveJob(job) {
      await (await db()).put('jobs', job)
    },

    async deleteJob(id) {
      // The library resumes stay: other jobs may still score them.
      const tx = (await db()).transaction(['jobs', 'candidates'], 'readwrite')
      const candidates = await tx.objectStore('candidates').index('jobId').getAll(id)
      for (const c of candidates) await tx.objectStore('candidates').delete(c.id)
      await tx.objectStore('jobs').delete(id)
      await tx.done
    },

    async listResumes() {
      const all = await (await db()).getAll('resumes')
      return all.sort((a, b) => a.createdAt - b.createdAt)
    },

    async getResumeByKey(fileKey) {
      return (await (await db()).getFromIndex('resumes', 'fileKey', fileKey)) ?? null
    },

    async saveResume(resume: Resume) {
      await (await db()).put('resumes', resume)
    },

    async deleteResume(id) {
      const tx = (await db()).transaction(['resumes', 'candidates', 'files'], 'readwrite')
      const resume = await tx.objectStore('resumes').get(id)
      if (resume) {
        const rows = await tx.objectStore('candidates').getAll()
        for (const c of rows) if (c.resumeId === id) await tx.objectStore('candidates').delete(c.id)
        if (resume.resumePath !== '') await tx.objectStore('files').delete(resume.resumePath)
        await tx.objectStore('resumes').delete(id)
      }
      await tx.done
    },

    async listCandidates(jobId) {
      return (await db()).getAllFromIndex('candidates', 'jobId', jobId)
    },

    async getCandidate(id) {
      return (await (await db()).get('candidates', id)) ?? null
    },

    async saveCandidate(c) {
      await (await db()).put('candidates', c)
    },

    async deleteCandidate(id) {
      // A row with a resume keeps the library entry and its file: another job may still score it.
      // A failed row has no library entry, so the file it managed to store goes with it.
      const tx = (await db()).transaction(['candidates', 'files'], 'readwrite')
      const c = await tx.objectStore('candidates').get(id)
      if (c) {
        if (c.resumeId === undefined && c.resumePath !== '') await tx.objectStore('files').delete(c.resumePath)
        await tx.objectStore('candidates').delete(id)
      }
      await tx.done
    },

    // Read and write happen in one readwrite transaction, which IndexedDB serialises per store,
    // so of two simultaneous claims exactly one sees the lease as free.
    async claimCandidate(id, by, at, staleBefore) {
      const tx = (await db()).transaction('candidates', 'readwrite')
      const c = await tx.store.get(id)
      const leaseHeld = c !== undefined && c.scoringStartedAt !== undefined && c.scoringStartedAt >= staleBefore
      if (c === undefined || leaseHeld) {
        await tx.done
        return false
      }
      await tx.store.put({ ...c, scoringBy: by, scoringStartedAt: at })
      await tx.done
      return true
    },

    async saveIfLeased(c, by, at) {
      const tx = (await db()).transaction('candidates', 'readwrite')
      const stored = await tx.store.get(c.id)
      if (stored === undefined || stored.scoringBy !== by || stored.scoringStartedAt !== at) {
        await tx.done
        return false
      }
      await tx.store.put(c)
      await tx.done
      return true
    },

    async uploadResume(path, file) {
      await (await db()).put('files', file, path)
    },

    async resumeUrl(path) {
      const file = await (await db()).get('files', path)
      if (!file) throw new Error(`找不到简历文件：${path}`)
      return URL.createObjectURL(file)
    },

    resumePath(userId, resumeId, fileName) {
      return `${userId}/resumes/${resumeId}-${fileName.replace(UNSAFE_FILE_NAME_CHARS, '_')}`
    },
  }
}
