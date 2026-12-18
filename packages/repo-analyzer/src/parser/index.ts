import Parser from 'web-tree-sitter';
import { join } from 'path';
import type { FileManifest, ParseCoverage, SymbolManifest, SymbolInfo } from '@open-zread/types';
import { logger, getProjectRoot, readTextFile } from '@open-zread/utils';
import { isLanguageSupported } from './language-map';
import { loadParsers } from './wasm-loader';
import { parseVueSfc } from './vue-handler';

const SCM_QUERIES: Record<string, string> = {
  typescript: `
    (import_statement) @import
    (export_statement) @export
    ; 只提取顶层函数声明（不含嵌套箭头函数）
    (program (function_declaration name: (identifier) @fn_name) @fn)
    (class_declaration name: (type_identifier) @class_name) @class
    (interface_declaration name: (type_identifier) @iface_name) @iface
    (method_definition name: (property_identifier) @method_name) @method
  `,
  javascript: `
    (import_statement) @import
    (export_statement) @export
    ; 只提取顶层函数声明
    (program (function_declaration name: (identifier) @fn_name) @fn)
    (class_declaration name: (identifier) @class_name) @class
    (method_definition name: (property_identifier) @method_name) @method
  `,
  go: `
    (import_declaration) @import
    (function_declaration name: (identifier) @fn_name) @fn
    (type_declaration) @type
  `,
  python: `
    (import_statement) @import
    (function_definition name: (identifier) @fn_name) @fn
    (class_definition name: (identifier) @class_name) @class
  `,
  php: `
    (namespace_use_declaration) @import
    (function_definition name: (name) @fn_name) @fn
    (class_declaration name: (name) @class_name) @class
    (method_declaration name: (name) @method_name) @method
    (interface_declaration name: (name) @iface_name) @iface
  `,
  rust: `
    (use_declaration) @import
    (function_item name: (identifier) @fn_name) @fn
    (struct_item name: (type_identifier) @struct_name) @struct
    (enum_item name: (type_identifier) @enum_name) @enum
    (trait_item name: (type_identifier) @trait_name) @trait
  `,
  java: `
    (import_declaration) @import
    (method_declaration name: (identifier) @method_name) @method
    (class_declaration name: (identifier) @class_name) @class
    (interface_declaration name: (identifier) @iface_name) @iface
  `,
  c: `
    (preproc_include) @import
    (function_definition) @fn
    (declaration declarator: (function_declarator) @fn_declarator) @decl
    (struct_specifier name: (type_identifier) @struct_name) @struct
    (enum_specifier name: (type_identifier) @enum_name) @enum
    (type_definition declarator: (type_identifier) @typedef_name) @typedef
  `,
  cpp: `
    (preproc_include) @import
    (function_definition) @fn
    (declaration declarator: (function_declarator) @fn_declarator) @decl
    (field_declaration declarator: (function_declarator) @fn_declarator) @decl
    (class_specifier name: (type_identifier) @class_name) @class
    (struct_specifier name: (type_identifier) @struct_name) @struct
    (enum_specifier name: (type_identifier) @enum_name) @enum
    (type_definition declarator: (type_identifier) @typedef_name) @typedef
  `,
  objc: `
    (preproc_include) @import
    (function_definition) @fn
    (declaration declarator: (function_declarator) @fn_declarator) @decl
    (class_interface) @class
    (class_implementation) @class
    (struct_specifier name: (type_identifier) @struct_name) @struct
    (enum_specifier name: (type_identifier) @enum_name) @enum
    (type_definition declarator: (type_identifier) @typedef_name) @typedef
  `,
  csharp: `
    (using_directive) @import
    (method_declaration name: (identifier) @method_name) @method
    (class_declaration name: (identifier) @class_name) @class
    (interface_declaration name: (identifier) @iface_name) @iface
  `,
  ruby: `
    (method name: (identifier) @method_name) @method
    (class name: (constant) @class_name) @class
    (module name: (constant) @module_name) @module
  `,
  swift: `
    (import_declaration) @import
    (function_declaration name: (simple_identifier) @fn_name) @fn
    (class_declaration name: (type_identifier) @class_name) @class
    (protocol_declaration name: (type_identifier) @iface_name) @iface
  `,
  kotlin: `
    (import_header) @import
    (function_declaration (simple_identifier) @fn_name) @fn
    (class_declaration (type_identifier) @class_name) @class
  `,
};

/**
 * Resolve function/method name from node.
 *
 * Most languages use the `name` field. C/C++ use `declarator` field on
 * function_definition instead — walk down to the inner identifier.
 */
function resolveFunctionName(node: Parser.SyntaxNode): string {
  const nameNode = node.childForFieldName('name');
  if (nameNode) return nameNode.text;

  const declarator = node.childForFieldName('declarator');
  if (declarator) {
    if (declarator.type === 'function_declarator') {
      return resolveFunctionNameFromDeclarator(declarator);
    }
    const innerDecl = declarator.childForFieldName('declarator');
    if (innerDecl) return innerDecl.text;
    if (declarator.type === 'identifier') return declarator.text;
  }

  if (node.type === 'function_declaration') {
    const identifier = node.namedChildren.find(child =>
      child.type === 'simple_identifier' || child.type === 'identifier'
    );
    if (identifier) return identifier.text;
  }

  return 'anonymous';
}

function resolveFunctionNameFromDeclarator(declarator: Parser.SyntaxNode): string {
  const inner = declarator.childForFieldName('declarator');
  if (inner) return inner.text;

  const text = declarator.text.replace(/\s+/g, ' ').trim();
  const parenIndex = text.indexOf('(');
  return parenIndex > 0 ? text.slice(0, parenIndex).trim() : 'anonymous';
}

function normalizeSignature(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function extractDeclarationSignature(node: Parser.SyntaxNode): string {
  const parent = node.parent;
  const sourceNode = parent && (parent.type === 'declaration' || parent.type === 'field_declaration')
    ? parent
    : node;
  return normalizeSignature(sourceNode.text).replace(/;\s*$/, '').trim();
}

function extractTypeDeclarationSignature(node: Parser.SyntaxNode, kind: string): string | null {
  const nameNode = node.childForFieldName('name');

  if (!nameNode) {
    const needsFallbackName = node.type === 'class_interface' ||
      node.type === 'class_implementation' ||
      node.type === 'class_declaration';
    if (!needsFallbackName) {
      if (kind !== 'typedef') return null;
    } else {
      const identifier = node.namedChildren.find(child =>
        child.type === 'identifier' || child.type === 'type_identifier' || child.type === 'simple_identifier'
      );
      return identifier ? `${kind} ${identifier.text}` : null;
    }
  }

  if (kind === 'typedef') {
    const declarator = node.childForFieldName('declarator');
    const name = declarator?.text ?? nameNode?.text;
    return name ? `typedef ${normalizeSignature(name)}` : null;
  }

  if (!nameNode) return null;

  const body = node.childForFieldName('body');
  if (!body) return null;

  return `${kind} ${normalizeSignature(nameNode.text)}`;
}

function extractFunctionSignature(node: Parser.SyntaxNode): string {
  // Try to get body via field name (universal)
  const bodyNode = node.childForFieldName('body');

  if (bodyNode) {
    // Build signature from all children except body
    // Use id comparison since childForFieldName returns new object
    const bodyId = bodyNode.id;
    const parts: string[] = [];
    for (const child of node.children) {
      if (child.id === bodyId) continue;
      parts.push(child.text);
    }
    return parts.join(' ').trim();
  }

  // Fallback: no body field found, use first line
  const firstLine = node.text.split('\n')[0].trim();
  return normalizeSignature(firstLine);
}

/**
 * Extract export signature - universal approach
 *
 * For languages with export (TS/JS), build signature without body.
 * For others, just return first line.
 */
function extractExportFromNode(node: Parser.SyntaxNode): string {
  // Check if this language has export statements (TS/JS only)
  const firstLine = node.text.split('\n')[0].trim();

  // Re-exports: export { ... } from '...'
  if (firstLine.includes(' from ')) {
    return firstLine;
  }

  // Find the declaration inside export_statement
  const decl = node.children.find(c =>
    c.type.includes('declaration') ||
    c.type === 'lexical_declaration'
  );

  if (!decl) {
    return firstLine;
  }

  // Use same logic as function signature - exclude body
  const bodyNode = decl.childForFieldName('body');
  if (bodyNode) {
    // Use id comparison since childForFieldName returns new object
    const bodyId = bodyNode.id;
    const parts: string[] = ['export'];
    for (const child of decl.children) {
      if (child.id === bodyId) continue;
      parts.push(child.text);
    }
    return parts.join(' ').trim();
  }

  // For interface/type (no body), truncate if long
  const declLine = decl.text.split('\n')[0].trim();
  return declLine.length > 100 ? declLine.slice(0, 100) + '...' : declLine;
}

function extractWithQuery(
  tree: Parser.Tree,
  language: string,
  parser: Parser
): { imports: string[]; exports: string[]; functions: Array<{ name: string; signature: string }> } {
  const queryStr = SCM_QUERIES[language];
  if (!queryStr) {
    return extractBasic(tree);
  }

  try {
    const lang = parser.getLanguage();
    const query = lang.query(queryStr);
    const matches = query.matches(tree.rootNode);

    const imports: string[] = [];
    const exports: string[] = [];
    const functions: Array<{ name: string; signature: string }> = [];
    const seenFunctions = new Set<string>();
    const addFunction = (fnName: string, signature: string): void => {
      const normalized = normalizeSignature(signature);
      const key = `${fnName}|${normalized}`;
      if (seenFunctions.has(key)) return;
      seenFunctions.add(key);
      functions.push({ name: fnName, signature: normalized });
    };

    for (const match of matches) {
      for (const capture of match.captures) {
        const node = capture.node;
        const name = capture.name;

        if (name === 'import') {
          imports.push(node.text.trim());
        } else if (name === 'export') {
          exports.push(extractExportFromNode(node));
        } else if (name === 'fn' || name === 'method') {
          addFunction(resolveFunctionName(node), extractFunctionSignature(node));
        } else if (name === 'fn_declarator') {
          addFunction(resolveFunctionNameFromDeclarator(node), extractDeclarationSignature(node));
        } else if (name === 'class' || name === 'struct' || name === 'enum' || name === 'typedef') {
          const signature = extractTypeDeclarationSignature(node, name);
          if (signature) exports.push(signature);
        }
      }
    }

    return { imports, exports, functions };
  } catch {
    logger.warn(`SCM Query failed, fallback to basic traversal: ${language}`);
    return extractBasic(tree);
  }
}

function extractBasic(tree: Parser.Tree): { imports: string[]; exports: string[]; functions: Array<{ name: string; signature: string }> } {
  const imports: string[] = [];
  const exports: string[] = [];
  const functions: Array<{ name: string; signature: string }> = [];

  for (const child of tree.rootNode.children) {
    if (child.type === 'import_statement' || child.type === 'import_declaration' || child.type === 'preproc_include') {
      imports.push(child.text.trim());
    }
    if (child.type.startsWith('export')) {
      exports.push(extractExportFromNode(child));
    }
    if (child.type === 'function_declaration' || child.type === 'function_definition') {
      const nameNode = child.childForFieldName('name');
      if (nameNode) {
        functions.push({
          name: nameNode.text,
          signature: extractFunctionSignature(child),
        });
      }
    }
  }

  return { imports, exports, functions };
}

const COMMENT_BLOCK_TYPES = new Set(['function_definition', 'method_definition', 'class_definition', 'block']);

function stripCommentDecorations(text: string): string {
  return text
    .split('\n')
    .map(line => line
      .replace(/^\s*\/\//, '')
      .replace(/^\s*\/\*+/, '')
      .replace(/^\s*\*+\/?/, '')
      .replace(/^\s*#\s?/, '')
      .replace(/\*+\/\s*$/, '')
      .trim())
    .filter(line => line.length > 0 && !/^[-=*/_`~]+$/.test(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDocstrings(tree: Parser.Tree, language: string): string[] {
  const docstrings: string[] = [];
  const addDoc = (raw: string): void => {
    const cleaned = stripCommentDecorations(raw).slice(0, 240);
    if (cleaned.length < 4) return;
    if (/^(copyright|spdx-|licensed under|all rights reserved)/i.test(cleaned)) return;
    if (docstrings.includes(cleaned)) return;
    docstrings.push(cleaned);
  };

  if (language === 'python') {
    const first = tree.rootNode.namedChildren[0];
    if (first && first.type === 'expression_statement' && first.namedChildren[0]?.type === 'string') {
      addDoc(first.namedChildren[0].text.replace(/^[rubfRUBF]*['"]{1,3}|['"]{1,3}$/g, ''));
    }
  }

  const collect = (node: Parser.SyntaxNode): void => {
    for (const child of node.children) {
      if (docstrings.length >= 3) return;
      if (child.type === 'comment') {
        addDoc(child.text);
      } else if (!COMMENT_BLOCK_TYPES.has(child.type)) {
        collect(child);
      }
    }
  };

  collect(tree.rootNode);
  return docstrings;
}

function coverageFromManifest(manifest: FileManifest): ParseCoverage {
  return {
    totalFiles: manifest.files.length,
    parsedFiles: 0,
    skippedFiles: 0,
    missingParsers: [],
    skippedByLanguage: {},
    failedFiles: [],
  };
}

async function parseFile(
  filePath: string,
  language: string,
  parsers: Map<string, Parser>
): Promise<SymbolInfo | null> {
  const projectRoot = getProjectRoot();
  const fullPath = join(projectRoot, filePath);
  const source = await readTextFile(fullPath);

  const parser = parsers.get(language);
  if (!parser) {
    return null;
  }

  if (language === 'vue') {
    const vueParser = parser;
    const tsParser = parsers.get('typescript') || parsers.get('tsx');

    const vueResult = await parseVueSfc(source, vueParser, tsParser);
    return {
      file: filePath,
      exports: vueResult.exports,
      functions: [],
      imports: vueResult.imports,
      docstrings: [],
    };
  }

  const tree = parser.parse(source);
  const { imports, exports, functions } = extractWithQuery(tree, language, parser);
  const docstrings = extractDocstrings(tree, language);

  tree.delete();

  return {
    file: filePath,
    exports,
    functions,
    imports,
    docstrings,
  };
}

export async function parseFiles(manifest: FileManifest): Promise<SymbolManifest> {
  logger.progress('Loading parsers');

  const languages = [...new Set(manifest.files.map(f => f.language))];
  const supportedLanguages = languages.filter(isLanguageSupported);

  logger.info(`Parsers to load: ${supportedLanguages.join(', ')}`);

  const parsers = await loadParsers(supportedLanguages);
  const loadedParsers = [...parsers.keys()];
  const coverage = coverageFromManifest(manifest);
  coverage.missingParsers = supportedLanguages.filter(language => !parsers.has(language));

  logger.success(`Loaded ${loadedParsers.length} parsers`);

  logger.progress('Extracting symbols');

  const symbols: SymbolInfo[] = [];
  for (const file of manifest.files) {
    if (!parsers.has(file.language)) {
      coverage.skippedFiles++;
      coverage.skippedByLanguage[file.language] = (coverage.skippedByLanguage[file.language] || 0) + 1;
      continue;
    }

    try {
      const symbolInfo = await parseFile(file.path, file.language, parsers);
      if (symbolInfo) {
        symbols.push(symbolInfo);
        coverage.parsedFiles++;
      } else {
        coverage.skippedFiles++;
        coverage.skippedByLanguage[file.language] = (coverage.skippedByLanguage[file.language] || 0) + 1;
      }
    } catch {
      logger.warn(`Parse failed: ${file.path}`);
      coverage.skippedFiles++;
      coverage.skippedByLanguage[file.language] = (coverage.skippedByLanguage[file.language] || 0) + 1;
      if (coverage.failedFiles.length < 20) coverage.failedFiles.push(file.path);
    }
  }

  if (coverage.skippedFiles > 0) {
    const byLanguage = Object.entries(coverage.skippedByLanguage)
      .map(([language, count]) => `${language}=${count}`)
      .join(', ');
    logger.warn(
      `Parsed ${coverage.parsedFiles}/${coverage.totalFiles} files; skipped ${coverage.skippedFiles} (${byLanguage})`
    );
    if (coverage.missingParsers.length > 0) {
      logger.warn(`Missing parsers: ${coverage.missingParsers.join(', ')}`);
    }
  }

  logger.success(`Extracted symbols from ${symbols.length} files`);

  return {
    symbols,
    loadedParsers,
    coverage,
  };
}

export * from './wasm-loader';
export * from './language-map';
export * from './vue-handler';
