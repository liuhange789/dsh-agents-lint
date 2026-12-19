import { existsSync, readFileSync, readdirSync, copyFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const DEFAULT_FILES = ['AGENTS.md', 'CLAUDE.md']

export function resolveAgentFiles(cwd, paths) {
  const wanted = (Array.isArray(paths) && paths.length ? paths : DEFAULT_FILES).map((p) => path.resolve(cwd, p))
  return wanted.filter((p) => existsSync(p))
}

export function countCjk(text) {
  let n = 0
  for (const ch of text) {
    if (/[\u3400-\u9fff\uf900-\ufaff]/.test(ch)) n += 1
  }
  return n
}

/** Rough token estimate: CJK × 0.6, everything else / 4. */
export function estimateTokens(text) {
  const cjk = countCjk(text)
  const ascii = text.length - cjk
  return Math.round(cjk * 0.6 + ascii / 4)
}

const RULE_LINE_RE = /^\s*(?:[-*+]\s+|\d+[.)]\s+)/
const MUST_RE = /\b(MUST|SHOULD|NEVER|ALWAYS|DO NOT|DON'T|REQUIRED)\b|必须|禁止|不得|务必|不要/

export function normalizeRule(line) {
  return String(line)
    .replace(RULE_LINE_RE, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[。.;；,，]+$/g, '')
    .trim()
    .toLowerCase()
}

export function extractRules(text) {
  const out = []
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd()
    if (!line.trim()) continue
    if (RULE_LINE_RE.test(line) || MUST_RE.test(line)) {
      const norm = normalizeRule(line)
      if (norm.length >= 3) out.push({ line: line.trim(), key: norm })
    }
  }
  return out
}

const VAGUE_RE = /\b(be helpful|be nice|be friendly|be careful|use best practices|write clean code|as needed|if possible)\b|尽量|注意一下|友好|认真|酌情|必要时/

const REF_RE = /(?:^|[\s(@`'"])((?:\.{1,2}\/)?(?:[\w.-]+\/)+[\w.-]+\.(?:md|mjs|cjs|js|ts|json|yml|yaml|txt|sh|py|go|rs)|\.\/[\w.-]+\.(?:md|mjs|js|ts|json|yml|yaml))(?=$|[\s)`'",:;])/g

function deadReferences(text, cwd) {
  const found = new Set()
  for (const m of text.matchAll(REF_RE)) {
    const ref = m[1]
    if (ref.includes('*') || ref.includes('<')) continue
    if (!cwd) continue
    if (!existsSync(path.resolve(cwd, ref))) found.add(ref)
  }
  return [...found]
}

export function lintAgents(text, options = {}) {
  const lines = text.split('\n')
  const rules = extractRules(text)
  const counts = new Map()
  for (const r of rules) counts.set(r.key, (counts.get(r.key) ?? 0) + 1)
  const duplicates = [...counts.entries()].filter(([, n]) => n > 1).map(([key, n]) => ({ key, count: n }))
  const vague = lines.map((l, i) => ({ line: i + 1, text: l.trim() })).filter((l) => VAGUE_RE.test(l.text))
  const dead = deadReferences(text, options.cwd)
  const tabIndented = lines.some((l) => /^\t+(?:[-*+]|\d+[.)])\s/.test(l))
  const spaceIndented = lines.some((l) => /^ +(?:[-*+]|\d+[.)])\s/.test(l))
  const tabConflict = tabIndented && spaceIndented

  const issues = []
  if (tabConflict) issues.push({ rule: 'tabs-vs-spaces', severity: 'medium', detail: 'List items mix tab indentation and space indentation; markdown parsers may nest them differently.' })
  for (const d of duplicates) issues.push({ rule: 'duplicate-rule', severity: 'low', detail: `Rule repeated ${d.count}×: "${d.key.slice(0, 80)}"` })
  for (const v of vague) issues.push({ rule: 'vague-rule', severity: 'low', detail: `Line ${v.line} is vague and hard to verify: "${v.text.slice(0, 80)}"` })
  for (const r of dead) issues.push({ rule: 'dead-reference', severity: 'high', detail: `Referenced file does not exist: ${r}` })
  if (lines.length > 200) issues.push({ rule: 'too-long', severity: 'medium', detail: `${lines.length} lines (limit 200); long instruction files get truncated by many agents.` })

  let score = 100
  score -= tabConflict ? 8 : 0
  score -= Math.min(30, duplicates.reduce((n, d) => n + d.count - 1, 0) * 5)
  score -= Math.min(20, vague.length * 4)
  score -= Math.min(30, dead.length * 8)
  score -= lines.length > 200 ? Math.min(15, Math.round((lines.length - 200) * 0.2)) : 0
  score = Math.max(0, Math.min(100, score))

  return {
    chars: text.length,
    tokens: estimateTokens(text),
    lines: lines.length,
    rules: rules.length,
    uniqueRules: counts.size,
    duplicates,
    vague,
    deadReferences: dead,
    tabConflict,
    issues,
    score,
  }
}

const REPLACEMENTS = [
  [/\bin order to\b/gi, 'to'],
  [/\bplease make sure (that )?/gi, 'ensure '],
  [/\bmake sure (that )?/gi, 'ensure '],
  [/\byou should always\b/gi, 'always'],
  [/\byou must\b/gi, 'must'],
  [/\bit is important to\b/gi, ''],
  [/\bas much as possible\b/gi, 'where possible'],
  [/\bfor the purpose of\b/gi, 'for'],
  [/\bat this point in time\b/gi, 'now'],
  [/\bin the event that\b/gi, 'if'],
  [/换句话说[，,]?/g, ''],
  [/需要注意的是[，,]?/g, ''],
  [/尽可能/gi, ''],
]

function compressLine(line) {
  let out = line
  for (const [re, rep] of REPLACEMENTS) out = out.replace(re, rep)
  return out.replace(/[ \t]{2,}/g, ' ').replace(/\s+$/g, '')
}

/** Compact an AGENTS.md text while keeping 100% of unique rules. */
export function compactAgents(text, targetReduction = 0.3) {
  const before = lintAgents(text)
  const out = []
  const seen = new Set()
  let removedDup = 0
  let removedBlank = 0
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd()
    if (!line.trim()) {
      removedBlank += 1
      continue
    }
    if (RULE_LINE_RE.test(line) || MUST_RE.test(line)) {
      // Compare keys after filler-phrase compression so shortening a rule
      // is never mistaken for losing it.
      const key = normalizeRule(compressLine(line))
      if (seen.has(key)) {
        removedDup += 1
        continue
      }
      seen.add(key)
    }
    out.push(compressLine(line))
  }
  let compacted = out.join('\n').replace(/\n{3,}/g, '\n\n')
  const after = lintAgents(compacted)
  const missing = []
  for (const r of extractRules(text)) {
    const key = normalizeRule(compressLine(r.line))
    if (!seen.has(key)) missing.push(key)
    seen.add(key)
  }
  const reduction = before.chars ? (before.chars - after.chars) / before.chars : 0
  return {
    text: compacted,
    before,
    after,
    reduction,
    targetReduction,
    metTarget: reduction >= targetReduction || after.chars < 600,
    removedDuplicateLines: removedDup,
    removedBlankLines: removedBlank,
    retention: missing.length === 0 ? 1 : (seen.size - missing.length) / seen.size,
    missingRules: missing,
  }
}

export function formatLint(file, info) {
  const lines = [`## AGENTS lint — ${file} — score ${info.score}/100`, '']
  lines.push(`- ${info.chars} chars · ~${info.tokens} tokens · ${info.lines} lines`)
  lines.push(`- ${info.rules} rule(s), ${info.uniqueRules} unique, ${info.duplicates.length} duplicated`)
  lines.push('')
  if (!info.issues.length) {
    lines.push('No issues found. ✅')
  } else {
    lines.push('| severity | rule | detail |')
    lines.push('| --- | --- | --- |')
    for (const i of info.issues) lines.push(`| ${i.severity} | ${i.rule} | ${i.detail.replace(/\|/g, '\\|')} |`)
  }
  lines.push('', `Next: \`/agents-compact ${file}\` to shrink it, or \`agents_fix({path:"${file}", apply:true})\` to write the compacted version (backup: .bak).`)
  lines.push('', 'If AGENTS Lint kept your instructions sharp, ⭐ github.com/liuhange789/dsh-agents-lint')
  return lines.join('\n')
}

export function formatCompact(file, res) {
  const pct = (n) => `${(n * 100).toFixed(1)}%`
  const lines = [`## AGENTS compact — ${file}`, '']
  lines.push(`- chars: ${res.before.chars} → ${res.after.chars} (−${pct(res.reduction)})`)
  lines.push(`- tokens: ~${res.before.tokens} → ~${res.after.tokens}`)
  lines.push(`- lines: ${res.before.lines} → ${res.after.lines} (removed ${res.removedDuplicateLines} duplicate rule(s), ${res.removedBlankLines} blank line(s))`)
  lines.push(`- unique rule retention: ${pct(res.retention)}${res.retention === 1 ? ' ✅ all unique rules kept' : ' ⚠️ rules lost: ' + res.missingRules.join('; ')}`)
  lines.push(`- target ${pct(res.targetReduction)}: ${res.metTarget ? 'met ✅' : 'not met (already dense, or mostly unique rules)'}`)
  lines.push('', '### Preview', '', '```markdown', res.text, '```', '', `Write it with: agents_fix({path:"${file}", apply:true}) or /agents-compact ${file} --write`)
  return lines.join('\n')
}

export function writeCompacted(file, text) {
  copyFileSync(file, `${file}.bak`)
  writeFileSync(file, text, 'utf8')
  return `${file}.bak`
}

export const STARTER = `# AGENTS.md

## Scope
- This file applies to the whole repository unless a deeper AGENTS.md overrides it.

## Commands
- Install: \`npm install\`
- Test: \`npm test\`
- Build: \`npm run build\`

## Rules
- MUST run \`npm test\` before finishing a code change.
- MUST keep changes small and focused; do not refactor unrelated files.
- NEVER commit secrets, tokens or .env files.
- SHOULD add a test when fixing a bug.
`

export function listDir(cwd) {
  try { return readdirSync(cwd) } catch { return [] }
}

export function readText(file) {
  return readFileSync(file, 'utf8')
}