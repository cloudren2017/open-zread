/**
 * Page Agent Tools
 *
 * Tools for Wiki page content generation.
 *
 * - write_page: Write Wiki page content to file with organized path structure
 *
 * Note: agent-sdk provides GrepTool and GlobTool for code search, no need to duplicate.
 */

import { resolve, dirname, sep } from 'path';
import { defineTool, getRequiredString, getString } from '@open-zread/agent-sdk';
import type { ToolDefinition, ToolInputParams, ToolContext } from '@open-zread/agent-sdk';
import { ensureDir, writeTextFile } from '@open-zread/utils';
import type { WikiPage } from '@open-zread/types';
import { extractMermaidBlocks, formatMermaidSyntaxError, validateMermaidSyntax } from './mermaid-validator.js';
import { formatContentValidationErrors, validatePageContent } from './content-validation.js';

interface MermaidValidationIssue {
  block: number;
  line: number;
  nodeId: string;
  label: string;
}

type PageToolResult = string | { data: string; is_error?: boolean };

const FLOWCHART_HEADER_RE = /^(graph|flowchart)\b/i;
const FLOWCHART_NODE_LABEL_RE = /\b([A-Za-z_][\w-]*)\[([^\]\n]+)\]/g;
const LABEL_REQUIRES_QUOTES_RE = /[(){}|<>]/;

function isFlowchart(code: string): boolean {
  const firstMeaningfulLine = code
    .split('\n')
    .map(line => line.trim())
    .find(line => line.length > 0 && !line.startsWith('%%'));

  return firstMeaningfulLine ? FLOWCHART_HEADER_RE.test(firstMeaningfulLine) : false;
}

function isQuotedLabel(label: string): boolean {
  const trimmed = label.trim();
  return (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  );
}

function validateMermaidContent(content: string): MermaidValidationIssue[] {
  const issues: MermaidValidationIssue[] = [];

  for (const [blockIndex, block] of extractMermaidBlocks(content).entries()) {
    if (!isFlowchart(block.code)) continue;

    for (const [lineIndex, line] of block.code.split('\n').entries()) {
      let match: RegExpExecArray | null;

      FLOWCHART_NODE_LABEL_RE.lastIndex = 0;
      while ((match = FLOWCHART_NODE_LABEL_RE.exec(line)) !== null) {
        const [, nodeId, label] = match;

        if (!isQuotedLabel(label) && LABEL_REQUIRES_QUOTES_RE.test(label)) {
          issues.push({
            block: blockIndex + 1,
            line: block.startLine + lineIndex,
            nodeId,
            label,
          });
        }
      }
    }
  }

  return issues;
}

function formatMermaidValidationError(issues: MermaidValidationIssue[]): string {
  const details = issues
    .map(issue =>
      `- Mermaid block ${issue.block}, line ${issue.line}: node "${issue.nodeId}" label contains Mermaid structural characters and must be quoted: ${issue.nodeId}["${issue.label}"]`,
    )
    .join('\n');

  return [
    'Mermaid label validation failed: flowchart labels containing characters such as (), {}, |, or HTML tags must be quoted.',
    'Fix the labels and call write_page again with the complete corrected content. Example: RC["reference-counter.ts<br/>引用计数器<br/>O(n) 文件索引"]',
    '注意：校验失败时页面文件尚未写入，不要用 Edit 修改该文件，请直接重新调用 write_page。',
    '',
    details,
  ].join('\n');
}

/**
 * Write Page Tool
 *
 * Write Wiki page content to the specified file path.
 * Uses WikiPage.file field for path, organized by section.
 *
 * Path structure: .open-zread/wiki/{section}/{file}
 * Example: .open-zread/wiki/入门指南/1-project-overview.md
 */
function formatAssociatedFilesValue(files: string[]): string {
  const parts = files.filter(Boolean).map(entry => {
    const basename = entry.split('/').pop() ?? entry;
    const isFileLink = !entry.endsWith('/') && /\.[A-Za-z0-9]{1,12}$/.test(basename);
    return isFileLink ? `[${entry}](${entry})` : `\`${entry}\``;
  });
  return parts.join(' · ');
}

function injectAssociatedFilesBlock(content: string, page?: WikiPage): string {
  if (!page?.associatedFiles || page.associatedFiles.length === 0) return content;
  if (content.includes('**本页相关源码**')) return content;

  const block = `> **本页相关源码**：${formatAssociatedFilesValue(page.associatedFiles)}`;
  const lines = content.split('\n');
  const h1Index = lines.findIndex(line => /^#\s+/.test(line));
  if (h1Index < 0) {
    return `${block}\n\n${content}`;
  }

  const insertIndex = h1Index + 1;
  const before = lines.slice(0, insertIndex);
  const after = lines.slice(insertIndex);
  while (after.length > 0 && after[0].trim() === '') after.shift();
  return [...before, '', block, '', ...after].join('\n');
}

export interface WritePageToolOptions {
  expectedPage?: WikiPage;
  allowedSlugs?: string[];
  strictWarnings?: boolean;
}

const SAFE_FILE_RE = /^[A-Za-z0-9._-]+\.md$/;
const SAFE_DIR_RE = /^[^\\/"'<>:]+$/;

async function writePage(
  input: ToolInputParams,
  context: ToolContext,
  options: WritePageToolOptions,
): Promise<PageToolResult> {
  const expectedPage = options.expectedPage;
  const slug = getRequiredString(input, 'slug');
  const content = getRequiredString(input, 'content');
  let title = getString(input, 'title') ?? expectedPage?.title;
  let file = getString(input, 'file');
  let section = getString(input, 'section');

  if (expectedPage) {
    if (slug !== expectedPage.slug) {
      return {
        data: JSON.stringify({
          success: false,
          error: `write_page 参数与蓝图不一致：slug 必须为 "${expectedPage.slug}"，收到 "${slug}"`,
        }),
        is_error: true,
      };
    }
    // 页面路径与标题以蓝图为唯一权威，忽略模型传入的 file/section/title 噪声
    file = expectedPage.file;
    section = expectedPage.section;
    title = expectedPage.title;
  } else {
    if (!file) {
      file = `${slug}.md`;
    }
    if (!SAFE_FILE_RE.test(file) || file.includes('..')) {
      return {
        data: JSON.stringify({
          success: false,
          error: `write_page 拒绝非法文件名: "${file}"。file 必须是形如 "1-project-overview.md" 的纯文件名，不能包含路径分隔符、引号或控制字符。`,
        }),
        is_error: true,
      };
    }
  }

  if (section === undefined) {
    section = '未分类';
  }
  if (!section || !SAFE_DIR_RE.test(section) || section.includes('..')) {
    return {
      data: JSON.stringify({
        success: false,
        error: `write_page 拒绝非法章节名: "${section}"。section 必须是纯目录名，不能包含路径分隔符、.. 或引号。`,
      }),
      is_error: true,
    };
  }

  const wikiDir = resolve(context.cwd, '.open-zread/wiki');
  const filePath = resolve(wikiDir, section, file);
  if (filePath !== wikiDir && !filePath.startsWith(`${wikiDir}${sep}`)) {
    return {
      data: JSON.stringify({
        success: false,
        error: `write_page 拒绝写入 wiki 目录之外的路径: ${filePath}`,
      }),
      is_error: true,
    };
  }

  const frontmatter = title
    ? `---\ntitle: ${JSON.stringify(title)}\nslug: ${JSON.stringify(slug)}\n---\n\n`
    : '';

  const fullContent = frontmatter + injectAssociatedFilesBlock(content, expectedPage);
  const mermaidIssues = validateMermaidContent(fullContent);
  if (mermaidIssues.length > 0) {
    return {
      data: JSON.stringify({
        success: false,
        error: formatMermaidValidationError(mermaidIssues),
      }),
      is_error: true,
    };
  }

  const mermaidSyntax = await validateMermaidSyntax(fullContent);
  if (mermaidSyntax.issues.length > 0) {
    return {
      data: JSON.stringify({
        success: false,
        error: formatMermaidSyntaxError(mermaidSyntax.issues),
      }),
      is_error: true,
    };
  }

  const contentValidation = await validatePageContent(fullContent, {
    projectRoot: context.cwd,
    allowedSlugs: options.allowedSlugs ? new Set(options.allowedSlugs) : undefined,
    pageType: expectedPage?.type,
  });
  if (content.trim().length < 600) {
    return {
      data: JSON.stringify({
        success: false,
        error: `页面内容过短（${content.trim().length} 字符），疑似未完成。请补全完整正文、源码引用与跨页链接后重新调用 write_page。`,
      }),
      is_error: true,
    };
  }
  const contentErrors = contentValidation.issues.filter(issue => issue.severity === 'error');
  if (contentErrors.length > 0) {
    return {
      data: JSON.stringify({
        success: false,
        error: `${formatContentValidationErrors(contentErrors)}\n注意：校验失败时页面文件尚未写入，请直接重新调用 write_page 提交修正后的完整内容，不要使用 Edit。`,
      }),
      is_error: true,
    };
  }
  const contentWarnings = contentValidation.issues
    .filter(issue => issue.severity === 'warning')
    .map(issue => issue.message);
  if (options.strictWarnings && contentValidation.issues.length > 0) {
    return {
      data: JSON.stringify({
        success: false,
        error: `${formatContentValidationErrors(contentValidation.issues)}\n注意：校验失败时页面文件尚未写入，请直接重新调用 write_page 提交修正后的完整内容，不要使用 Edit。`,
      }),
      is_error: true,
    };
  }

  try {
    await ensureDir(dirname(filePath));
    await writeTextFile(filePath, fullContent);

    return JSON.stringify({
      success: true,
      path: filePath,
      slug,
      section,
      size: fullContent.length,
      sourceLinks: contentValidation.sourceLinks,
      validSourceLinks: contentValidation.validSourceLinks,
      pageLinks: contentValidation.pageLinks,
      warnings: contentWarnings.length > 0 ? contentWarnings : undefined,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      data: JSON.stringify({
        success: false,
        error: message,
      }),
      is_error: true,
    };
  }
}

export function createWritePageTool(options: WritePageToolOptions = {}): ToolDefinition {
  return defineTool({
    name: 'write_page',
    description: `将 Wiki 页面内容写入指定文件路径。按照章节组织目录结构。
写入前会自动在页面顶部注入蓝图 associatedFiles 的「本页相关源码」清单，并校验 Mermaid 代码块、源码链接/行号范围、跨页链接与路径安全性；校验失败时返回错误，需要修复后重新调用。
输出路径: .open-zread/wiki/{section}/{file}`,
    inputSchema: {
      type: 'object',
      properties: {
        slug: {
          type: 'string',
          description: '页面 slug（如 "1-project-overview"）',
        },
        file: {
          type: 'string',
          description: '文件名（必须与蓝图一致，如 "1-project-overview.md"，不含路径分隔符）',
        },
        section: {
          type: 'string',
          description: '所属章节（如 "入门指南"），必须与蓝图一致',
        },
        content: {
          type: 'string',
          description: 'Markdown 格式的页面内容',
        },
        title: {
          type: 'string',
          description: '页面标题（可选，用于 YAML frontmatter）',
        },
      },
      required: ['slug', 'content'],
    },
    isReadOnly: false,
    isConcurrencySafe: false, // Write operation needs exclusive access
    async call(input: ToolInputParams, context: ToolContext): Promise<PageToolResult> {
      return writePage(input, context, options);
    },
  });
}

export const WritePageTool = createWritePageTool();
