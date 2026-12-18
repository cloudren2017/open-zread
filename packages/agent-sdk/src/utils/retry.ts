/**
 * Retry Logic with Exponential Backoff
 *
 * Handles API retries for rate limits, overloaded servers,
 * and transient failures.
 */

/** Error object with status code */
interface ErrorWithStatus {
  status?: number
  code?: string
  error?: { type?: string; code?: string }
  message?: string
}

function extractErrorDetail(errorObj: unknown): { type?: string; code?: string } | undefined {
  if (typeof errorObj !== 'object' || errorObj === null) return undefined
  const obj = errorObj as Record<string, unknown>
  const type = typeof obj.type === 'string' ? obj.type : undefined
  const code = typeof obj.code === 'string' ? obj.code : undefined
  if (!type && !code) return undefined
  return { type, code }
}

/**
 * Extract error properties safely
 */
function getErrorInfo(err: unknown): ErrorWithStatus {
  if (err instanceof Error) {
    const detailed = err as Error & { status?: number; code?: string; error?: unknown }
    return {
      status: detailed.status,
      code: detailed.code,
      error: extractErrorDetail(detailed.error),
      message: err.message,
    }
  }
  if (typeof err === 'object' && err !== null) {
    const obj = err as Record<string, unknown>
    return {
      status: typeof obj.status === 'number' ? obj.status : undefined,
      code: typeof obj.code === 'string' ? obj.code : undefined,
      error: extractErrorDetail(obj.error),
      message: typeof obj.message === 'string' ? obj.message : undefined,
    }
  }
  return {}
}

/**
 * Retry configuration.
 */
export interface RetryConfig {
  maxRetries: number
  baseDelayMs: number
  maxDelayMs: number
  retryableStatusCodes: number[]
  /** 重试前回调（用于通知 UI） */
  onRetry?: (info: { attempt: number; maxRetries: number; delayMs: number; error: string }) => void
}

/**
 * Default retry configuration.
 */
export const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  baseDelayMs: 2000,
  maxDelayMs: 30000,
  retryableStatusCodes: [429, 500, 502, 503, 529],
}

/**
 * Check if an error is retryable.
 */
export function isRetryableError(err: unknown, config: RetryConfig = DEFAULT_RETRY_CONFIG): boolean {
  const info = getErrorInfo(err)
  if (info.status && config.retryableStatusCodes.includes(info.status)) {
    return true
  }

  // Network errors
  if (info.code === 'ECONNRESET' || info.code === 'ETIMEDOUT' || info.code === 'ECONNREFUSED') {
    return true
  }

  // API overloaded
  if (info.error?.type === 'overloaded_error') {
    return true
  }

  return false
}

/**
 * Calculate delay for retry.
 * Fixed delay: always use baseDelayMs.
 */
export function getRetryDelay(attempt: number, config: RetryConfig = DEFAULT_RETRY_CONFIG): number {
  return config.baseDelayMs
}

/**
 * Execute a function with retries.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  config: RetryConfig = DEFAULT_RETRY_CONFIG,
  abortSignal?: AbortSignal,
): Promise<T> {
  let lastError: unknown

  for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
    if (abortSignal?.aborted) {
      throw new Error('Aborted')
    }

    try {
      return await fn()
    } catch (err: unknown) {
      lastError = err


      if (!isRetryableError(err, config)) {
        throw err
      }

      if (attempt === config.maxRetries) {
        throw err
      }

      // Wait before retry
      const delay = getRetryDelay(attempt, config)


      // 调用回调通知重试状态
      config.onRetry?.({
        attempt: attempt + 1,
        maxRetries: config.maxRetries,
        delayMs: delay,
        error: formatApiError(err),
      })

      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }

  throw lastError
}

/**
 * Check if an error is a "prompt too long" / context-overflow error.
 *
 * Must not match output-budget validation errors such as
 * "max_tokens must be <= 8192".
 */
export function isPromptTooLongError(err: unknown): boolean {
  const info = getErrorInfo(err)
  if (info.status === 413) return true
  if (info.status !== 400) return false
  const message = (info.message || '').toLowerCase()
  return (
    message.includes('prompt is too long') ||
    message.includes('prompt too long') ||
    message.includes('context length') ||
    message.includes('context_length') ||
    message.includes('maximum context') ||
    message.includes('reduce the length') ||
    message.includes('too many tokens') ||
    message.includes('input is too long') ||
    message.includes('input length') ||
    message.includes('token limit')
  )
}

/**
 * Check if error is an auth error.
 */
export function isAuthError(err: unknown): boolean {
  const info = getErrorInfo(err)
  return info.status === 401 || info.status === 403
}

/**
 * Check if error is a rate limit error.
 */
export function isRateLimitError(err: unknown): boolean {
  const info = getErrorInfo(err)
  return info.status === 429
}

/**
 * Check if an error indicates the requested model is unavailable.
 */
export function isModelUnavailableError(err: unknown): boolean {
  const info = getErrorInfo(err)
  if (info.status === 404) return true
  if (info.code === 'model_not_found') return true
  if (info.error?.code === 'model_not_found' || info.error?.type === 'model_not_found') {
    return true
  }

  const message = info.message || ''
  return /model_not_found|model.*(?:not found|does not exist|not available|unavailable|not supported|no such model)/i.test(message)
}

/**
 * Format an API error for display.
 */
export function formatApiError(err: unknown): string {
  const info = getErrorInfo(err)
  if (isAuthError(err)) {
    return 'Authentication failed. Check your CODEANY_API_KEY.'
  }
  if (isRateLimitError(err)) {
    return 'Rate limit exceeded. Please retry after a short wait.'
  }
  if (info.status === 529) {
    return 'API overloaded. Please retry later.'
  }
  if (isPromptTooLongError(err)) {
    return 'Prompt too long. Auto-compacting conversation...'
  }
  return `API error: ${info.message || String(err)}`
}
