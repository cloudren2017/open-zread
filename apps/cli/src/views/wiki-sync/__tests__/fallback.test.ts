import { describe, test, expect } from 'bun:test';
import type { ArticleEventPayload, TokenUsage } from '@open-zread/orchestrator';
import { syncArticleEventToState, syncCatalogEventToState } from '../mapper';
import { initialSyncCatalogState, initialSyncPageState } from '../state';

const usage: TokenUsage = { input_tokens: 10, output_tokens: 5 };

describe('wiki-sync fallback events', () => {
  test('syncCatalogEventToState records fallback phase and models', () => {
    const next = syncCatalogEventToState(initialSyncCatalogState, {
      type: 'fallback',
      fromModel: 'primary',
      toModel: 'backup',
      reason: 'API error',
      usage,
    });

    expect(next.status).toBe('loading');
    expect(next.phase).toBe('fallback');
    expect(next.fromModel).toBe('primary');
    expect(next.toModel).toBe('backup');
    expect(next.reason).toBe('API error');
    expect(next.usage).toEqual(usage);
  });

  test('syncArticleEventToState records fallback phase and models', () => {
    const state = {
      pages: {
        a: { ...initialSyncPageState, status: 'loading' as const, phase: 'requesting' as const },
      },
      completedCount: 0,
      failedCount: 0,
      pendingCount: 1,
    };

    const next = syncArticleEventToState(state, {
      type: 'fallback',
      slug: 'a',
      fromModel: 'primary',
      toModel: 'backup',
      reason: 'model unavailable',
      usage,
    } as ArticleEventPayload);

    expect(next.pages.a).toMatchObject({
      status: 'loading',
      phase: 'fallback',
      fromModel: 'primary',
      toModel: 'backup',
      reason: 'model unavailable',
      usage,
    });
    expect(next.pendingCount).toBe(1);
  });
});
