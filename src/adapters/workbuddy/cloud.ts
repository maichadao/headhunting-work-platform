// The part of the WorkBuddy Cloud SDK this app uses, written down as plain structural types.
// Nothing here imports the SDK: client.ts is the only file that does. Keeping the surface this
// small lets the adapter be tested with hand-written stubs.

export interface DbError {
  message: string
  code?: string
}

export interface DbResult {
  data: unknown
  error: DbError | null
}

/** A PostgREST query. Awaiting it runs it. */
export interface Query extends PromiseLike<DbResult> {
  select(columns?: string): Query
  eq(column: string, value: unknown): Query
  or(filter: string): Query
  order(column: string, options?: { ascending?: boolean }): Query
  limit(count: number): Query
}

export interface Table {
  select(columns?: string): Query
  upsert(row: Record<string, unknown>): Query
  update(values: Record<string, unknown>): Query
  delete(): Query
}

export interface StorageError {
  message: string
  status?: number
}

export interface StorageResult<T> {
  data: T | null
  error: StorageError | null
}

export interface CloudUserLike {
  id: string
  email?: string
  name?: string
  raw?: Record<string, unknown>
}

export interface CloudSessionLike {
  user: CloudUserLike
}

export interface AuthResult<T> {
  data: T | null
  error: { message: string } | null
}

export type AuthEvent = 'INITIAL_SESSION' | 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED' | 'USER_UPDATED' | 'PASSWORD_RECOVERY'

export interface ModelInfo {
  id: string
  disabled?: boolean
  enabled?: boolean
}

export interface ChatChunk {
  choices?: Array<{ delta?: { content?: string | null } }>
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
    credit?: number
  }
}

export interface ChatRequest {
  model: string
  messages: Array<{ role: 'system' | 'user'; content: string }>
  stream: true
  response_format: { type: 'json_object' }
  temperature: number
  max_tokens?: number
  signal?: AbortSignal
  stream_options?: { include_usage?: boolean }
}

export interface DatabaseCloud {
  database: { from(table: string): Table }
}

export interface StorageCloud {
  storage: {
    upload(path: string, body: Blob, options?: { contentType?: string; upsert?: boolean }): Promise<StorageResult<unknown>>
    createSignedUrl(path: string, expiresIn?: number): Promise<StorageResult<{ signedUrl: string }>>
    remove(paths: string[]): Promise<StorageResult<unknown>>
    sharedPath(ownerId: string, relativePath: string): string
  }
}

export interface LlmCloud {
  llm: {
    models: { list(signal?: AbortSignal): Promise<ModelInfo[]> }
    chat: { completions: { create(input: ChatRequest): AsyncIterable<ChatChunk> } }
  }
}

export interface AuthCloud {
  auth: {
    signInWithOAuth(options: { provider: 'workbuddy' }): Promise<AuthResult<{ url: string }>>
    handleWorkBuddyCallback(search?: string): Promise<AuthResult<unknown>>
    getSession(): Promise<AuthResult<CloudSessionLike | null>>
    getUser?(): Promise<AuthResult<CloudUserLike>>
    signOut(): Promise<AuthResult<unknown>>
    onAuthStateChange(callback: (event: AuthEvent, session: CloudSessionLike | null) => void): () => void
  }
}

export type Cloud = DatabaseCloud & StorageCloud & LlmCloud & AuthCloud
