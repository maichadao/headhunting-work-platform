/** Thrown by an LLMClient when the service asks the caller to slow down. */
export class RateLimitError extends Error {
  constructor(public retryAfterMs: number = 2000) {
    super('rate limited')
    this.name = 'RateLimitError'
  }
}
