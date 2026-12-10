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

-- The shared resume library: one row per file, whatever job it was uploaded for. A person is
-- uploaded once and every job scores them separately, so the same file is never stored twice.
-- `file_key` is the normalised file name and the library's duplicate check, hence unique.
create table if not exists resumes (
  id           text   primary key,
  name         text   not null default '',
  file_name    text   not null,
  file_key     text   not null,
  resume_path  text   not null default '', -- shared/<uploader id>/resumes/<resume>-<name>
  resume_text  text   not null default '',
  created_at   bigint not null,
  created_by   text   not null default ''
);

create unique index if not exists resumes_file_key_key on resumes (file_key);

-- One row per (job, resume): the scores of that person for that job. `resume_id` points at the
-- library row and is null only for rows written before the library existed.
create table if not exists candidates (
  id                  text primary key,
  job_id              text   not null,
  resume_id           text,
  name                text   not null,
  file_name           text   not null,
  resume_path         text   not null,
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

-- WorkBuddy OAuth exposes no email, so the provider user id (JWT sub, written "wb:<uuid>") is
-- the key. `email` stays for the day a provider does send one; nothing depends on it.
create table if not exists members (
  user_id      text    primary key,
  display_name text    not null default '',
  email        text,
  is_admin     boolean not null default false
);

-- Strangers ask to be added; an admin decides. One row per person, so one decision to make.
create table if not exists join_requests (
  user_id      text        primary key,
  display_name text        not null default '',
  status       text        not null default 'pending'
               check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  decided_at   timestamptz,
  decided_by   text               -- the admin's members.user_id
);

-- ---------------------------------------------------------------------------
-- Permissions to configure (not SQL: the syntax depends on the platform).
--
-- 1. jobs, candidates and resumes: a logged-in user may read and write them only when their
--    user id is a row of members. Everyone else, and anonymous callers, get nothing.
--    resumes is the shared library, so every member reads and writes the whole of it: a file one
--    colleague uploaded is meant to be scored by the next one.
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
--
-- 6. members: SELECT only the caller's own row (user_id = auth.uid()); INSERT and UPDATE only
--    for an admin, so approving a request writes the new member from the app.
-- 7. join_requests: an admin helper, because a policy on join_requests that reads members would
--    re-enter members' policies and recurse. security definer reads members as its owner:
--      create or replace function wb_is_admin() returns boolean
--      language sql stable security definer set search_path = public, pg_temp as $$
--        select coalesce((select is_admin from members where user_id = auth.uid()), false)
--      $$;
--    Then: SELECT when user_id = auth.uid() or wb_is_admin(); INSERT with check
--    (user_id = auth.uid() and status = 'pending'), so nobody can apply on someone else's
--    behalf or skip the queue; UPDATE only for wb_is_admin().
-- 8. Revoke every grant on join_requests from anon: the table lists everyone who asked.
-- ---------------------------------------------------------------------------
