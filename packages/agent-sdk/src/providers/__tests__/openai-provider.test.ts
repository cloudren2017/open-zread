import { describe, test, expect, afterEach } from 'bun:test'
import { OpenAIProvider } from '../openai.js'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('OpenAIProvider enable_thinking', () => {
  test('passes enable_thinking through to the request body only when configured', async () => {
    const bodies: Array<Record<string, unknown>> = []
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch

    const provider = new OpenAIProvider({ apiKey: 'test-key', baseURL: 'http://localhost/v1' })
    const baseParams = {
      model: 'test-model',
      maxTokens: 100,
      system: '',
      messages: [{ role: 'user' as const, content: 'hi' }],
    }

    await provider.createMessage(baseParams)
    expect(bodies[0]?.enable_thinking).toBeUndefined()

    await provider.createMessage({ ...baseParams, enableThinking: true })
    expect(bodies[1]?.enable_thinking).toBe(true)

    await provider.createMessage({ ...baseParams, enableThinking: false })
    expect(bodies[2]?.enable_thinking).toBe(false)
  })
})
