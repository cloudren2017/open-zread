import { describe, test, expect } from 'bun:test'
import {
  DEFAULT_CONTEXT_WINDOW,
  DEFAULT_MAX_OUTPUT_TOKENS,
  MAX_CONTEXT_WINDOW,
  MAX_OUTPUT_TOKENS,
  clampContextWindowSize,
  clampMaxOutputTokens,
  estimateTokens,
  getAutoCompactThreshold,
  getContextWindowSize,
} from '../tokens.js'
import { createAutoCompactState, shouldAutoCompact } from '../compact.js'
import type { NormalizedMessageParam } from '../../providers/types.js'

describe('context window defaults and limits', () => {
  test('defaults to 256K for unrecognized models and matches model names case-insensitively', () => {
    expect(DEFAULT_CONTEXT_WINDOW).toBe(256_000)
    expect(MAX_CONTEXT_WINDOW).toBe(1_000_000)
    expect(getContextWindowSize('my-custom-model')).toBe(256_000)
    expect(getContextWindowSize('Claude-Sonnet-4')).toBe(200_000)
    expect(getContextWindowSize('GPT-4o')).toBe(128_000)
  })

  test('explicit contextWindow overrides model inference and clamps to 1M', () => {
    expect(getContextWindowSize('deepseek-v4.1-flash-1214', 300_000)).toBe(300_000)
    expect(getContextWindowSize('deepseek-v4.1-flash-1214', 2_000_000)).toBe(1_000_000)
    expect(clampContextWindowSize(0)).toBe(256_000)
    expect(getAutoCompactThreshold('custom-model')).toBe(243_000)
    expect(getAutoCompactThreshold('custom-model', 1_000_000)).toBe(987_000)
  })
})

describe('max output token limits', () => {
  test('defaults to 32K and caps at 32K', () => {
    expect(DEFAULT_MAX_OUTPUT_TOKENS).toBe(32_768)
    expect(MAX_OUTPUT_TOKENS).toBe(32_768)
    expect(clampMaxOutputTokens()).toBe(32_768)
    expect(clampMaxOutputTokens(0)).toBe(32_768)
    expect(clampMaxOutputTokens(4096)).toBe(4096)
    expect(clampMaxOutputTokens(100_000)).toBe(32_768)
  })
})

describe('token estimation and auto-compact overhead', () => {
  test('estimates CJK conservatively and ASCII at ~4 chars per token', () => {
    expect(estimateTokens('你好世界')).toBe(4)
    expect(estimateTokens('hello world')).toBe(3)
    expect(estimateTokens('')).toBe(0)
  })

  test('includes extra context tokens in auto-compact check', () => {
    const messages: NormalizedMessageParam[] = [
      { role: 'user', content: 'a'.repeat(20_000) }, // ~5000 tokens
    ]
    const state = createAutoCompactState()

    // contextWindow 20000 - 13000 buffer = 7000 threshold
    expect(shouldAutoCompact(messages, 'custom-model', state, {
      contextWindow: 20_000,
      extraTokens: 0,
    })).toBe(false)
    expect(shouldAutoCompact(messages, 'custom-model', state, {
      contextWindow: 20_000,
      extraTokens: 2_500,
    })).toBe(true)
  })
})
