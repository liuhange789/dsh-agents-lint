import path from 'node:path'
import { existsSync, writeFileSync } from 'node:fs'
import { createLogger, registerCommand, registerTool, workspacePath } from './kit/host.js'
import { STARTER, compactAgents, formatCompact, formatLint, lintAgents, readText, resolveAgentFiles, writeCompacted } from './core/agents.js'

export const name = 'dsh-agents-lint'
export const inject = ['tools', 'commands']

const cwdOf = (exec) => exec?.agent?.workspace?.path ?? exec?.agent?.cwd ?? exec?.cwd ?? process.cwd()
const NO_FILE = 'No AGENTS.md found. Run /agents-lint init to create a starter.'

function lintFiles(cwd, paths) {
  const files = resolveAgentFiles(cwd, paths)
  if (!files.length) return NO_FILE
  return files.map((f) => formatLint(path.relative(cwd, f).split(path.sep).join('/'), lintAgents(readText(f), { cwd }))).join('\n\n')
}

function compactOne(cwd, target) {
  const files = resolveAgentFiles(cwd, target ? [target] : undefined)
  if (!files.length) return NO_FILE
  const file = files[0]
  const res = compactAgents(readText(file), 0.3)
  return formatCompact(path.relative(cwd, file).split(path.sep).join('/'), res)
}

export function apply(ctx) {
  const log = createLogger(ctx, name)
  const disposers = []

  disposers.push(
    registerTool(ctx, {
      name: 'agents_lint',
      description:
        'Lint AGENTS.md / CLAUDE.md: char count, token estimate, rule count, issues (tabs vs spaces conflict, dead file references, vague rules, duplicate rules, longer than 200 lines) and a 0–100 score. Read-only.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          paths: { type: 'array', items: { type: 'string' }, description: 'Files to lint, default AGENTS.md and CLAUDE.md in the workspace' },
          locale: { type: 'string', enum: ['en', 'zh'], description: 'Report language (default en)' },
        },
      },
      async execute(args, exec) {
        const cwd = cwdOf(exec)
        log.info('agents_lint')
        return lintFiles(cwd, args.paths)
      },
    }),
  )

  disposers.push(
    registerTool(ctx, {
      name: 'agents_compact',
      description:
        'Produce a compacted AGENTS.md: removes duplicate rules, filler phrases and blank lines, then verifies that 100% of unique rules are retained. Preview only — use agents_fix or /agents-compact --write to save.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', description: 'Target file (default AGENTS.md)' },
          target_reduction: { type: 'number', description: 'Desired size reduction 0–1 (default 0.3)' },
        },
      },
      async execute(args, exec) {
        return compactOne(cwdOf(exec), args.path)
      },
    }),
  )

  disposers.push(
    registerTool(ctx, {
      name: 'agents_fix',
      description:
        'Write the compacted AGENTS.md back to disk. Requires apply:true. Writes a .bak backup of the original first and refuses to write if any unique rule would be lost.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['apply'],
        properties: {
          path: { type: 'string', description: 'Target file (default AGENTS.md)' },
          apply: { type: 'boolean', description: 'Must be true to write' },
        },
      },
      async execute(args, exec) {
        const cwd = cwdOf(exec)
        const files = resolveAgentFiles(cwd, args.path ? [args.path] : undefined)
        if (!files.length) return NO_FILE
        if (args.apply !== true) {
          return `Preview only (apply:false). Pass apply:true to write ${path.basename(files[0])}.\n\n${compactOne(cwd, args.path)}`
        }
        const file = files[0]
        const before = readText(file)
        const res = compactAgents(before, 0.3)
        if (res.retention < 1) throw new Error(`Refusing to write: ${res.missingRules.length} unique rule(s) would be lost.`)
        if (res.after.chars >= res.before.chars) return `${path.basename(file)} is already compact — nothing to write.`
        const backup = writeCompacted(file, res.text)
        return `Wrote ${path.basename(file)}: ${res.before.chars} → ${res.after.chars} chars (−${(res.reduction * 100).toFixed(1)}%), ${res.before.uniqueRules}/${res.before.uniqueRules} unique rules kept. Backup: ${path.basename(backup)}`
      },
    }),
  )

  disposers.push(
    registerCommand(ctx, {
      name: 'agents-lint',
      description: 'Lint AGENTS.md / CLAUDE.md. /agents-lint [path] — or /agents-lint init to create a starter AGENTS.md.',
      input: '[path|init]',
      handler: async (raw, invocation) => {
        const cwd = workspacePath(invocation)
        const arg = String(raw ?? '').trim()
        if (arg === 'init') {
          const file = path.join(cwd, 'AGENTS.md')
          if (existsSync(file)) return 'AGENTS.md already exists — run /agents-lint to inspect it.'
          writeFileSync(file, STARTER, 'utf8')
          return 'Created AGENTS.md starter. Run /agents-lint to check the score.'
        }
        return lintFiles(cwd, arg ? [arg] : undefined)
      },
    }),
  )

  disposers.push(
    registerCommand(ctx, {
      name: 'agents-compact',
      description: 'Show a compacted AGENTS.md that keeps every unique rule. Add --write to save it (backup: .bak). /agents-compact [path] [--write]',
      input: '[path] [--write]',
      handler: async (raw, invocation) => {
        const cwd = workspacePath(invocation)
        const parts = String(raw ?? '').split(/\s+/).filter(Boolean)
        const write = parts.includes('--write')
        const target = parts.find((p) => !p.startsWith('--'))
        const files = resolveAgentFiles(cwd, target ? [target] : undefined)
        if (!files.length) return NO_FILE
        if (!write) return compactOne(cwd, target)
        const file = files[0]
        const res = compactAgents(readText(file), 0.3)
        if (res.retention < 1) return `Refused: ${res.missingRules.length} unique rule(s) would be lost.`
        if (res.after.chars >= res.before.chars) return `${path.basename(file)} is already compact — nothing to write.`
        writeCompacted(file, res.text)
        return `Wrote ${path.basename(file)}: ${res.before.chars} → ${res.after.chars} chars (−${(res.reduction * 100).toFixed(1)}%), all ${res.before.uniqueRules} unique rules kept. Backup: ${path.basename(file)}.bak`
      },
    }),
  )

  return () => {
    for (const dispose of disposers) {
      try { dispose?.() } catch { /* best effort */ }
    }
  }
}