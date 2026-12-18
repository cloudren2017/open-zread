import { describe, test, expect } from 'bun:test'
import {
  DEFAULT_RETRY_CONFIG,
  isAuthError,
  isModelUnavailableError,
  isPromptTooLongError,
  isRetryableError,
} from '../retry.js'

function errorWithStatus(message: string, status: number): Error {
  return Object.assign(new Error(message), { status })
}

describe('retry classification', () => {
  test('401/403 are auth errors and not retryable', () => {
    for (const status of [401, 403]) {
      const err = errorWithStatus('auth failed', status)
      expect(isAuthError(err)).toBe(true)
      expect(isRetryableError(err)).toBe(false)
      expect(isRetryableError(err, DEFAULT_RETRY_CONFIG)).toBe(false)
    }
  })

  test('429 and 5xx remain retryable', () => {
    for (const status of [429, 500, 502, 503, 529]) {
      expect(isRetryableError(errorWithStatus('transient', status))).toBe(true)
    }
  })

  test('default retryable status codes exclude 401/403', () => {
    expect(DEFAULT_RETRY_CONFIG.retryableStatusCodes).not.toContain(401)
    expect(DEFAULT_RETRY_CONFIG.retryableStatusCodes).not.toContain(403)
  })

  test('detects model unavailable errors', () => {
    expect(isModelUnavailableError(errorWithStatus('Not Found', 404))).toBe(true)
    expect(isModelUnavailableError(new Error('{"error":{"code":"model_not_found"}}'))).toBe(true)
    expect(isModelUnavailableError(new Error('The model deepseek-v4 does not exist'))).toBe(true)
    expect(isModelUnavailableError(errorWithStatus('bad request', 400))).toBe(false)
  })

  test('prompt-too-long stays distinct from model unavailable', () => {
    const err = errorWithStatus('prompt is too long', 400)
    expect(isPromptTooLongError(err)).toBe(true)
    expect(isModelUnavailableError(err)).toBe(false)
  })

  test('prompt-too-long detects context overflow but not output max_tokens validation errors', () => {
    expect(isPromptTooLongError(errorWithStatus(
      "This model's maximum context length is 128000 tokens",
      400,
    ))).toBe(true)
    expect(isPromptTooLongError(errorWithStatus('context_length_exceeded', 400))).toBe(true)
    expect(isPromptTooLongError(errorWithStatus('request too large', 413))).toBe(true)

    expect(isPromptTooLongError(errorWithStatus('max_tokens must be <= 8192', 400))).toBe(false)
    expect(isPromptTooLongError(errorWithStatus(
      'max_tokens: 50000 > 32000, which is the maximum allowed number of output tokens',
      400,
    ))).toBe(false)
  })
})
