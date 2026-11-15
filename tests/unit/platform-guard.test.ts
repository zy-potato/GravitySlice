/**
 * 平台无关守卫（CLAUDE.md「为以后上线 App 留好路」）：
 * src/data、src/lib、src/demo 不得引用 React / DOM / window；浏览器能力只允许出现在适配文件
 * src/lib/geolocation.ts（src/app/storage.ts 在 src/app 下，不在扫描范围）。
 *
 * 用 TypeScript AST 扫描标识符与 import 来源，注释与字符串里的同名词不算违规。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const SCAN_DIRS = ['src/data', 'src/lib', 'src/demo']
const ADAPTERS = new Set(['src/lib/geolocation.ts'])

const FORBIDDEN_IDENTIFIERS = new Set([
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'location',
  'history',
])
const FORBIDDEN_MODULES = /^(react|react-dom|react-router-dom|motion|sonner|vaul|lucide-react)(\/|$)/

function listSources(dir: string): string[] {
  const abs = path.join(ROOT, dir)
  const out: string[] = []
  for (const name of readdirSync(abs)) {
    const full = path.join(abs, name)
    if (statSync(full).isDirectory()) out.push(...listSources(path.join(dir, name)))
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(name) && !/\.test\./.test(name)) out.push(path.join(dir, name))
  }
  return out
}

interface Violation {
  file: string
  line: number
  text: string
}

function scan(file: string): Violation[] {
  const text = readFileSync(path.join(ROOT, file), 'utf8')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const violations: Violation[] = []
  const at = (node: ts.Node, what: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
    violations.push({ file, line: line + 1, text: what })
  }
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      FORBIDDEN_MODULES.test(node.moduleSpecifier.text)
    ) {
      at(node, `import '${node.moduleSpecifier.text}'`)
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0]) &&
      FORBIDDEN_MODULES.test(node.arguments[0].text)
    ) {
      at(node, `import('${node.arguments[0].text}')`)
    }
    // 对象属性名（如 { location: ... }）、属性访问的右侧（如 foo.location）不算全局引用
    if (ts.isIdentifier(node) && FORBIDDEN_IDENTIFIERS.has(node.text)) {
      const parent = node.parent
      const isMemberName = ts.isPropertyAccessExpression(parent) && parent.name === node
      const isPropertyKey =
        (ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent) || ts.isPropertyDeclaration(parent)) &&
        parent.name === node
      if (!isMemberName && !isPropertyKey) at(node, node.text)
    }
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) at(node, 'JSX')
    ts.forEachChild(node, visit)
  }
  visit(source)
  return violations
}

describe('平台无关守卫：src/data、src/lib、src/demo', () => {
  const files = SCAN_DIRS.flatMap(listSources)

  it('扫描范围非空，且包含适配文件', () => {
    expect(files.length).toBeGreaterThan(5)
    expect(files).toContain('src/lib/geolocation.ts')
    // M3.5-1：演示帖与素材清单也在守卫范围内
    expect(files).toContain('src/demo/posts.ts')
    expect(files).toContain('src/demo/post-media.ts')
  })

  it('除 src/lib/geolocation.ts 外不引用 react / window / document / navigator / localStorage 等', () => {
    const violations = files.filter((f) => !ADAPTERS.has(f)).flatMap(scan)
    expect(violations, violations.map((v) => `${v.file}:${v.line} ${v.text}`).join('\n')).toEqual([])
  })

  it('没有 .tsx 文件（不含 JSX）', () => {
    expect(files.filter((f) => f.endsWith('.tsx'))).toEqual([])
  })

  it('适配文件 geolocation.ts 自身也不引用 React', () => {
    const v = scan('src/lib/geolocation.ts').filter((x) => x.text.startsWith('import') || x.text === 'JSX')
    expect(v).toEqual([])
  })

  it('守卫自检：能识别违规写法、放过注释与字符串', () => {
    const probe = (code: string) => {
      const source = ts.createSourceFile('probe.ts', code, ts.ScriptTarget.Latest, true)
      const hits: string[] = []
      const visit = (node: ts.Node): void => {
        if (ts.isIdentifier(node) && FORBIDDEN_IDENTIFIERS.has(node.text)) {
          const parent = node.parent
          if (!(ts.isPropertyAccessExpression(parent) && parent.name === node)) hits.push(node.text)
        }
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          if (FORBIDDEN_MODULES.test(node.moduleSpecifier.text)) hits.push('import')
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
      return hits
    }
    expect(probe(`const x = window.innerWidth`)).toEqual(['window'])
    expect(probe(`import { useState } from 'react'`)).toEqual(['import'])
    expect(probe(`localStorage.getItem('a')`)).toEqual(['localStorage'])
    expect(probe(`// 存 localStorage\nconst s = 'window document'`)).toEqual([])
    expect(probe(`const a = foo.document`)).toEqual([])
  })
})
