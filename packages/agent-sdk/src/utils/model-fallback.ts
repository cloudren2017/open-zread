/**
 * Model Fallback Helpers
 *
 * Pure helpers for trying fallback models within the same provider.
 */

import type { NormalizedMessageParam } from '../providers/types.js'
import {
  isAuthError,
  isModelUnavailableError,
  isPromptTooLongError,
  isRetryableError,
} from './retry.js'

/**
 * Build the ordered, de-duplicated model chain (primary first).
 */
export function buildModelChain(primary: string, fallbacks?: string[]): string[] {
  const chain: string[] = []
  const seen = new Set<string>()

  for (const candidate of [primary, ...(fallbacks ?? [])]) {
    if (typeof candidate !== 'string') continue
    const model = candidate.trim()
    if (!model || seen.has(model)) continue
    seen.add(model)
    chain.push(model)
  }

  return chain
}

/**
 * Whether a failed API call should move on to the next fallback model.
 *
 * Auth errors and prompt-too-long errors are not model-availability issues:
 * the former fail fast, the latter is handled by conversation compaction.
 */
export function shouldFallbackOnError(err: unknown): boolean {
  if (isAuthError(err) || isPromptTooLongError(err)) return false
  return isModelUnavailableError(err) || isRetryableError(err)
}

/**
 * Strip model-specific reasoning/thinking blocks before switching models so
 * that content produced by one model does not break another model's API.
 */
export function stripModelSpecificBlocks(
  messages: NormalizedMessageParam[],
): NormalizedMessageParam[] {
  return messages.map((msg) => {
    if (typeof msg.content === 'string' || !Array.isArray(msg.content)) return msg

    const filtered = msg.content.filter(
      (block) => block.type !== 'reasoning' && block.type !== 'thinking',
    )
    if (filtered.length === msg.content.length) return msg

    return {
      ...msg,
      content: filtered.length > 0 ? filtered : '[content removed]',
    }
  })
}
