import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Candidate, Job } from '../../core/types'

interface ResumeDb extends DBSchema {
  jobs: { key: string; value: Job }
  candidates: { key: string; value: Candidate; indexes: { jobId: string } }
  files: { key: string; value: Blob }
}

export type ResumeDatabase = IDBPDatabase<ResumeDb>

export function openResumeDb(name: string): Promise<ResumeDatabase> {
  return openDB<ResumeDb>(name, 1, {
    upgrade(db) {
      db.createObjectStore('jobs', { keyPath: 'id' })
      db.createObjectStore('candidates', { keyPath: 'id' }).createIndex('jobId', 'jobId')
      db.createObjectStore('files')
    },
  })
}
