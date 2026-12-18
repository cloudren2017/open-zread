/**
 * Wiki Content Generation Engine
 *
 * TypeScript control flow for parallel Wiki page generation.
 *
 * Architecture: "Code for control flow, LLM for content"
 * - TypeScript uses p-limit for concurrency control
 * - Each Wiki page gets an independent Agent via createAgent
 * - Error isolation: single page failure doesn't affect others
 * - 支持细粒度事件回调（onEvent）和批量进度回调（onProgress）
 */

import pLimit from 'p-limit';
import { loadWikiBlueprint, logger } from '@open-zread/utils';
import { createAgent } from '../agents/create-agent.js';
import { FileEditTool, FileReadTool, GlobTool, GrepTool } from '@open-zread/agent-sdk';
import { createWritePageTool } from '../tools/page-tools.js';
import PageAgentPrompt, { PAGE_TYPE_TEMPLATES } from '../prompts/page-agent';
import type { WikiPage } from '@open-zread/types';
import type { WikiResult, ProgressState, PageResult, GenerateWikiOptions, ArticleEventPayload } from './types.js';
import { validateWiki, formatWikiValidationSummary, type WikiValidationReport } from './wiki-validator.js';

function formatPageRef(slug: string, pagesBySlug: Map<string, WikiPage>): string {
  const target = pagesBySlug.get(slug);
  return target ? `${slug}（${target.title}）` : slug;
}

function formatPageRefs(slugs: string[] | undefined, pagesBySlug: Map<string, WikiPage>): string {
  if (!slugs || slugs.length === 0) return '（无）';
  return slugs.map(slug => formatPageRef(slug, pagesBySlug)).join('、');
}

/**
 * Build page-specific prompt
 */
function buildPagePrompt(page: WikiPage, allPages: WikiPage[]): string {
  const associatedFilesList = page.associatedFiles?.map(f => `- ${f}`).join('\n') || '（无关联路径）';
  const pagesBySlug = new Map(allPages.map(p => [p.slug, p]));
  const pageType = page.type ?? 'architecture';
  const typeTemplate = PAGE_TYPE_TEMPLATES[pageType];

  const catalogRows = allPages.map(p => {
    const summary = (p.summary ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
    const title = p.title.replace(/\|/g, '\\|');
    const section = p.section.replace(/\|/g, '\\|');
    const type = p.type ?? 'architecture';
    const track = p.track ?? '-';
    const order = p.order ?? '-';
    return `| ${p.slug} | ${title} | ${type} | ${track} | ${order} | ${section} | ${summary || '-'} |`;
  }).join('\n');

  const catalog = [
    '| slug | 标题 | 类型 | 路径 | 顺序 | 章节 | 摘要 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    catalogRows
  ].join('\n');

  return `${PageAgentPrompt}

---

## 当前页面任务

**标题**: ${page.title}
**Slug**: ${page.slug}
**文件名**: ${page.file}
**章节**: ${page.section}
**难度**: ${page.level}
**类型**: ${pageType}
**学习路径**: ${page.track ?? '（未指定）'}
**路径顺序**: ${page.order ?? '（未指定）'}
**摘要**: ${page.summary ?? '（未指定）'}

**前置页面**: ${formatPageRefs(page.prerequisites, pagesBySlug)}
**下一步页面**: ${formatPageRefs(page.next, pagesBySlug)}
**相关页面**: ${formatPageRefs(page.related, pagesBySlug)}

**关联路径**:
${associatedFilesList}

---

## 全站目录（跨页链接只能使用下表中的 slug，格式 [标题](/slug)）

${catalog}

---

## 本页类型模板（${pageType}）

${typeTemplate}

---

## 输出路径规范（必须严格遵守）

使用 \`write_page\` 工具时，**必须**传入以下参数确保正确的输出路径：
- \`slug\`: "${page.slug}"
- \`file\`: "${page.file}"
- \`section\`: "${page.section}"
- \`title\`: "${page.title}"

输出文件将写入: \`.open-zread/wiki/${page.section}/${page.file}\`

请阅读当前页面任务、全站目录、本页类型模板与关联源码，产出高质量 Markdown 文档，最后使用 write_page 输出文档（务必传入完整的 file 和 section 参数）。`;
}

/**
 * Generate Wiki Content
 *
 * Parallel Wiki page generation with p-limit concurrency control.
 * 支持细粒度事件回调（onEvent）和批量进度回调（onProgress）。
 *
 * 注意：并发数由调用方传递，重试次数由 createAgent 从配置读取。
 */
export async function generateWikiContent(options?: GenerateWikiOptions): Promise<WikiResult> {
  const startTime = performance.now();

  // 并发数由调用方传递（默认 1）
  const maxConcurrent = options?.maxConcurrent ?? 1;

  // Load blueprint or use provided pages
  let pages: WikiPage[];
  let allPages: WikiPage[];
  if (options?.pages && options.pages.length > 0) {
    pages = options.pages;
    try {
      const blueprint = await loadWikiBlueprint(options?.blueprintPath);
      allPages = blueprint.pages.length > 0 ? blueprint.pages : pages;
    } catch {
      allPages = pages;
    }
  } else {
    const blueprint = await loadWikiBlueprint(options?.blueprintPath);
    pages = blueprint.pages;
    allPages = pages;
  }

  logger.info(`开始生成 Wiki 内容：${pages.length} 个页面，并发数 ${maxConcurrent}`);

  const allowedSlugs = allPages.map(p => p.slug);

  // 3. Create concurrency limiter
  const limit = pLimit(maxConcurrent);

  // 4. Initialize progress tracking
  const progress: ProgressState = {
    total: pages.length,
    completed: 0,
    failed: 0,
    pending: pages.length,
    currentPage: null,
    results: [],
  };

  // 5. Parallel page generation using existing createAgent
  const tasks = pages.map((page) =>
    limit(async () => {
      const pageStartTime = performance.now();

      // 发射 page_start 事件
      options?.onEvent?.({ type: 'page_start', slug: page.slug });

      // Update progress
      progress.currentPage = page;
      progress.pending--;
      options?.onProgress?.(progress);

      try {

        // 使用 createAgent，通过 onEvent 回调发射细粒度事件
        const writePageTool = createWritePageTool({
          expectedPage: page,
          allowedSlugs,
          strictWarnings: true,
        });

        const result = await createAgent({
          tools: [
            FileReadTool,
            FileEditTool,
            GlobTool,
            GrepTool,
            writePageTool
          ],
          prompts: buildPagePrompt(page, allPages),
          stage: 'content',
          maxTurns: options?.maxTurns,
          defaultMaxTurns: 90,
          // 通过 onEvent 将 CatalogEvent 转换为 ArticleEventPayload
          onEvent: (catalogEvent) => {
            // 将 CatalogEvent 转换为 ArticleEventPayload
            let articleEventType: ArticleEventPayload['type'];
            let toolName: string | undefined;

            switch (catalogEvent.type) {
              case 'requesting':
                articleEventType = 'requesting';
                break;
              case 'responding':
                articleEventType = 'responding';
                break;
              case 'tool_start':
                articleEventType = 'tool_start';
                toolName = catalogEvent.toolName;
                break;
              case 'tool_result':
                articleEventType = 'tool_result';
                break;
              case 'retry':
                // 重试事件：传递给 UI 显示重试状态
                options?.onEvent?.({
                  type: 'retry',
                  slug: page.slug,
                  usage: catalogEvent.usage,
                  retryCount: catalogEvent.retryCount,
                  maxRetries: catalogEvent.maxRetries,
                  delayMs: catalogEvent.delayMs,
                  error: catalogEvent.error,
                });
                return;
              case 'fallback':
                // 模型降级事件：传递给 UI 显示降级状态
                options?.onEvent?.({
                  type: 'fallback',
                  slug: page.slug,
                  usage: catalogEvent.usage,
                  fromModel: catalogEvent.fromModel,
                  toModel: catalogEvent.toModel,
                  reason: catalogEvent.reason,
                });
                return;
              case 'error':
                // 错误事件：createAgent 会 throw 异常，由 catch 块处理
                return;
              case 'complete':
                // 完成事件：不在这里发射，由外层处理
                return;
              default:
                // 其他事件类型不发射
                return;
            }

            options?.onEvent?.({
              type: articleEventType,
              slug: page.slug,
              usage: catalogEvent.usage,
              toolName,
            });
          },
        });

        // Success
        progress.completed++;
        const pageResult: PageResult = {
          slug: page.slug,
          success: true,
          outputPath: `.open-zread/wiki/${page.section}/${page.file}`,
          durationMs: Math.round(performance.now() - pageStartTime),
          tokenUsage: result.tokenUsage,
        };
        progress.results.push(pageResult);
        options?.onProgress?.(progress);

        // 发射 page_complete 事件
        options?.onEvent?.({
          type: 'page_complete',
          slug: page.slug,
          outputPath: pageResult.outputPath,
          durationMs: pageResult.durationMs,
          usage: result.tokenUsage,
        });

        logger.success(`[${page.slug}] 完成 (${pageResult.durationMs}ms)`);

        return pageResult;

      } catch (err: unknown) {
        // Error isolation: single page failure doesn't stop others
        const message = err instanceof Error ? err.message : String(err);


        progress.failed++;
        const pageResult: PageResult = {
          slug: page.slug,
          success: false,
          error: message,
          durationMs: Math.round(performance.now() - pageStartTime),
        };
        progress.results.push(pageResult);
        options?.onProgress?.(progress);

        // 发射 page_error 事件
        options?.onEvent?.({
          type: 'page_error',
          slug: page.slug,
          error: message,
          durationMs: pageResult.durationMs,
        });

        logger.error(`[${page.slug}] 失败: ${message}`);

        return pageResult;
      }
    })
  );

  // 6. Wait for all tasks
  await Promise.all(tasks);

  const durationMs = Math.round(performance.now() - startTime);

  logger.info(
    `Wiki 内容生成完成：${progress.completed}/${progress.total} 成功，${progress.failed} 失败 (${durationMs}ms)`
  );

  let validation: WikiValidationReport | undefined;
  try {
    validation = await validateWiki({ removeOrphans: true });
    logger.info(`\n${formatWikiValidationSummary(validation)}`);
    if (!validation.ok) {
      logger.warn('Wiki 生成后校验未通过，请查看上方校验报告并修复失败页面');
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn(`Wiki 生成后校验执行失败: ${message}`);
  }

  return {
    total: pages.length,
    completed: progress.completed,
    failed: progress.failed,
    durationMs,
    results: progress.results,
    validation,
  };
}