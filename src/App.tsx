import { useState } from 'react'
import type { AppUser, Backend } from './adapters/types'
import { AccountPanel } from './components/AccountPanel'
import { AuthGate, type Session } from './components/AuthGate'
import { Empty } from './components/Empty'
import { JobList } from './components/JobList'
import { JobSettings } from './components/JobSettings'
import { Leaderboard } from './components/Leaderboard'
import { ResumeDrawer } from './components/ResumeDrawer'
import { TopBar } from './components/TopBar'
import { UploadZone } from './components/UploadZone'
import { BackendProvider, errorMessage } from './hooks/useBackend'
import { useCandidates } from './hooks/useCandidates'
import { useJobs } from './hooks/useJobs'
import { useIsAdmin, useJoinRequests } from './hooks/useMembership'

function Workspace({ user, session }: { user: AppUser; session: Session }) {
  const jobsApi = useJobs()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [drawerId, setDrawerId] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [accountOpen, setAccountOpen] = useState(false)
  const isAdmin = useIsAdmin(user)
  // One poll for the queue: it feeds both the red dot on the avatar and the panel itself, and it
  // only runs for an admin. A stranger asking never sits unseen until someone presses 刷新.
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
  const uploadOff = !job ? '先新建一个岗位' : job.jd.trim() === '' ? '请先填写并保存岗位 JD，再上传简历' : undefined

  return (
    <div className="shell">
      <TopBar session={session} waiting={isAdmin ? waiting : 0} open={accountOpen} onToggle={() => setAccountOpen((on) => !on)} />

      <div className="app">
        <aside className="side">
          <JobList
            jobs={jobsApi.jobs}
            selectedId={job?.id ?? null}
            selectedCount={cands.ranked.length}
            onSelect={select}
            onCreate={async (title) => select((await jobsApi.createJob(title)).id)}
          />
          <div className="side-up">
            <UploadZone onFiles={cands.upload} progress={cands.progress} disabledReason={uploadOff} />
          </div>
        </aside>

        <main className="main">
          {shownProblem && (
            <p role="alert" className="banner bad">
              {shownProblem}
            </p>
          )}
          {jobsApi.loading ? (
            <p role="status" className="hint">正在加载岗位…</p>
          ) : !job ? (
            <Empty title="还没有岗位" note="在左侧新建一个岗位，填入 JD，再把简历拖进人才库。" />
          ) : (
            <>
              <JobSettings
                job={job}
                onSaveJd={(jd) => jobsApi.saveJd(job, jd)}
                onDimensions={(dims) => attempt('保存维度设置', jobsApi.saveDimensions(job, dims))}
              />

              {staleCount > 0 && (
                <div className="banner">
                  <span>
                    JD 已修改，{staleCount} 位候选人待重评
                  </span>
                  <button type="button" className="btn sm amber" onClick={cands.rescoreAll}>
                    重新评分
                  </button>
                </div>
              )}

              {cands.unscoredCount > 0 && (
                <div className="lib-note">
                  <span>
                    人才库有 {cands.libraryCount} 人，其中 <b>{cands.unscoredCount}</b> 人还没在本岗位评分
                  </span>
                  <button type="button" className="btn sm amber" onClick={() => attempt('为本岗位评分', cands.addFromLibrary())}>
                    开始评分
                  </button>
                </div>
              )}

              <div className="board-head">
                <h2 className="board-title">排行榜</h2>
                <p className="board-meta">
                  共 {cands.ranked.length} 位 · 按综合分降序 · 调整权重即时重排，不重新调用大模型
                </p>
              </div>

              {cands.loading ? (
                <p role="status" className="hint">正在加载候选人…</p>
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
      </div>

      {accountOpen && (
        <AccountPanel user={user} session={session} isAdmin={isAdmin} feed={joinFeed} onClose={() => setAccountOpen(false)} />
      )}
      {drawerCandidate && <ResumeDrawer key={drawerCandidate.id} candidate={drawerCandidate} onClose={() => setDrawerId(null)} />}
    </div>
  )
}

/** `backend` is for tests; the app itself loads the one named by VITE_BACKEND. */
export default function App({ backend }: { backend?: Backend }) {
  return (
    <BackendProvider backend={backend}>
      <AuthGate>{(user, session) => <Workspace user={user} session={session} />}</AuthGate>
    </BackendProvider>
  )
}
