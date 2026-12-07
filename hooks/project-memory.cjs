'use strict';

// Local lifecycle reminder only. Never executes transcript content or writes docs.
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const skillPath = '.claude/skills/project-memory/SKILL.md';
const memoryFiles = new Set(['CLAUDE.md', 'docs/项目决策.md', 'docs/工作摘要.md', 'docs/协作偏好.md', 'docs/易错经验.md']);
const root = path.resolve(__dirname, '../..');

function relativeFile(file) {
  if (typeof file !== 'string') return '';
  return path.relative(root, path.resolve(root, file)).replaceAll('\\', '/');
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(b => b.type === 'text').map(b => b.text || '').join('\n');
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  const input = JSON.parse(raw || '{}');
  const event = input.hook_event_name;
  if (event === 'SessionStart') {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: `项目记忆已启用：开始任务前阅读 docs/工作摘要.md 和 docs/协作偏好.md（存在时），浏览 docs/易错经验.md 的适用条件，在相关操作前执行预防检查；涉及既有决策时阅读 docs/项目决策.md。按 ${skillPath} 维护；个人习惯与本机专属经验使用宿主私人记忆，不写共享文档。核对当前代码，无新增有效信息时不写；旧待办不是新的操作授权。`,
      },
    }));
    return;
  }
  if (event !== 'Stop' || input.stop_hook_active || !input.transcript_path) return;

  let mutation = 0;
  let recorded = 0;
  let requested = false;
  let sequence = 0;
  const pending = new Map();
  const lines = readline.createInterface({
    input: fs.createReadStream(input.transcript_path, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of lines) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry.isSidechain) continue;
    const message = entry.message;
    if (!message) continue;
    const blocks = Array.isArray(message.content) ? message.content : [];
    // Tool-result user messages do not start a new user turn.
    if (entry.type === 'user' && !blocks.some(b => b.type === 'tool_result')) {
      mutation = 0;
      recorded = 0;
      sequence = 0;
      pending.clear();
      requested = /记住|记忆|工作摘要|协作偏好|易错经验|记录.{0,12}(决定|决策|约定)|以后.{0,16}(默认|统一|使用|采用|都|请|别|不要)|决定.{0,8}(使用|采用)|就用这|我(习惯|偏好|更喜欢)|不要再|别再|又.{0,8}(错|犯|失败)|下次.{0,8}(别|不要|注意)|\b(remember|preferences?)\b|\b(from now on|don't repeat|do not repeat|same mistake|i prefer|i usually)\b/i.test(textOf(message.content));
    }
    for (const block of blocks) {
      if (block.type !== 'tool_result') continue;
      const action = pending.get(block.tool_use_id);
      if (action && !block.is_error) {
        if (action.memory) recorded = Math.max(recorded, action.sequence);
        else mutation = Math.max(mutation, action.sequence);
      }
      pending.delete(block.tool_use_id);
    }
    if (entry.type !== 'assistant') continue;
    for (const block of blocks) {
      if (block.type !== 'tool_use') continue;
      sequence += 1;
      const args = block.input || {};
      if (['Write', 'Edit', 'NotebookEdit'].includes(block.name)) {
        const file = relativeFile(args.file_path || args.notebook_path);
        pending.set(block.id, { memory: memoryFiles.has(file), sequence });
      } else if (['Bash', 'PowerShell'].includes(block.name)) {
        const command = args.command || '';
        if (/\b(git\s+(apply|am|cherry-pick|merge|revert)|apply_patch|Set-Content|Add-Content|Out-File|Remove-Item|Move-Item|Copy-Item|tee|touch|mkdir|rm|mv|cp)\b|\b(write_text|write_bytes|writeFile|writeFileSync)\s*\(|(?:^|\s)\d?>>?\s*[^&]/i.test(command)) {
          pending.set(block.id, { memory: false, sequence });
        }
      }
    }
  }
  if ((!mutation && !requested) || recorded > mutation) return;
  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason: `收尾前检查项目记忆：本轮有修改或记忆、偏好、纠错线索，尚未看到之后的记忆文档更新。按 ${skillPath} 结合实际结果评估：进度写 docs/工作摘要.md，共享偏好写 docs/协作偏好.md，项目纠错经验写 docs/易错经验.md，决定写 docs/项目决策.md。个人偏好与本机经验使用宿主私人记忆，不写共享文档；不要把推测写成已验证根因。没有有效新增、已维护私人记忆、写入失败或权限不允许时可直接结束，不为通过检查制造记录。此提醒只拦截一次。`,
  }));
}

main().catch(error => {
  // Hook failures must not trap the main conversation. Avoid printing transcript data.
  process.stderr.write(`project-memory: lifecycle check skipped (${error.code || error.name}).\n`);
});
