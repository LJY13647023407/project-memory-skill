# Project Memory

为 Claude Code 项目保存可阅读、可版本控制的跨会话记忆。重要约定、决策原因与当前进度分别放进仓库文档，新会话可以核对并继续工作。

这是一个项目级 Skill，附带可选的本地提醒钩子，不是独立聊天服务，也不是 GitHub Actions。代码不调用模型 API，不需要 API Key，没有第三方运行时依赖。

## 工作方式

| 文件 | 记录内容 |
| --- | --- |
| `CLAUDE.md` | 稳定约定与记忆文档入口 |
| `docs/项目决策.md` | 已确认的重要决定、原因与适用范围 |
| `docs/工作摘要.md` | 当前目标、完成情况、验证结果、待办及下一步 |
| `docs/协作偏好.md` | 用户明确表达、可在项目共享的长期协作要求 |
| `docs/易错经验.md` | 项目错误的适用条件、已验证原因和下次预防检查 |
| 宿主的本机专用记忆 | 个人习惯、私人信息和本机环境经验，不随项目发布 |

Skill 指导主会话读取和整理这些文档。可选钩子在 `SessionStart` 时注入读取提醒，在 `Stop` 时检查本轮的修改与记忆请求，需要时提醒主会话补记一次。摘要由主会话结合上下文生成，钩子脚本本身不写摘要。

没有新信息时不写；记录以当前代码为准；旧待办不构成新的操作授权。现有人工记录和其他未完成任务应保留。

## 环境要求

- 支持项目 Skills 的 Claude Code，或实现兼容技能发现机制的宿主。
- 完整安装及命令钩子需要 Node.js 18 或更高版本，且 `node` 在 PATH 中。
- 钩子命令使用 Bash 的 `$CLAUDE_PROJECT_DIR` 变量；Windows 使用 Git Bash。其他 shell 或第三方宿主需要适配命令并验证。
- 第三方宿主必须转发 `SessionStart` / `Stop` 事件以及兼容的会话 JSONL，钩子才能生效。

## 安装

将本仓库克隆或下载到本地：

```sh
git clone https://github.com/LJY13647023407/project-memory-skill.git
cd project-memory-skill
```

以下安装命令从本仓库根目录执行，目标项目目录需要已存在。

### 完整安装：Skill、提醒钩子与文档

先预览：

```sh
node install.cjs --target "/path/to/your-project"
```

确认输出的文件列表后安装：

```sh
node install.cjs --target "/path/to/your-project" --apply
```

Windows 示例：

```sh
node install.cjs --target "C:/projects/my-project"
node install.cjs --target "C:/projects/my-project" --apply
```

安装脚本的行为：

- 复制 Skill 和钩子到目标项目的 `.claude/`。
- 合并 `.claude/settings.json` 的两个事件钩子，保留原有权限、钩子和其他配置。
- 在 `CLAUDE.md` 中追加带标记的入口说明，保留原文。已存在相同入口时不重复添加。
- 只在缺失时创建四份记忆文档，保留已有决策、摘要、偏好和经验。
- 对不同内容的已有 Skill 或脚本报冲突，整次安装在写入前停止，需人工比较合并。不提供强制覆盖参数。
- 支持重复运行；已安装且内容一致时不写入。
- 不修改全局配置、不改 Git 忽略规则、不提交、不上传文件。

安装后重新开始目标项目的会话。输入 `/project-memory` 检查能否调用，在 `/hooks` 中查看 `SessionStart` 和 `Stop`。仅完成文件安装不代表实际生命周期事件已验证。

### 最小安装：仅 Skill

将 `skills/project-memory/` 整个目录复制到：

```text
目标项目/.claude/skills/project-memory/
```

将 `templates/CLAUDE.snippet.md` 的内容合并进目标项目的 `CLAUDE.md`；根据需要将四份记忆模板复制到 `docs/`，不要覆盖已有文档。

此方式没有生命周期钩子，由主会话按 Skill 与 `CLAUDE.md` 的约定维护，也可手动输入 `/project-memory`。Skill 中对 `.claude/settings.json` 的说明仅适用于已配置的完整安装。

### Git 忽略规则

一些项目忽略整个 `.claude/`。想让安装结果随目标仓库共享，需自行检查并调整规则。例如，用以下规则替换原来的 `.claude/` 忽略项：

```gitignore
.claude/*
!.claude/settings.json
!.claude/hooks/
.claude/hooks/*
!.claude/hooks/project-memory.cjs
!.claude/skills/
.claude/skills/*
!.claude/skills/project-memory/
```

共享配置前检查其已有内容。不要提交个人的 `.claude/settings.local.json`、密钥或不适合公开的记忆文档。

## 日常使用

正常提需求即可。开始任务时读取协作偏好，在相关操作前查阅易错经验并执行其中的检查。你明确表达长期习惯、纠正协作方式，或排查得到可复用的错误原因时，主会话会按技能评估是否记录，不需要另说“记住”。临时要求不自动变成长期规则。

共享的项目偏好和经验写入 `docs/`；个人习惯和仅适用当前电脑的经验使用宿主指定的私人存储。没有可用的私人存储时会说明未持久化，不把私人信息写进公开文档。

需要集中整理时输入：

```text
/project-memory
```

结束钩子只提醒一次，并用 `stop_hook_active` 避免循环拦截。它根据成功的工具结果检查标准文件工具 `Write`、`Edit`、`NotebookEdit` 及部分常见 shell 修改命令，也识别常见中文或英文的记忆、长期习惯、纠正和重复错误表述。更新任一记忆文档只表示已有维护动作，不证明全部内容已记录；钩子不检查宿主私人存储。该检查是启发式提示，可能漏检或误报，不能代替主会话判断，不保证从此不会重复犯错。

## 隐私与限制

- 钩子只在本机读取宿主给出的会话文件，不上传聊天，不执行会话中的命令，也不调用额外的模型 API。
- 主会话生成摘要仍会使用当前宿主所配置的模型；本工具不会改变宿主的数据处理方式或工具权限。
- 不应将凭据、私人信息、完整聊天或大量重复代码写进项目记忆。
- 不保证覆盖外部编辑器、MCP、包装工具、后台会话与 shell 别名的修改。
- 强制退出、钩子被禁用、会话格式不兼容或写入被拒绝时，记忆可能无法保存。
- 钩子错误会输出简短诊断并放行，避免会话无法结束。它不是审计或安全策略工具。
- 并行会话写同一文档可能冲突，主会话应重新核对并合并。安装脚本也应在没有其他进程同时修改目标配置时运行；安装不是跨文件原子事务。

## 开发与验证

无需 `npm install`，使用 Node.js 内置测试框架：

```sh
npm test
```

测试覆盖钩子的输入输出、失败写入、轮次重置、循环保护，以及安装预览、配置合并、重复安装、已有记录保护与冲突退出。测试在临时目录执行，不修改真实项目的记忆文档。

## 升级与卸载

升级时先比较新旧 Skill 和脚本，保留本地定制。安装脚本遇到不同版本会报冲突；不会自动覆盖定制或自动迁移历史记录。

从 0.1.0 升级到 0.2.0：

1. 拉取本仓库更新，比较 `skills/project-memory/SKILL.md` 和 `hooks/project-memory.cjs` 与目标项目中的版本。
2. 将已确认的新版本合并到目标 `.claude/skills/project-memory/SKILL.md` 和 `.claude/hooks/project-memory.cjs`，保留自己的定制。
3. 再运行安装脚本的预览及 `--apply`，只补建缺失的偏好、经验模板，保留已有记忆与钩子。
4. 对照 `templates/CLAUDE.snippet.md`，将偏好与易错经验的读取规则合并进目标 `CLAUDE.md`。已有入口不会被安装器自动改写。
5. 重新开始会话，确认技能及钩子已加载。

卸载时，从目标 `.claude/settings.json` 的 `SessionStart`、`Stop` 中移除命令指向 `.claude/hooks/project-memory.cjs` 的钩子，保留同事件的其他钩子。然后删除 Skill 目录和钩子脚本，按需移除 `CLAUDE.md` 中 `project-memory:start` / `project-memory:end` 之间的说明。决策和摘要是项目资料，可继续保留。

## 发布到 GitHub

本目录就是可独立上传的仓库根目录。上传本目录中的文件和子目录（包括 `.gitignore`），不要上传宿主项目根目录。目录结构：

```text
project-memory/
├── README.md
├── CHANGELOG.md
├── package.json
├── .gitignore
├── install.cjs
├── skills/project-memory/SKILL.md
├── hooks/project-memory.cjs
├── templates/
│   ├── CLAUDE.snippet.md
│   ├── 项目决策.md
│   ├── 工作摘要.md
│   ├── 协作偏好.md
│   └── 易错经验.md
└── tests/project-memory.test.cjs
```

发布前运行 `npm test`。本仓库目前未指定开源许可证；公开可见不代表授予任意修改或再分发的许可。

## 仓库写入权限

本仓库公开可读，未授权的访问者不能直接推送提交、合并变更或修改仓库设置。仓库所有者管理写入权限，不向普通访问者授予协作者权限。

GitHub 公开仓库的访问者仍可查看、克隆、Fork，或提出 Pull Request。Pull Request 只是修改建议，不会自动进入本仓库，是否合并由有权限的维护者决定。公开仓库无法阻止别人修改他们自己的副本。
