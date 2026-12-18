/**
 * OpenAI Responses API Provider (stateless)
 *
 * Converts between the SDK's internal Anthropic-like message format and the
 * OpenAI Responses API (`/v1/responses`).
 *
 * Design notes:
 * - Stateless: `store` is not used and `previous_response_id` is never sent, so
 *   every request carries the full conversation in `input`.
 * - `NormalizedMessageParam` (text / tool_use / tool_result / image / reasoning)
 *   is mapped to Responses input items: `message`, `function_call`,
 *   `function_call_output`, `reasoning`.
 * - Uses native fetch (no openai SDK dependency required).
 */

import type {
  LLMProvider,
  CreateMessageParams,
  CreateMessageResponse,
  NormalizedMessageParam,
  NormalizedTool,
  NormalizedResponseBlock,
} from './types.js'
import type { ToolInputParams, ToolInputSchemaProperty, ImageSource } from '../types.js'

// --------------------------------------------------------------------------
// OpenAI Responses API types (minimal, just what we need)
// --------------------------------------------------------------------------

type ResponsesInputItem = Record<string, unknown>

interface ResponsesTool {
  type: 'function'
  name: string
  description: string
  parameters: {
    type: 'object'
    properties: Record<string, ToolInputSchemaProperty>
    required?: string[]
  }
}

interface ResponsesRequestBody {
  model: string
  input: ResponsesInputItem[]
  instructions?: string
  max_output_tokens: number
  store: false
  tools?: ResponsesTool[]
  reasoning?: { effort: string }
  enable_thinking?: boolean
}

interface ResponsesOutputTextPart {
  type: string
  text?: string
}

interface ResponsesOutputItem {
  type: string
  // message
  role?: string
  content?: ResponsesOutputTextPart[] | string | null
  // function_call
  call_id?: string
  name?: string
  arguments?: string
  // reasoning
  summary?: Array<{ type?: string; text?: string }>
}

interface ResponsesApiResponse {
  id?: string
  status?: string
  incomplete_details?: { reason?: string } | null
  output?: ResponsesOutputItem[]
  usage?: {
    input_tokens?: number
    output_tokens?: number
    input_tokens_details?: { cached_tokens?: number }
  }
}

// --------------------------------------------------------------------------
// Provider
// --------------------------------------------------------------------------

export class OpenAIResponsesProvider implements LLMProvider {
  readonly apiType = 'openai-responses' as const
  private apiKey: string
  private baseURL: string

  constructor(opts: { apiKey?: string; baseURL?: string }) {
    this.apiKey = opts.apiKey || ''
    this.baseURL = (opts.baseURL || 'https://api.openai.com/v1').replace(/\/$/, '')
  }

  async createMessage(params: CreateMessageParams): Promise<CreateMessageResponse> {
    const input = this.convertMessages(params.system, params.messages)
    const tools = params.tools ? this.convertTools(params.tools) : undefined

    const body: ResponsesRequestBody = {
      model: params.model,
      input,
      max_output_tokens: params.maxTokens,
      store: false,
    }

    if (params.system) {
      body.instructions = params.system
    }

    if (tools && tools.length > 0) {
      body.tools = tools
    }

    if (params.effort) {
      body.reasoning = { effort: params.effort }
    }

    if (params.enableThinking !== undefined) {
      body.enable_thinking = params.enableThinking
    }

    const response = await fetch(`${this.baseURL}/responses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    })

    if (!response.ok) {
      const errBody = await response.text().catch(() => '')
      const apiError = new Error(
        `OpenAI Responses API error: ${response.status} ${response.statusText}: ${errBody}`,
      )
      Object.assign(apiError, { status: response.status })
      throw apiError
    }

    const data = (await response.json()) as ResponsesApiResponse
    return this.convertResponse(data)
  }

  // --------------------------------------------------------------------------
  // Message Conversion: Internal → Responses input items
  // --------------------------------------------------------------------------

  private convertMessages(system: string, messages: NormalizedMessageParam[]): ResponsesInputItem[] {
    // `system` is sent as `instructions`, so nothing to prepend here.
    void system
    const items: ResponsesInputItem[] = []

    for (const msg of messages) {
      if (msg.role === 'user') {
        this.convertUserMessage(msg, items)
      } else {
        this.convertAssistantMessage(msg, items)
      }
    }

    return items
  }

  private convertUserMessage(msg: NormalizedMessageParam, items: ResponsesInputItem[]): void {
    if (typeof msg.content === 'string') {
      items.push({ role: 'user', content: [{ type: 'input_text', text: msg.content }] })
      return
    }

    const content: ResponsesInputItem[] = []

    const flushContent = (): void => {
      if (content.length > 0) {
        items.push({ role: 'user', content: [...content] })
        content.length = 0
      }
    }

    for (const block of msg.content) {
      if (block.type === 'text') {
        content.push({ type: 'input_text', text: block.text })
      } else if (block.type === 'image') {
        const url = this.imageSourceToUrl(block.source)
        if (url) {
          content.push({ type: 'input_image', image_url: url })
        }
      } else if (block.type === 'tool_result') {
        // Tool results are their own input items; keep them after any text
        // accumulated for the same turn so ordering stays user → output.
        flushContent()
        items.push({
          type: 'function_call_output',
          call_id: block.tool_use_id,
          output: block.content,
        })
      }
    }

    flushContent()
  }

  private convertAssistantMessage(msg: NormalizedMessageParam, items: ResponsesInputItem[]): void {
    if (typeof msg.content === 'string') {
      items.push({
        role: 'assistant',
        content: [{ type: 'output_text', text: msg.content }],
      })
      return
    }

    const reasoningItems: ResponsesInputItem[] = []
    const textParts: string[] = []
    const functionCalls: ResponsesInputItem[] = []

    for (const block of msg.content) {
      if (block.type === 'text') {
        textParts.push(block.text)
      } else if (block.type === 'tool_use') {
        functionCalls.push({
          type: 'function_call',
          call_id: block.id,
          name: block.name,
          arguments: typeof block.input === 'string'
            ? block.input
            : JSON.stringify(block.input),
        })
      } else if (block.type === 'reasoning' || block.type === 'thinking') {
        // Echo the reasoning item back so thinking-mode models stay consistent.
        // Stateless request: no `id`/`encrypted_content`, only the text content.
        const text = block.type === 'reasoning' ? block.reasoning : block.thinking
        reasoningItems.push({
          type: 'reasoning',
          content: [{ type: 'reasoning_text', text }],
        })
      }
    }

    // Reasoning must precede the assistant output it belongs to.
    items.push(...reasoningItems)

    if (textParts.length > 0) {
      items.push({
        role: 'assistant',
        content: [{ type: 'output_text', text: textParts.join('\n') }],
      })
    }

    items.push(...functionCalls)
  }

  private imageSourceToUrl(source: ImageSource): string | undefined {
    if (source.type === 'url') {
      return source.url
    }
    if (source.type === 'base64') {
      return `data:${source.media_type};base64,${source.data}`
    }
    return undefined
  }

  // --------------------------------------------------------------------------
  // Tool Conversion: Internal → Responses
  // --------------------------------------------------------------------------

  private convertTools(tools: NormalizedTool[]): ResponsesTool[] {
    return tools.map((t) => ({
      type: 'function' as const,
      name: t.name,
      description: t.description,
      parameters: t.input_schema,
    }))
  }

  // --------------------------------------------------------------------------
  // Response Conversion: Responses → Internal
  // --------------------------------------------------------------------------

  private convertResponse(data: ResponsesApiResponse): CreateMessageResponse {
    const content: NormalizedResponseBlock[] = []
    let hasToolUse = false

    for (const item of data.output ?? []) {
      if (item.type === 'reasoning') {
        const reasoning = this.extractReasoningText(item)
        if (reasoning) {
          content.push({ type: 'reasoning', reasoning })
        }
      } else if (item.type === 'message') {
        const text = this.extractMessageText(item)
        if (text) {
          content.push({ type: 'text', text })
        }
      } else if (item.type === 'function_call') {
        hasToolUse = true
        content.push({
          type: 'tool_use',
          id: item.call_id || item.name || 'call',
          name: item.name || '',
          input: this.parseArguments(item.arguments),
        })
      }
    }

    if (content.length === 0) {
      content.push({ type: 'text', text: '' })
    }

    const usage: CreateMessageResponse['usage'] = {
      input_tokens: data.usage?.input_tokens || 0,
      output_tokens: data.usage?.output_tokens || 0,
    }
    const cachedTokens = data.usage?.input_tokens_details?.cached_tokens || 0
    if (cachedTokens > 0) {
      usage.cache_read_input_tokens = cachedTokens
    }

    return {
      content,
      stopReason: this.mapStopReason(data, hasToolUse),
      usage,
    }
  }

  private extractMessageText(item: ResponsesOutputItem): string {
    if (typeof item.content === 'string') {
      return item.content
    }
    if (!Array.isArray(item.content)) {
      return ''
    }
    return item.content
      .filter((part) => part?.type === 'output_text' || part?.type === 'text')
      .map((part) => part.text || '')
      .join('')
  }

  private extractReasoningText(item: ResponsesOutputItem): string {
    if (Array.isArray(item.content)) {
      const fromContent = item.content
        .map((part) => part?.text || '')
        .filter((text) => text.length > 0)
        .join('\n')
      if (fromContent) {
        return fromContent
      }
    }
    return (item.summary ?? []).map((part) => part?.text || '').filter(Boolean).join('\n')
  }

  private parseArguments(raw?: string): ToolInputParams {
    if (!raw) {
      return {}
    }
    try {
      return JSON.parse(raw) as ToolInputParams
    } catch {
      return { raw }
    }
  }

  private mapStopReason(data: ResponsesApiResponse, hasToolUse: boolean): CreateMessageResponse['stopReason'] {
    if (hasToolUse) {
      return 'tool_use'
    }
    if (data.status === 'incomplete' && data.incomplete_details?.reason === 'max_output_tokens') {
      return 'max_tokens'
    }
    return 'end_turn'
  }
}
