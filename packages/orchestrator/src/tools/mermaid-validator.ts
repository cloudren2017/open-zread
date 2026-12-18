/**
 * Mermaid validation
 *
 * Parses Mermaid blocks with the same Mermaid version used by the web reader,
 * so diagrams that would fail at render time are rejected before a page is saved.
 */

import { logger } from '@open-zread/utils';

export interface MermaidBlock {
  index: number;
  code: string;
  startLine: number;
}

export interface MermaidSyntaxIssue {
  block: number;
  line: number;
  message: string;
  code: string;
}

export interface MermaidValidationResult {
  issues: MermaidSyntaxIssue[];
  unavailableReason?: string;
}

const MERMAID_FENCE_RE = /^```[ \t]*mermaid[^\n]*\n([\s\S]*?)^```[ \t]*$/gim;
const MAX_ERROR_LENGTH = 600;
const MAX_SNIPPET_LINES = 24;

type MermaidApi = (typeof import('mermaid'))['default'];

let mermaidPromise: Promise<MermaidApi> | null = null;
let parseLock: Promise<unknown> = Promise.resolve();

export function extractMermaidBlocks(markdown: string): MermaidBlock[] {
  const blocks: MermaidBlock[] = [];
  let match: RegExpExecArray | null;

  MERMAID_FENCE_RE.lastIndex = 0;
  while ((match = MERMAID_FENCE_RE.exec(markdown)) !== null) {
    const fenceLine = markdown.slice(0, match.index).split('\n').length;
    blocks.push({
      index: blocks.length + 1,
      code: match[1],
      startLine: fenceLine + 1,
    });
  }

  return blocks;
}

async function loadMermaid(): Promise<MermaidApi> {
  if (!mermaidPromise) {
    mermaidPromise = (async () => {
      const { parseHTML } = await import('linkedom');

      if (typeof globalThis.window === 'undefined' || typeof globalThis.document === 'undefined') {
        const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
        Object.defineProperty(globalThis, 'window', { value: window, configurable: true });
        Object.defineProperty(globalThis, 'document', { value: document, configurable: true });
        try {
          Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
        } catch {
          // Node exposes a read-only navigator; Mermaid only needs userAgent, which is present.
        }
      }

      const { default: mermaid } = await import('mermaid');
      // Mirror apps/browse so a diagram accepted here also renders in the reader.
      mermaid.initialize({ startOnLoad: false, securityLevel: 'loose' });
      return mermaid;
    })().catch((error: unknown) => {
      mermaidPromise = null;
      throw error;
    });
  }

  return mermaidPromise;
}

function withParseLock<T>(task: () => Promise<T>): Promise<T> {
  const run = parseLock.then(task, task);
  parseLock = run.catch(() => undefined);
  return run;
}

function formatParserError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function truncateCode(code: string): string {
  const lines = code.trimEnd().split('\n');
  if (lines.length <= MAX_SNIPPET_LINES) return lines.join('\n');
  return `${lines.slice(0, MAX_SNIPPET_LINES).join('\n')}\n...`;
}

export async function validateMermaidSyntax(markdown: string): Promise<MermaidValidationResult> {
  const blocks = extractMermaidBlocks(markdown);
  if (blocks.length === 0) {
    return { issues: [] };
  }

  let mermaid: MermaidApi;
  try {
    mermaid = await loadMermaid();
  } catch (error) {
    const unavailableReason = formatParserError(error);
    logger.warn(`Mermaid parser unavailable, skipping syntax validation: ${unavailableReason}`);
    return { issues: [], unavailableReason };
  }

  const issues: MermaidSyntaxIssue[] = [];

  for (const block of blocks) {
    const code = block.code.trim();
    if (code.length === 0) continue;

    try {
      const result = await withParseLock(async () => mermaid.parse(code));
      if (result === false) {
        throw new Error('Mermaid parser rejected the block without details');
      }
    } catch (error) {
      issues.push({
        block: block.index,
        line: block.startLine,
        message: formatParserError(error).slice(0, MAX_ERROR_LENGTH),
        code: truncateCode(block.code),
      });
    }
  }

  return { issues };
}

export function formatMermaidSyntaxError(issues: MermaidSyntaxIssue[]): string {
  const details = issues
    .map(issue =>
      [
        `- Block ${issue.block} (starts at page line ${issue.line}): ${issue.message}`,
        '```mermaid',
        issue.code,
        '```',
      ].join('\n'),
    )
    .join('\n\n');

  return [
    'Mermaid validation failed: the diagram cannot be parsed and would not render.',
    'Fix the Mermaid syntax in the reported block and call write_page again with the corrected content.',
    'Keep the diagram: do not delete it or replace it with plain text.',
    '',
    details,
  ].join('\n');
}
