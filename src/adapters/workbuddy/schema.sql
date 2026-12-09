-- Tables for the resume screening app on WorkBuddy cloud services.
-- WorkBuddy runs this file; the app never does. Column names are the ones
-- adapters/workbuddy/mapping.ts reads and writes, so change them in both places or neither.

create table if not exists jobs (
  id          text primary key,
  title       text   not null,
  jd          text   not null default '',
  jd_version  int    not null default 1,
  dimensions  jsonb  not null,            -- [{ key, enabled, level }]
  created_at  bigint not null,            -- ms since epoch
  updated_at  bigint not null
);

create table if not exists candidates (
  id                  text primary key,
  job_id              text   not null,
  name                text   not null,
  file_name           text   not null,
  resume_path         text   not null,    -- path in file storage: shared/<uploader id>/resumes/<job>/<candidate>-<name>
  resume_text         text   not null default '',
  status              text   not null,    -- parsing | scoring | done | failed ("stale" is derived in the app, never stored)
  scored_jd_version   int    not null,
  scoring_by          text,               -- scoring lease: who claimed it ...
  scoring_started_at  bigint,             -- ... and when (ms). A lease older than 5 minutes may be taken over.
  scores              jsonb  not null default '{}'::jsonb,
  summary             text   not null default '',
  error               text,
  created_at          bigint not null
);

create index if not exists candidates_job_id_idx on candidates (job_id);

create table if not exists members (
  email text primary key
);

-- ---------------------------------------------------------------------------
-- Permissions to configure (not SQL: the syntax depends on the platform).
--
-- 1. jobs and candidates: a logged-in user may read and write them only when their email is
--    a row of members. Everyone else, and anonymous callers, get nothing.
-- 2. members: the app may only READ it, and only to look for the caller's own email.
--    Nobody may write it from the app. Add or remove members as the administrator.
-- 3. File storage: files are written to shared/<uploader id>/resumes/... . Every member must
--    be able to read (create signed URLs for) and delete any file under shared/, because
--    colleagues open and delete each other's resumes. Anonymous callers must read nothing.
-- 4. Two UPDATE statements on candidates must be allowed for members. Both are conditional, so a
--    statement that matches no row changes nothing, and neither can insert a row:
--      a) take the lease:  update candidates set scoring_by = ..., scoring_started_at = ... where id = ... and
--         (scoring_started_at is null or scoring_started_at < ...)
--      b) save while holding it: update candidates set <all columns but id> where id = ... and
--         scoring_by = ... and scoring_started_at = ...   (returns the id; zero rows = lease lost or row deleted)
-- 5. Turn OFF anonymous access to the LLM, otherwise anyone can spend the owner's credits.
-- ---------------------------------------------------------------------------
