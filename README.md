# dsh-agents-lint

**Keep AGENTS.md / CLAUDE.md short, sharp and honest — without losing a single rule.**

Every agent reads your instruction file. When it bloats past 200 lines, repeats itself or points to files that were deleted a year ago, the agent quietly gets worse. AGENTS Lint scores the file, explains every problem, and proposes a compacted version that keeps **100% of your unique rules**.

- **No config, no API key.** Pure local parsing, offline.
- **0–100 score.** Duplicates, vague rules, dead references, tabs-vs-spaces conflicts and length all cost points.
- **Safe writes.** `agents_fix` needs `apply:true`, writes a `.bak` first, and refuses to write if any unique rule would be lost.

## Install

```bash
dsh plugin --profile web add dsh-agents-lint
```

## What it checks

| Check | Cost | Meaning |
| --- | --- | --- |
| `dead-reference` | high | A referenced path (e.g. `docs/guide.md`) does not exist in the workspace |
| `duplicate-rule` | low × repeats | The same rule appears more than once (normalized comparison) |
| `vague-rule` | low | "be helpful", "use best practices", "尽量", "注意一下" — impossible to verify |
| `tabs-vs-spaces` | medium | List items mix tab and space indentation |
| `too-long` | medium | More than 200 lines |

Stats: characters, estimated tokens (CJK × 0.6 + other chars / 4), lines, rule count vs unique rules.

## Tools

| Tool | Input | Output |
| --- | --- | --- |
| `agents_lint` | `paths?[]`, `locale?` | Score, stats and issue table for AGENTS.md / CLAUDE.md |
| `agents_compact` | `path?`, `target_reduction?` | Compacted preview + before/after chars, tokens, retention % |
| `agents_fix` | `path?`, `apply` | Writes compacted file with `.bak` backup; requires `apply:true` |

## Commands

```
/agents-lint
/agents-lint docs/AGENTS.md
/agents-lint init
/agents-compact
/agents-compact AGENTS.md --write
```

No file yet? `/agents-lint init` creates a starter `AGENTS.md`.

## Safety

- Writing requires `apply:true` / `--write`; original saved as `*.bak`.
- Compaction is verified: unique rule keys before ⊆ after, otherwise nothing is written.
- Zero dependencies, no network, no telemetry.

If AGENTS Lint kept your instructions sharp, ⭐ [github.com/liuhange789/dsh-agents-lint](https://github.com/liuhange789/dsh-agents-lint)

MIT © liuhange