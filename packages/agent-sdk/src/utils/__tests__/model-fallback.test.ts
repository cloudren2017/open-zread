import { describe, test, expect } from 'bun:test'
import {
  buildModelChain,
  shouldFallbackOnError,
  stripModelSpecificBlocks,
} from '../model-fallback.js'
import type { NormalizedMessageParam } from '../../providers/types.js'

function errorWithStatus(message: string, status: number): Error {
  return Object.assign(new Error(message), { status })
}

describe('buildModelChain', () => {
  test('keeps primary first, trims, filters and de-duplicates', () => {
    expect(buildModelChain('primary', [' backup-a ', 'primary', '', 'backup-a', 'backup-b'])).toEqual([
      'primary',
      'backup-a',
      'backup-b',
    ])
  })

  test('returns only primary when no fallbacks are configured', () => {
    expect(buildModelChain('primary')).toEqual(['primary'])
  })
})

describe('shouldFallbackOnError', () => {
  test('falls back on model unavailable and retryable errors', () => {
    expect(shouldFallbackOnError(errorWithStatus('not found', 404))).toBe(true)
    expect(shouldFallbackOnError(errorWithStatus('rate limited', 429))).toBe(true)
    expect(shouldFallbackOnError(errorWithStatus('server error', 500))).toBe(true)
  })

  test('does not fall back on auth errors, prompt-too-long or generic 400', () => {
    expect(shouldFallbackOnError(errorWithStatus('unauthorized', 401))).toBe(false)
    expect(shouldFallbackOnError(errorWithStatus('forbidden', 403))).toBe(false)
    expect(shouldFallbackOnError(errorWithStatus('prompt is too long', 400))).toBe(false)
    expect(shouldFallbackOnError(errorWithStatus('invalid schema', 400))).toBe(false)
  })
})

describe('stripModelSpecificBlocks', () => {
  test('removes reasoning and thinking blocks while keeping other content', () => {
    const messages: NormalizedMessageParam[] = [
      { role: 'user', content: 'hello' },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', reasoning: 'deepseek thought' },
          { type: 'thinking', thinking: 'claude thought' },
          { type: 'text', text: 'answer' },
          { type: 'tool_use', id: 'call-1', name: 'read', input: { file_path: 'a.ts' } },
        ],
      },
      {
        role: 'assistant',
        content: [{ type: 'thinking', thinking: 'only thought' }],
      },
    ]

    const stripped = stripModelSpecificBlocks(messages)

    expect(stripped[0]).toEqual(messages[0])
    expect(stripped[1].content).toEqual([
      { type: 'text', text: 'answer' },
      { type: 'tool_use', id: 'call-1', name: 'read', input: { file_path: 'a.ts' } },
    ])
    expect(stripped[2].content).toBe('[content removed]')
  })
})
