import { readFile, readdir, unlink } from 'fs/promises';
import { join, relative } from 'path';
import { logger } from '@open-zread/utils';
import type { WikiOutput } from '@open-zread/types';
import {
  validatePageContent,
  type PageContentIssue,
  type SourceFileState,
} from '../tools/content-validation.js';
import { validateBlueprintPages } from '../tools/blueprint-validation.js';

export interface WikiValidationIssue {
  slug?: string;
  type: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface PageValidationStats {
  slug: string;
  sourceLinks: number;
  validSourceLinks: number;
  pageLinks: number;
  errors: number;
  warnings: number;
}

export interface WikiValidationReport {
  totalPages: number;
  existingPageFiles: number;
  missingPageFiles: string[];
  orphanFiles: string[];
  removedOrphanFiles: string[];
  sourceLinks: number;
  validSourceLinks: number;
  pageLinkCount: number;
  issues: WikiValidationIssue[];
  pageStats: PageValidationStats[];
  ok: boolean;
}

export interface ValidateWikiOptions {
  projectRoot?: string;
  wikiDir?: string;
  removeOrphans?: boolean;
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '');
}

async function collectMarkdownFiles(wikiDir: string, currentDir = wikiDir): Promise<string[]> {
  const results: string[] = [];
  let entries;
  try {
    entries = await readdir(currentDir, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (entry.name === 'archived') continue;
      const nested = await collectMarkdownFiles(wikiDir, join(currentDir, entry.name));
      results.push(...nested);
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      results.push(normalizePath(relative(wikiDir, join(currentDir, entry.name))));
    }
  }

  return results.sort();
}

function contentIssueToWikiIssue(slug: string, issue: PageContentIssue): WikiValidationIssue {
  return {
    slug,
    type: issue.type,
    severity: issue.severity,
    message: `[${slug}] ${issue.message}`,
  };
}

export async function validateWiki(options?: ValidateWikiOptions): Promise<WikiValidationReport> {
  const projectRoot = options?.projectRoot ?? process.cwd();
  const wikiDir = options?.wikiDir ?? join(projectRoot, '.open-zread', 'wiki');
  const removeOrphans = options?.removeOrphans ?? false;

  let blueprint: WikiOutput;
  try {
    blueprint = JSON.parse(await readFile(join(wikiDir, 'wiki.json'), 'utf-8')) as WikiOutput;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      totalPages: 0,
      existingPageFiles: 0,
      missingPageFiles: [],
      orphanFiles: [],
      removedOrphanFiles: [],
      sourceLinks: 0,
      validSourceLinks: 0,
      pageLinkCount: 0,
      issues: [{ type: 'missing-blueprint', severity: 'error', message: `无法读取 wiki.json: ${message}` }],
      pageStats: [],
      ok: false,
    };
  }

  const pages = blueprint.pages ?? [];
  const allowedSlugs = new Set(pages.map(page => page.slug));
  const expectedPaths = new Set<string>();
  const pageFileMap = new Map<string, string>();

  for (const page of pages) {
    const sectionPath = normalizePath(`${page.section}/${page.file}`);
    expectedPaths.add(sectionPath);
    expectedPaths.add(normalizePath(page.file));
    pageFileMap.set(page.slug, sectionPath);
  }

  const diskFiles = await collectMarkdownFiles(wikiDir);
  const diskSet = new Set(diskFiles);
  const orphanFiles = diskFiles.filter(file => !expectedPaths.has(file));
  const removedOrphanFiles: string[] = [];

  if (removeOrphans && orphanFiles.length > 0) {
    for (const orphan of orphanFiles) {
      try {
        await unlink(join(wikiDir, orphan));
        removedOrphanFiles.push(orphan);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        logger.warn(`Failed to remove orphan wiki file ${orphan}: ${message}`);
      }
    }
  }

  const issues: WikiValidationIssue[] = [];

  const blueprintReport = validateBlueprintPages(pages);
  for (const error of blueprintReport.errors) {
    issues.push({ type: 'blueprint-metadata', severity: 'error', message: error });
  }
  for (const warning of blueprintReport.warnings) {
    issues.push({ type: 'blueprint-metadata', severity: 'warning', message: warning });
  }

  const missingPageFiles: string[] = [];
  const pageStats: PageValidationStats[] = [];
  const fileStateCache = new Map<string, SourceFileState>();
  let sourceLinks = 0;
  let validSourceLinks = 0;
  let pageLinkCount = 0;
  let existingPageFiles = 0;

  for (const page of pages) {
    const sectionPath = pageFileMap.get(page.slug) ?? normalizePath(`${page.section}/${page.file}`);
    const rootPath = normalizePath(page.file);
    const actualPath = diskSet.has(sectionPath) ? sectionPath : (diskSet.has(rootPath) ? rootPath : null);

    if (!actualPath) {
      missingPageFiles.push(sectionPath);
      issues.push({
        slug: page.slug,
        type: 'missing-page',
        severity: 'error',
        message: `[${page.slug}] 页面文件不存在: ${sectionPath}`,
      });
      continue;
    }

    existingPageFiles++;
    const content = await readFile(join(wikiDir, actualPath), 'utf-8');
    const validation = await validatePageContent(content, {
      projectRoot,
      allowedSlugs,
      pageType: page.type,
      fileStateCache,
    });

    sourceLinks += validation.sourceLinks;
    validSourceLinks += validation.validSourceLinks;
    pageLinkCount += validation.pageLinks.length;

    const pageIssues = validation.issues.map(issue => contentIssueToWikiIssue(page.slug, issue));
    issues.push(...pageIssues);

    pageStats.push({
      slug: page.slug,
      sourceLinks: validation.sourceLinks,
      validSourceLinks: validation.validSourceLinks,
      pageLinks: validation.pageLinks.length,
      errors: pageIssues.filter(issue => issue.severity === 'error').length,
      warnings: pageIssues.filter(issue => issue.severity === 'warning').length,
    });
  }

  for (const orphan of orphanFiles) {
    issues.push({
      type: 'orphan-file',
      severity: 'error',
      message: `发现未在 wiki.json 中声明的孤立 Markdown 文件: ${orphan}`,
    });
  }

  for (const removed of removedOrphanFiles) {
    issues.push({
      type: 'orphan-file-removed',
      severity: 'warning',
      message: `已清理未在 wiki.json 中声明的孤立文件: ${removed}`,
    });
  }

  const errorCount = issues.filter(issue => issue.severity === 'error').length;

  return {
    totalPages: pages.length,
    existingPageFiles,
    missingPageFiles,
    orphanFiles,
    removedOrphanFiles,
    sourceLinks,
    validSourceLinks,
    pageLinkCount,
    issues,
    pageStats,
    ok: errorCount === 0 && missingPageFiles.length === 0,
  };
}

export function formatWikiValidationSummary(report: WikiValidationReport): string {
  const errors = report.issues.filter(issue => issue.severity === 'error');
  const warnings = report.issues.filter(issue => issue.severity === 'warning');
  const lines = [
    `Wiki validation: ${report.ok ? 'OK' : 'FAILED'} | pages=${report.existingPageFiles}/${report.totalPages}`,
    `files missing=${report.missingPageFiles.length}, orphan=${report.orphanFiles.length} (removed=${report.removedOrphanFiles.length})`,
    `source links=${report.validSourceLinks}/${report.sourceLinks}, page links=${report.pageLinkCount}`,
    `errors=${errors.length}, warnings=${warnings.length}`,
  ];

  for (const issue of [...errors, ...warnings].slice(0, 30)) {
    lines.push(`  [${issue.severity}] ${issue.message}`);
  }
  if (errors.length + warnings.length > 30) {
    lines.push(`  ... and ${errors.length + warnings.length - 30} more issues`);
  }

  return lines.join('\n');
}
