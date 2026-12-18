import { readFile, stat } from 'fs/promises';
import { join } from 'path';
import type { WikiPageType } from '@open-zread/types';

export type PageContentIssueType =
  | 'absolute-source-path'
  | 'missing-source'
  | 'invalid-line-range'
  | 'broken-page-link'
  | 'missing-positioning'
  | 'too-few-page-links'
  | 'missing-next-links'
  | 'missing-source-map'
  | 'glossary-too-few-entries';

export interface PageContentIssue {
  type: PageContentIssueType;
  severity: 'error' | 'warning';
  message: string;
  link?: string;
}

export interface PageContentValidationResult {
  issues: PageContentIssue[];
  sourceLinks: number;
  validSourceLinks: number;
  pageLinks: string[];
  totalPageLinks: number;
}

export interface SourceFileState {
  exists: boolean;
  lineCount: number;
}

export interface ValidatePageContentOptions {
  projectRoot: string;
  allowedSlugs?: Set<string>;
  pageType?: WikiPageType;
  fileStateCache?: Map<string, SourceFileState>;
}

const ABSOLUTE_PATH_RE = /^(?:\/home\/|\/Users\/|\/root\/|\/tmp\/|\/mnt\/|\/opt\/|\/var\/|[A-Za-z]:[\\/]|file:\/\/)/;
const FILE_EXTENSION_RE = /\.[A-Za-z0-9]{1,12}$/;
const MARKDOWN_LINK_RE = /(!?)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, '');
}

function stripCode(markdown: string): string {
  let inFence = false;
  return markdown
    .split('\n')
    .map(line => {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        return '';
      }
      if (inFence) return '';
      return line.replace(/`[^`]*`/g, '');
    })
    .join('\n');
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

async function getSourceFileState(
  projectRoot: string,
  relativePath: string,
  cache: Map<string, SourceFileState>
): Promise<SourceFileState> {
  const cached = cache.get(relativePath);
  if (cached) return cached;

  const fullPath = join(projectRoot, relativePath);
  let state: SourceFileState;
  try {
    const fileStat = await stat(fullPath);
    if (!fileStat.isFile()) {
      state = { exists: false, lineCount: 0 };
    } else {
      const content = await readFile(fullPath, 'utf-8');
      state = { exists: true, lineCount: content.split('\n').length };
    }
  } catch {
    state = { exists: false, lineCount: 0 };
  }

  cache.set(relativePath, state);
  return state;
}

function hasPositioningParagraph(markdown: string): boolean {
  const lines = markdown.split('\n');
  const firstH1 = lines.findIndex(line => /^#\s+/.test(line));
  const start = firstH1 >= 0 ? firstH1 + 1 : 0;
  let firstH2 = lines.findIndex((line, index) => index >= start && /^##\s+/.test(line));
  if (firstH2 < 0) firstH2 = lines.length;

  const section = lines
    .slice(start, firstH2)
    .filter(line => !line.includes('**本页相关源码**'))
    .join('\n');
  return section.replace(/^>\s?/gm, '').trim().length >= 30;
}

export async function validatePageContent(
  markdown: string,
  options: ValidatePageContentOptions
): Promise<PageContentValidationResult> {
  const issues: PageContentIssue[] = [];
  const cache = options.fileStateCache ?? new Map<string, SourceFileState>();
  const body = stripFrontmatter(markdown);
  const linkSource = stripCode(body);
  const pageLinkSet = new Set<string>();
  let totalPageLinks = 0;
  let sourceLinks = 0;
  let validSourceLinks = 0;

  let match: RegExpExecArray | null;
  MARKDOWN_LINK_RE.lastIndex = 0;

  while ((match = MARKDOWN_LINK_RE.exec(linkSource)) !== null) {
    const isImage = match[1] === '!';
    if (isImage) continue;

    const rawTarget = safeDecode(match[3].trim());
    if (!rawTarget) continue;

    if (/^(?:https?:\/\/|mailto:|tel:|data:|javascript:)/i.test(rawTarget)) continue;
    if (rawTarget.startsWith('#')) continue;

    const hashIndex = rawTarget.indexOf('#');
    const pathPart = (hashIndex >= 0 ? rawTarget.slice(0, hashIndex) : rawTarget).trim();
    const fragment = hashIndex >= 0 ? rawTarget.slice(hashIndex + 1) : '';
    const looksLikeLineFragment = /^L\d+(?:-L\d+)?$/i.test(fragment) || /^L/i.test(fragment);
    const looksLikeSource = Boolean(pathPart) && (looksLikeLineFragment || FILE_EXTENSION_RE.test(pathPart.split('/').pop() || ''));

    if (!looksLikeSource) {
      const slug = pathPart.replace(/^\/+/, '').replace(/\/+$/, '');
      if (!slug || slug.includes('/')) continue;

      if (options.allowedSlugs) {
        totalPageLinks++;
        if (options.allowedSlugs.has(slug)) {
          pageLinkSet.add(slug);
        } else {
          issues.push({
            type: 'broken-page-link',
            severity: 'error',
            link: rawTarget,
            message: `跨页链接指向不存在的 slug: ${rawTarget}（应使用 [标题](/slug) 且 slug 必须在全站目录中）`,
          });
        }
      }
      continue;
    }

    sourceLinks++;

    if (!pathPart) {
      issues.push({
        type: 'invalid-line-range',
        severity: 'error',
        link: rawTarget,
        message: `源码链接缺少文件路径: ${rawTarget}`,
      });
      continue;
    }

    if (ABSOLUTE_PATH_RE.test(pathPart) || pathPart.startsWith('/') || pathPart.startsWith('\\')) {
      issues.push({
        type: 'absolute-source-path',
        severity: 'error',
        link: rawTarget,
        message: `源码链接禁止使用绝对路径: ${pathPart}（请改为相对项目根目录的路径）`,
      });
      continue;
    }

    if (pathPart.includes('..') || pathPart.startsWith('.open-zread/')) {
      issues.push({
        type: 'absolute-source-path',
        severity: 'error',
        link: rawTarget,
        message: `源码链接路径不允许越界或指向 .open-zread: ${pathPart}`,
      });
      continue;
    }

    const normalizedPath = pathPart.replace(/^\.\//, '').replace(/^\/+/, '');
    const state = await getSourceFileState(options.projectRoot, normalizedPath, cache);

    if (!state.exists) {
      issues.push({
        type: 'missing-source',
        severity: 'error',
        link: rawTarget,
        message: `源码链接指向的文件不存在: ${normalizedPath}`,
      });
      continue;
    }

    if (fragment) {
      const lineMatch = fragment.match(/^L(\d+)(?:-L(\d+))?$/);
      if (!lineMatch) {
        issues.push({
          type: 'invalid-line-range',
          severity: 'error',
          link: rawTarget,
          message: `源码链接行号格式无效: ${rawTarget}（应类似 #L12-L30）`,
        });
        continue;
      }

      const startLine = parseInt(lineMatch[1], 10);
      const endLine = lineMatch[2] ? parseInt(lineMatch[2], 10) : startLine;
      if (startLine < 1 || endLine < startLine || endLine > state.lineCount) {
        issues.push({
          type: 'invalid-line-range',
          severity: 'error',
          link: rawTarget,
          message: `源码链接行号越界: ${normalizedPath}#L${startLine}-L${endLine}（文件共 ${state.lineCount} 行）`,
        });
        continue;
      }
    }

    validSourceLinks++;
  }

  if (!hasPositioningParagraph(body)) {
    issues.push({
      type: 'missing-positioning',
      severity: 'warning',
      message: 'H1 与第一个 H2 之间缺少 2-4 句页面定位段（说明本页在全站/链路中的位置并链接前后页面）',
    });
  }

  if (options.pageType === 'architecture') {
    const hasSourceMapSection = /^#{2,3}\s+.*(源码|关键实现|相关实现|代码实体|Codebase Map)/im.test(body);
    if (!hasSourceMapSection) {
      issues.push({
        type: 'missing-source-map',
        severity: 'warning',
        message: 'architecture 页面缺少独立的源码映射章节（标题需包含「关键实现」「源码映射」「相关实现」「源码」等关键词）',
      });
    }
  }

  if (options.pageType === 'glossary') {
    const tableLines = body.split('\n').filter(line => /^\|.*\|\s*$/.test(line.trim()));
    if (tableLines.length < 5) {
      issues.push({
        type: 'glossary-too-few-entries',
        severity: 'warning',
        message: 'glossary 页面缺少足够术语表行（建议按主题分组并用表格列出术语、含义、代码符号与源码位置）',
      });
    }
  }

  if (options.allowedSlugs) {
    if (pageLinkSet.size < 3) {
      issues.push({
        type: 'too-few-page-links',
        severity: 'warning',
        message: `跨页链接偏少：仅 ${pageLinkSet.size} 个不同页面链接（建议至少 3 个）`,
      });
    }

    if (!/^##\s+.*(下一步阅读|相关页面|延伸阅读|Where to Go Next)/im.test(body)) {
      issues.push({
        type: 'missing-next-links',
        severity: 'warning',
        message: '缺少「下一步阅读」或「相关页面」章节',
      });
    }
  }

  return {
    issues,
    sourceLinks,
    validSourceLinks,
    pageLinks: [...pageLinkSet],
    totalPageLinks,
  };
}

export function formatContentValidationErrors(issues: PageContentIssue[]): string {
  const lines = issues.map(issue => `- ${issue.message}`);
  return [
    'Page content validation failed. Fix the following issues and call write_page again:',
    ...lines,
  ].join('\n');
}
