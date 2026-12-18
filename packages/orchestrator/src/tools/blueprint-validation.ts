import type { WikiLevel, WikiPage, WikiPageType, WikiTrack } from '@open-zread/types';

export const VALID_PAGE_TYPES: WikiPageType[] = [
  'overview',
  'quickstart',
  'howto',
  'architecture',
  'reference',
  'troubleshooting',
  'project-context',
  'glossary',
  'section-overview',
];

export const VALID_TRACKS: WikiTrack[] = [
  'get-started',
  'deep-dive',
  'extending',
  'project-context',
];

const VALID_LEVELS: WikiLevel[] = ['Beginner', 'Intermediate', 'Advanced'];
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SAFE_FILE_RE = /^[A-Za-z0-9._-]+\.md$/;

export interface BlueprintValidationReport {
  errors: string[];
  warnings: string[];
  stats: {
    totalPages: number;
    byType: Record<string, number>;
    byTrack: Record<string, number>;
    pagesWithRelations: number;
    pagesWithoutRelations: string[];
  };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

export function validateBlueprintPages(pages: WikiPage[]): BlueprintValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const byType: Record<string, number> = {};
  const byTrack: Record<string, number> = {};
  const pagesWithoutRelations: string[] = [];
  let pagesWithRelations = 0;

  if (!Array.isArray(pages) || pages.length === 0) {
    errors.push('pages 数组不能为空');
    return {
      errors,
      warnings,
      stats: { totalPages: 0, byType, byTrack, pagesWithRelations: 0, pagesWithoutRelations },
    };
  }

  const slugSet = new Set<string>();
  const pagesBySlug = new Map<string, WikiPage>();

  for (const page of pages) {
    if (slugSet.has(page.slug)) {
      errors.push(`slug 重复: ${page.slug}`);
    }
    slugSet.add(page.slug);
    pagesBySlug.set(page.slug, page);
  }

  const relationTargets = new Map<string, Set<string>>();

  for (const page of pages) {
    const prefix = `[${page.slug || 'unknown'}]`;

    if (!page.slug || !SLUG_RE.test(page.slug)) {
      errors.push(`${prefix} slug 必须是小写英文/数字/中划线，例如 4-tcp-connection-pool`);
    }

    if (!page.file || !SAFE_FILE_RE.test(page.file) || page.file.includes('..')) {
      errors.push(`${prefix} file 必须是安全的纯文件名（如 ${page.slug}.md），不能包含路径分隔符或引号`);
    } else if (page.slug && page.file !== `${page.slug}.md`) {
      errors.push(`${prefix} file 必须等于 "${page.slug}.md"（当前为 "${page.file}"）`);
    }

    if (!page.section || /[\\/]/.test(page.section) || page.section.includes('..') || page.section.includes('"')) {
      errors.push(`${prefix} section 必须是安全的目录名（不能包含路径分隔符、.. 或引号）`);
    }

    if (page.group && (/[\\/]/.test(page.group) || page.group.includes('..') || page.group.includes('"'))) {
      errors.push(`${prefix} group 必须是安全的名称（不能包含路径分隔符、.. 或引号）`);
    }

    if (!VALID_LEVELS.includes(page.level)) {
      errors.push(`${prefix} level 必须是 Beginner/Intermediate/Advanced 之一`);
    }

    if (page.type === undefined) {
      warnings.push(`${prefix} 缺少 type（应为 ${VALID_PAGE_TYPES.join('/')}）`);
    } else if (!VALID_PAGE_TYPES.includes(page.type)) {
      errors.push(`${prefix} type 非法: ${String(page.type)}`);
    } else {
      byType[page.type] = (byType[page.type] || 0) + 1;
    }

    if (page.track === undefined) {
      warnings.push(`${prefix} 缺少 track（应为 ${VALID_TRACKS.join('/')}）`);
    } else if (!VALID_TRACKS.includes(page.track)) {
      errors.push(`${prefix} track 非法: ${String(page.track)}`);
    } else {
      byTrack[page.track] = (byTrack[page.track] || 0) + 1;
    }

    if (page.order === undefined) {
      warnings.push(`${prefix} 缺少 order（建议使用递增数字）`);
    } else if (typeof page.order !== 'number' || !Number.isFinite(page.order) || page.order < 0) {
      errors.push(`${prefix} order 必须是非负数字`);
    }

    if (!page.summary || page.summary.trim().length === 0) {
      warnings.push(`${prefix} 缺少 summary（一句话摘要）`);
    } else if (page.summary.length > 80) {
      warnings.push(`${prefix} summary 超过 80 字，建议精简`);
    }

    if (page.type === 'glossary') {
      // glossary 可以引用常量/类型定义文件，也允许只做跨页术语索引
    } else if (!page.associatedFiles || page.associatedFiles.length === 0) {
      warnings.push(`${prefix} 缺少 associatedFiles`);
    } else if (page.associatedFiles.length > 6) {
      warnings.push(`${prefix} associatedFiles 超过 6 个路径，页面可能过宽，建议拆分（可参考 audit_coverage 的 splitCandidates）`);
    }

    const targets = relationTargets.get(page.slug) ?? new Set<string>();
    for (const field of ['prerequisites', 'next', 'related'] as const) {
      const value = page[field];
      if (value === undefined) continue;
      if (!isStringArray(value)) {
        errors.push(`${prefix} ${field} 必须是字符串数组`);
        continue;
      }
      for (const targetSlug of value) {
        if (targetSlug === page.slug) {
          errors.push(`${prefix} ${field} 不能引用自身`);
        } else if (!pagesBySlug.has(targetSlug)) {
          errors.push(`${prefix} ${field} 引用了不存在的 slug: ${targetSlug}`);
        } else {
          targets.add(targetSlug);
          const otherTargets = relationTargets.get(targetSlug) ?? new Set<string>();
          otherTargets.add(page.slug);
          relationTargets.set(targetSlug, otherTargets);
        }
      }
    }
    relationTargets.set(page.slug, targets);
  }

  for (const page of pages) {
    const targets = relationTargets.get(page.slug);
    if (!targets || targets.size === 0) {
      pagesWithoutRelations.push(page.slug);
    } else {
      pagesWithRelations++;
    }
  }

  if (pagesWithoutRelations.length > 0) {
    warnings.push(`存在没有任何跨页关系的页面（prerequisites/next/related 均为空或未被引用）: ${pagesWithoutRelations.join(', ')}`);
  }

  const hasTypedPages = pages.some(page => page.type !== undefined);
  if (hasTypedPages) {
    for (const requiredType of ['overview', 'quickstart', 'architecture'] as const) {
      if (!byType[requiredType]) {
        errors.push(`目录缺少 type=${requiredType} 的页面（基础学习路径必需）`);
      }
    }
    for (const requiredSlug of ['1-project-overview', '2-quick-start', '3-core-architecture']) {
      if (!pagesBySlug.has(requiredSlug)) {
        warnings.push(`缺少推荐起步页面 slug: ${requiredSlug}`);
      }
    }
    const getStartedCount = byTrack['get-started'] || 0;
    if (getStartedCount < 3) {
      warnings.push(`get-started 路径页面偏少（当前 ${getStartedCount} 篇，建议至少 4 篇）`);
    }
    for (const page of pages) {
      if (page.track === 'get-started' && page.type === 'architecture') {
        warnings.push(`[${page.slug}] 架构页放在 get-started 路径，建议改为 deep-dive 或确认其为入门导读`);
      }
    }

    if (pages.length >= 15 && !byType['glossary']) {
      warnings.push('目录缺少 type=glossary 的术语表页面（建议为中型以上项目添加统一术语与代码符号索引）');
    }

    const sections = [...new Set(pages.map(page => page.section).filter(Boolean))];
    const overviewSections = new Set(
      pages.filter(page => page.type === 'section-overview').map(page => page.section)
    );
    if (pages.length >= 20 && sections.length >= 4) {
      if (overviewSections.size === 0) {
        warnings.push('目录缺少 type=section-overview 的章节导览页（建议为主要 section 生成导览页）');
      } else {
        const missingOverviews = sections.filter(section => !overviewSections.has(section));
        if (missingOverviews.length > 0) {
          warnings.push(`以下 section 缺少 section-overview 导览页: ${missingOverviews.join(', ')}`);
        }
      }
    }
  } else {
    warnings.push('目录尚未填写 type/track/order/summary 等学习路径元数据');
  }

  return {
    errors,
    warnings,
    stats: {
      totalPages: pages.length,
      byType,
      byTrack,
      pagesWithRelations,
      pagesWithoutRelations,
    },
  };
}
