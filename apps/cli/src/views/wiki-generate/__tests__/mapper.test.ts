import { describe, test, expect } from 'bun:test';
import type { ArticleEventPayload, TokenUsage } from '@open-zread/orchestrator';
import { articleEventToState, catalogEventToState } from '../mapper';
import { initialCatalogState } from '../state';
import type { ArticlesState } from '../types';

const usage: TokenUsage = { input_tokens: 100, output_tokens: 50 };

describe('catalogEventToState fallback', () => {
  test('fallback sets phase, models, reason and usage', () => {
    const next = catalogEventToState(initialCatalogState, {
      type: 'fallback',
      fromModel: 'primary',
      toModel: 'backup',
      reason: 'API error',
      usage,
    });

    expect(next).toEqual({
      status: 'loading',
      phase: 'fallback',
      fromModel: 'primary',
      toModel: 'backup',
      reason: 'API error',
      usage,
    });
  });
});

describe('articleEventToState fallback', () => {
  test('fallback updates the page status without changing counts', () => {
    const state: ArticlesState = {
      pages: { a: { status: 'loading', phase: 'requesting' } },
      completedCount: 0,
      failedCount: 0,
      pendingCount: 1,
    };

    const event: ArticleEventPayload = {
      type: 'fallback',
      slug: 'a',
      fromModel: 'primary',
      toModel: 'backup',
      reason: 'model unavailable',
      usage,
    };
    const next = articleEventToState(state, event);

    expect(next.pages.a).toEqual({
      status: 'loading',
      phase: 'fallback',
      fromModel: 'primary',
      toModel: 'backup',
      reason: 'model unavailable',
      usage,
    });
    expect(next.completedCount).toBe(0);
    expect(next.failedCount).toBe(0);
    expect(next.pendingCount).toBe(1);
    expect(articleEventToState(next, event)).toBe(next);
  });

  test('responding after fallback switches phase', () => {
    const state: ArticlesState = {
      pages: {
        a: {
          status: 'loading',
          phase: 'fallback',
          fromModel: 'primary',
          toModel: 'backup',
        },
      },
      completedCount: 0,
      failedCount: 0,
      pendingCount: 1,
    };

    const next = articleEventToState(state, {
      type: 'responding',
      slug: 'a',
      usage,
    } as ArticleEventPayload);

    expect(next.pages.a.phase).toBe('responding');
    expect(next.pages.a.usage).toEqual(usage);
  });
});
