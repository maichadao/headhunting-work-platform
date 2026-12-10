import { useState } from 'react'
import type { AppUser, Backend } from './adapters/types'
import { AuthGate } from './components/AuthGate'
import { DimensionPanel } from './components/DimensionPanel'
import { JobEditor } from './components/JobEditor'
import { JobList } from './components/JobList'
import { Leaderboard } from './components/Leaderboard'
import { MembersPanel } from './components/MembersPanel'
import { ResumeDrawer } from './components/ResumeDrawer'
import { UploadZone } from './components/UploadZone'
import { BackendProvider, errorMessage } from './hooks/useBackend'
import { useCandidates } from './hooks/useCandidates'
import { useJobs } from './hooks/useJobs'
import { useIsAdmin, useJoinRequests } from './hooks/useMembership'

function Workspace({ user }: { user: AppUser }) {
  const jobsApi = useJobs()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [drawerId, setDrawerId] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const isAdmin = useIsAdmin(user)
  const [showMembers, setShowMembers] = useState(false)
  // One poll for the queue: it feeds both the count on the entry button and the panel itself,
  // and it only runs for an admin. A stranger asking never leaves the badge empty until 刷新.
  const joinFeed = useJoinRequests(user, isAdmin)
  const waiting = joinFeed.requests.length

  const job = jobsApi.jobs.find((j) => j.id === selectedId) ?? jobsApi.jobs[0] ?? null
  const cands = useCandidates(job, user)
  const drawerCandidate = cands.ranked.find((r) => r.candidate.id === drawerId)?.candidate ?? null
  const staleCount = cands.ranked.filter((r) => r.status === 'stale').length

  function attempt(what: string, work: Promise<unknown>): void {
    work.then(
      () => setProblem(null),
      (e: unknown) => setProblem(`${what}失败：${errorMessage(e)}`),
    )
  }

  function select(id: string): void {
    setSelectedId(id)
    setDrawerId(null)
    setProblem(null)
  }

  const shownProblem = problem ?? jobsApi.error ?? cands.error

  return (
    <div className="app">
      <JobList
        jobs={jobsApi.jobs}
        selectedId={job?.id ?? null}
        selectedCount={cands.ranked.length}
        onSelect={select}
        onCreate={async (title) => select((await jobsApi.createJob(title)).id)}
      />
      <main className="main">
        <div className="title-row">
          <h1 className="title">简历智能筛选</h1>
          {isAdmin && (
            <button type="button" className="btn sm" aria-expanded={showMembers} onClick={() => setShowMembers((on) => !on)}>
              成员管理
              {waiting > 0 && (
                <span className="badge" aria-label={`${waiting} 条待审申请`}>
                  {waiting}
                </span>
              )}
            </button>
          )}
        </div>
        {isAdmin && showMembers && <MembersPanel user={user} feed={joinFeed} />}
        {shownProblem && (
          <p role="alert" className="banner bad">
            {shownProblem}
          </p>
        )}
        {jobsApi.loading ? (
          <p role="status">正在加载岗位…</p>
        ) : !job ? (
          <div className="panel">还没有岗位。点左侧“新建岗位”，填入岗位 JD，再上传简历。</div>
        ) : (
          <>
            <JobEditor
              key={job.id}
              job={job}
              staleCount={staleCount}
              onSaveJd={(jd) => jobsApi.saveJd(job, jd)}
              onRescore={cands.rescoreAll}
            />
            <DimensionPanel settings={job.dimensions} onChange={(dims) => attempt('保存维度设置', jobsApi.saveDimensions(job, dims))} />
            <UploadZone
              onFiles={cands.upload}
              progress={cands.progress}
              disabledReason={job.jd.trim() === '' ? '请先填写并保存岗位 JD，再上传简历' : undefined}
            />
            {cands.unscoredCount > 0 && (
              <p className="hint library-note">
                人才库有 {cands.libraryCount} 人，其中 {cands.unscoredCount} 人还没在本岗位评分。
                <button type="button" className="btn sm" onClick={() => attempt('为本岗位评分', cands.addFromLibrary())}>
                  开始评分
                </button>
              </p>
            )}
            <div className="board-head">
              <h3>排行榜（按综合分降序）</h3>
              <small>共 {cands.ranked.length} 位 · 调整权重即时重排，不会重新调用大模型</small>
            </div>
            {cands.loading ? (
              <p role="status">正在加载候选人…</p>
            ) : (
              <Leaderboard
                ranked={cands.ranked}
                job={job}
                highlightIds={cands.highlightIds}
                onRetry={cands.retry}
                onRemove={(id, name) => {
                  if (window.confirm(`把“${name}”从本岗位移除？简历仍在人才库，其他岗位不受影响。`)) attempt('删除候选人', cands.remove(id))
                }}
                onOpenResume={setDrawerId}
              />
            )}
          </>
        )}
      </main>
      {drawerCandidate && <ResumeDrawer key={drawerCandidate.id} candidate={drawerCandidate} onClose={() => setDrawerId(null)} />}
    </div>
  )
}

/** `backend` is for tests; the app itself loads the one named by VITE_BACKEND. */
export default function App({ backend }: { backend?: Backend }) {
  return (
    <BackendProvider backend={backend}>
      <AuthGate>{(user) => <Workspace user={user} />}</AuthGate>
    </BackendProvider>
  )
}
