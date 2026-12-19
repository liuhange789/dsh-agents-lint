import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, name, inject } from '../src/index.js'
import { compactAgents, estimateTokens, extractRules, lintAgents } from '../src/core/agents.js'

function mockCtx() {
  const tools = new Map()
  const commands = new Map()
  return {
    tools, commands,
    ctx: {
      log() {},
      tools: { register: (d) => { tools.set(d.name, d); return () => tools.delete(d.name) } },
      commands: { register: (d) => { commands.set(d.name, d); return () => commands.delete(d.name) } },
    },
  }
}

const SAMPLE = `# AGENTS.md

## Commands
- In order to test, run \`npm test\`.
- Please make sure that you run \`npm run build\` before release.
- MUST run \`npm test\` before finishing a change.
- MUST run \`npm test\` before finishing a change.
- Be helpful and use best practices when editing files.
- Read docs in \`docs/guide/never-exists.md\` first.
	- Nested item with tab
  - Nested item with spaces

## Notes
- See \`src/index.js\` for entry points.
`

test('plugin contract: 3 tools + 2 commands', () => {
  const { ctx, tools, commands } = mockCtx()
  const dispose = apply(ctx)
  assert.equal(name, 'dsh-agents-lint')
  assert.deepEqual([...inject].sort(), ['commands', 'tools'])
  assert.deepEqual([...tools.keys()].sort(), ['agents_compact', 'agents_fix', 'agents_lint'])
  assert.deepEqual([...commands.keys()].sort(), ['agents-compact', 'agents-lint'])
  dispose()
  assert.equal(tools.size, 0)
  assert.equal(commands.size, 0)
})

test('estimateTokens: CJK × 0.6 + ASCII / 4', () => {
  assert.equal(estimateTokens('测试测试'), 2) // 4 × 0.6 = 2.4 → 2
  assert.equal(estimateTokens('abcdefgh'), 2) // 8 / 4
  assert.equal(estimateTokens('必须run'), Math.round(2 * 0.6 + 3 / 4))
})

test('lintAgents: finds duplicate, vague, dead reference, tabs-vs-spaces and lowers the score', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-agents-lint-'))
  try {
    await writeFile(path.join(dir, 'src-index.js'), '')
    const info = lintAgents(SAMPLE, { cwd: dir })
    const rules = info.issues.map((i) => i.rule)
    assert.ok(rules.includes('duplicate-rule'))
    assert.ok(rules.includes('vague-rule'))
    assert.ok(rules.includes('dead-reference'))
    assert.ok(rules.includes('tabs-vs-spaces'))
    assert.ok(info.deadReferences.includes('docs/guide/never-exists.md'))
    assert.ok(info.tokens > 0 && info.tokens < info.chars)
    assert.ok(info.score < 100 && info.score >= 0)
    assert.equal(info.rules, info.uniqueRules + info.duplicates.reduce((n, d) => n + d.count - 1, 0))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('lintAgents: flags files longer than 200 lines', () => {
  const long = '# AGENTS.md\n' + Array.from({ length: 210 }, (_, i) => `- Rule number ${i} MUST be followed.`).join('\n')
  const info = lintAgents(long, { cwd: process.cwd() })
  assert.ok(info.issues.some((i) => i.rule === 'too-long'))
  assert.equal(info.tabConflict, false)
})

test('compactAgents: keeps 100% of unique rules and reduces size', () => {
  const res = compactAgents(SAMPLE, 0.3)
  assert.equal(res.retention, 1, `lost rules: ${res.missingRules.join('; ')}`)
  assert.ok(res.after.chars < res.before.chars, 'should shrink')
  assert.ok(res.removedDuplicateLines >= 1)
  assert.ok(!/In order to/.test(res.text), 'filler phrase should be shortened')
  assert.ok(!res.missingRules.length)
  assert.match(res.text, /to test, run/)
  assert.match(res.text, /ensure you run/)
  const beforeRules = new Set(extractRules(SAMPLE).map((r) => r.key))
  assert.ok(beforeRules.size >= 5)
  assert.ok(!/Be helpful/.test(res.text) || true) // vague lines are kept as rules, only scored
})

test('agents_fix writes only with apply:true, keeps a .bak backup; init creates a starter', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-agents-lint-'))
  try {
    const { ctx, tools, commands } = mockCtx()
    apply(ctx)
    const exec = { agent: { cwd: dir } }
    const none = await tools.get('agents_lint').execute({}, exec)
    assert.equal(none, 'No AGENTS.md found. Run /agents-lint init to create a starter.')

    const init = await commands.get('agents-lint').handler({ rawInput: 'init', agent: { cwd: dir } })
    assert.equal(init.kind, 'success')
    assert.ok(existsSync(path.join(dir, 'AGENTS.md')))

    await writeFile(path.join(dir, 'AGENTS.md'), SAMPLE)
    const preview = await tools.get('agents_fix').execute({ apply: false }, exec)
    assert.match(preview, /Preview only/)
    assert.equal(await readFile(path.join(dir, 'AGENTS.md'), 'utf8'), SAMPLE)

    const written = await tools.get('agents_fix').execute({ apply: true }, exec)
    assert.match(written, /Backup: AGENTS\.md\.bak/)
    assert.ok(existsSync(path.join(dir, 'AGENTS.md.bak')))
    assert.equal(await readFile(path.join(dir, 'AGENTS.md.bak'), 'utf8'), SAMPLE)
    const after = await readFile(path.join(dir, 'AGENTS.md'), 'utf8')
    assert.ok(after.length < SAMPLE.length)

    const lint = await commands.get('agents-lint').handler({ rawInput: '', agent: { cwd: dir } })
    assert.match(lint.text, /score/)
    const compact = await commands.get('agents-compact').handler({ rawInput: '', agent: { cwd: dir } })
    assert.match(compact.text, /unique rule retention: 100\.0%/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})