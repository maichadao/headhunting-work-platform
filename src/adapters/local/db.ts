import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Candidate, Job, Resume } from '../../core/types'

interface ResumeDb extends DBSchema {
  jobs: { key: string; value: Job }
  candidates: { key: string; value: Candidate; indexes: { jobId: string } }
  /** The shared library. Version 2: a resume is uploaded once and every job may score it. */
  resumes: { key: string; value: Resume; indexes: { fileKey: string } }
  files: { key: string; value: Blob }
}

export type ResumeDatabase = IDBPDatabase<ResumeDb>

export function openResumeDb(name: string): Promise<ResumeDatabase> {
  return openDB<ResumeDb>(name, 2, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore('jobs', { keyPath: 'id' })
        db.createObjectStore('candidates', { keyPath: 'id' }).createIndex('jobId', 'jobId')
        db.createObjectStore('files')
      }
      if (oldVersion < 2) {
        db.createObjectStore('resumes', { keyPath: 'id' }).createIndex('fileKey', 'fileKey')
      }
    },
  })
}
