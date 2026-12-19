# dsh-agents-lint AGENTS 体检

**让 AGENTS.md / CLAUDE.md 更短、更准、不撒谎——而且一条规则都不丢。**

每个 agent 都会读你的指令文件。文件一旦超过 200 行、重复啰嗦、还引用着一年前删掉的文件，agent 就会悄悄变笨。AGENTS 体检给文件打分、逐条说明问题，并给出压缩稿，保证**唯一规则 100% 保留**。

- **零配置、零 API Key。** 纯本地解析，离线可用。
- **0–100 分。** 重复规则、空话、失效引用、tab/空格混用、超长都会扣分。
- **写入安全。** `agents_fix` 必须 `apply:true`，先写 `.bak`，任何唯一规则会丢失就拒绝写入。

## 安装

```bash
dsh plugin --profile web add dsh-agents-lint
```

## 检查项

| 检查 | 扣分 | 含义 |
| --- | --- | --- |
| `dead-reference` | high | 引用的路径（如 `docs/guide.md`）在工作区不存在 |
| `duplicate-rule` | low × 次数 | 同一条规则出现多次（归一化比较） |
| `vague-rule` | low | “be helpful”“use best practices”“尽量”“注意一下”——无法验证 |
| `tabs-vs-spaces` | medium | 列表项混用 tab 与空格缩进 |
| `too-long` | medium | 超过 200 行 |

统计：字符数、token 估算（中文 × 0.6 + 其他字符 / 4）、行数、规则条数与唯一规则数。

## 工具

| 工具 | 输入 | 输出 |
| --- | --- | --- |
| `agents_lint` | `paths?[]`、`locale?` | AGENTS.md / CLAUDE.md 的评分、统计与问题表 |
| `agents_compact` | `path?`、`target_reduction?` | 压缩预览 + 前后字符数、token、规则保留率 |
| `agents_fix` | `path?`、`apply` | `apply:true` 时写入压缩稿并先备份 `.bak` |

## 命令

```
/agents-lint
/agents-lint docs/AGENTS.md
/agents-lint init
/agents-compact
/agents-compact AGENTS.md --write
```

还没有文件？`/agents-lint init` 会创建一份起步 `AGENTS.md`。

## 安全说明

- 写入必须 `apply:true` / `--write`；原文件保存为 `*.bak`。
- 压缩经过校验：压缩前后的唯一规则集合必须完全覆盖，否则不写。
- 零依赖、不联网、无遥测。

如果它让你的指令更锋利，⭐ [github.com/liuhange789/dsh-agents-lint](https://github.com/liuhange789/dsh-agents-lint)

MIT © liuhange