'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const packageRoot = path.resolve(__dirname, '..');
const installer = path.join(packageRoot, 'install.cjs');
const hook = path.join(packageRoot, 'hooks/project-memory.cjs');
const command = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/project-memory.cjs"';

function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'project-memory-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}
function write(root, relative, content) {
  const destination = path.join(root, relative);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, content);
}
function install(root, apply = true) {
  return spawnSync(process.execPath, [installer, '--target', root, ...(apply ? ['--apply'] : [])], { encoding: 'utf8' });
}
function invoke(input) {
  const result = spawnSync(process.execPath, [hook], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return { ...result, output: result.stdout ? JSON.parse(result.stdout) : null };
}
function user(text) { return { type: 'user', message: { content: text } }; }
function tool(id, name, input) {
  return { type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } };
}
function result(id, error = false) {
  return { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: error, content: 'result' }] } };
}
const sourceEdit = [user('修改接口'), tool('source', 'Edit', { file_path: 'src/example.js' }), result('source')];
const memoryEdit = [tool('memory', 'Edit', { file_path: 'docs/工作摘要.md' }), result('memory')];

// Hook resolves paths relative to its installed location. Run transcript scenarios
// against a temporary installed hook so classification uses the expected layout.
function installedStop(t, entries, extra = {}) {
  const directory = temporary(t);
  const script = path.join(directory, '.claude/hooks/project-memory.cjs');
  write(directory, '.claude/hooks/project-memory.cjs', fs.readFileSync(hook));
  const transcript = path.join(directory, 'session.jsonl');
  write(directory, 'session.jsonl', entries.map(entry => typeof entry === 'string' ? entry : JSON.stringify(entry)).join('\n'));
  const run = spawnSync(process.execPath, [script], {
    input: JSON.stringify({ hook_event_name: 'Stop', transcript_path: transcript, ...extra }), encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, '');
  return run.stdout ? JSON.parse(run.stdout) : null;
}

test('SessionStart provides memory-reading context', () => {
  const { output, stderr } = invoke({ hook_event_name: 'SessionStart' });
  assert.equal(stderr, '');
  assert.equal(output.hookSpecificOutput.hookEventName, 'SessionStart');
  for (const file of ['工作摘要', '协作偏好', '易错经验']) {
    assert.ok(output.hookSpecificOutput.additionalContext.includes(`docs/${file}.md`));
  }
});
test('read-only turn does not block', t => {
  assert.equal(installedStop(t, [user('解释接口'), tool('r', 'Read', { file_path: 'src/example.js' }), result('r')]), null);
});
test('successful source edit asks for one memory check', t => {
  assert.equal(installedStop(t, sourceEdit).decision, 'block');
});
test('failed source edit does not count as progress', t => {
  assert.equal(installedStop(t, [sourceEdit[0], sourceEdit[1], result('source', true)]), null);
});
test('later successful memory edit satisfies the reminder', t => {
  assert.equal(installedStop(t, [...sourceEdit, ...memoryEdit]), null);
});
test('failed memory edit does not satisfy the reminder', t => {
  assert.equal(installedStop(t, [...sourceEdit, memoryEdit[0], result('memory', true)]).decision, 'block');
});
test('source edit after memory update asks for another assessment', t => {
  assert.equal(installedStop(t, [...sourceEdit, ...memoryEdit, tool('s2', 'Write', { file_path: 'src/another.js' }), result('s2')]).decision, 'block');
});
test('active Stop hook prevents recursion', t => {
  assert.equal(installedStop(t, sourceEdit, { stop_hook_active: true }), null);
});
test('new user turn resets previous changes', t => {
  assert.equal(installedStop(t, [...sourceEdit, user('解释术语')]), null);
});
test('explicit Chinese memory request asks for assessment', t => {
  assert.equal(installedStop(t, [user('记住这个约定')]).decision, 'block');
});
test('long-term preferences and repeated-error corrections trigger assessment without file edits', t => {
  for (const text of ['我习惯先看结论', '以后都先运行检查', '不要再犯同样的错误', '这个参数又写错了', 'I prefer concise answers', 'Do not repeat the same mistake']) {
    assert.equal(installedStop(t, [user(text)]).decision, 'block', text);
  }
});
test('preference and lesson files satisfy the reminder only after successful writes', t => {
  for (const file of ['docs/协作偏好.md', 'docs/易错经验.md']) {
    const call = tool('note', 'Edit', { file_path: file });
    assert.equal(installedStop(t, [user('记住这个要求'), call, result('note')]), null);
    assert.equal(installedStop(t, [...sourceEdit, call, result('note')]), null);
    assert.equal(installedStop(t, [...sourceEdit, call, result('note', true)]).decision, 'block');
  }
});
test('temporary task instruction without a durable-memory cue does not trigger', t => {
  assert.equal(installedStop(t, [user('这次只给我代码')]), null);
});
test('successful common shell mutation asks for assessment', t => {
  assert.equal(installedStop(t, [user('调整文件'), tool('b', 'Bash', { command: 'git apply changes.patch' }), result('b')]).decision, 'block');
});
test('sidechain entries do not count as main session progress', t => {
  const childEdit = { ...sourceEdit[1], isSidechain: true };
  assert.equal(installedStop(t, [sourceEdit[0], childEdit, result('source')]), null);
});
test('malformed JSONL rows are ignored', t => {
  assert.equal(installedStop(t, ['not json', ...sourceEdit]).decision, 'block');
});
test('missing transcript fails open with a safe diagnostic', t => {
  const directory = temporary(t);
  const response = invoke({ hook_event_name: 'Stop', transcript_path: path.join(directory, 'missing.jsonl') });
  assert.equal(response.output, null);
  assert.match(response.stderr, /project-memory: lifecycle check skipped/);
  assert.ok(!response.stderr.includes(directory));
});
test('unsupported event and Stop without transcript do nothing', () => {
  assert.equal(invoke({ hook_event_name: 'PreToolUse' }).output, null);
  assert.equal(invoke({ hook_event_name: 'Stop' }).output, null);
});
test('preview makes no target changes', t => {
  const directory = temporary(t);
  const response = install(directory, false);
  assert.equal(response.status, 0, response.stderr);
  assert.match(response.stdout, /Preview only/);
  assert.deepEqual(fs.readdirSync(directory), []);
});
test('fresh install creates usable project layout, and repeating is a no-op', t => {
  const directory = temporary(t);
  const first = install(directory);
  assert.equal(first.status, 0, first.stderr);
  for (const relative of ['.claude/skills/project-memory/SKILL.md', '.claude/hooks/project-memory.cjs', 'CLAUDE.md', 'docs/项目决策.md', 'docs/工作摘要.md', 'docs/协作偏好.md', 'docs/易错经验.md']) {
    assert.ok(fs.statSync(path.join(directory, relative)).isFile(), relative);
  }
  const settings = JSON.parse(fs.readFileSync(path.join(directory, '.claude/settings.json'), 'utf8'));
  for (const event of ['SessionStart', 'Stop']) assert.equal(settings.hooks[event][0].hooks[0].command, command);
  const again = install(directory);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /no changes needed/);
});
test('installation preserves original configuration and existing documents', t => {
  const directory = temporary(t);
  const settings = { permissions: { allow: ['Read'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'existing-check' }] }] }, language: 'chinese' };
  write(directory, '.claude/settings.json', JSON.stringify(settings));
  write(directory, 'CLAUDE.md', '# Existing\n\nKeep project instructions.\n');
  write(directory, 'docs/项目决策.md', 'Original decisions\n');
  write(directory, 'docs/工作摘要.md', 'Original work summary\n');
  const response = install(directory);
  assert.equal(response.status, 0, response.stderr);
  const updated = JSON.parse(fs.readFileSync(path.join(directory, '.claude/settings.json'), 'utf8'));
  assert.deepEqual(updated.permissions, settings.permissions);
  assert.equal(updated.language, 'chinese');
  assert.deepEqual(updated.hooks.Stop[0], settings.hooks.Stop[0]);
  assert.equal(updated.hooks.Stop.length, 2);
  assert.equal(fs.readFileSync(path.join(directory, 'docs/项目决策.md'), 'utf8'), 'Original decisions\n');
  assert.equal(fs.readFileSync(path.join(directory, 'docs/工作摘要.md'), 'utf8'), 'Original work summary\n');
  assert.match(fs.readFileSync(path.join(directory, 'CLAUDE.md'), 'utf8'), /^# Existing\n\nKeep project instructions\./);
  assert.match(install(directory).stdout, /no changes needed/);
});
test('existing preferences and lessons are preserved, including on reinstall', t => {
  const directory = temporary(t);
  for (const name of ['协作偏好', '易错经验']) write(directory, `docs/${name}.md`, `Existing ${name}\n`);
  assert.equal(install(directory).status, 0);
  assert.equal(install(directory).status, 0);
  for (const name of ['协作偏好', '易错经验']) {
    assert.equal(fs.readFileSync(path.join(directory, `docs/${name}.md`), 'utf8'), `Existing ${name}\n`);
  }
});
test('reviewed replacement of skill and hook upgrades an older layout without duplicating hooks', t => {
  const directory = temporary(t);
  assert.equal(install(directory).status, 0);
  fs.rmSync(path.join(directory, 'docs/协作偏好.md'));
  fs.rmSync(path.join(directory, 'docs/易错经验.md'));
  write(directory, 'docs/工作摘要.md', 'Keep prior progress\n');
  assert.equal(install(directory).status, 0);
  assert.equal(fs.readFileSync(path.join(directory, 'docs/工作摘要.md'), 'utf8'), 'Keep prior progress\n');
  for (const name of ['协作偏好', '易错经验']) assert.ok(fs.existsSync(path.join(directory, `docs/${name}.md`)));
  const config = JSON.parse(fs.readFileSync(path.join(directory, '.claude/settings.json'), 'utf8'));
  for (const event of ['SessionStart', 'Stop']) assert.equal(config.hooks[event].length, 1);
});
test('differing installed skill stops the whole plan before writes', t => {
  const directory = temporary(t);
  write(directory, '.claude/skills/project-memory/SKILL.md', 'Local custom skill\n');
  const response = install(directory);
  assert.equal(response.status, 1);
  assert.match(response.stderr, /compare and merge manually/);
  assert.equal(fs.existsSync(path.join(directory, 'CLAUDE.md')), false);
  assert.equal(fs.existsSync(path.join(directory, '.claude/hooks')), false);
  assert.equal(fs.readFileSync(path.join(directory, '.claude/skills/project-memory/SKILL.md'), 'utf8'), 'Local custom skill\n');
});
test('invalid settings are rejected without partial installation', t => {
  for (const text of ['invalid JSON', '[]', '{"hooks":{"Stop":{}}}']) {
    const directory = temporary(t);
    write(directory, '.claude/settings.json', text);
    assert.notEqual(install(directory).status, 0);
    assert.equal(fs.existsSync(path.join(directory, 'CLAUDE.md')), false);
    assert.equal(fs.existsSync(path.join(directory, '.claude/skills')), false);
    assert.equal(fs.readFileSync(path.join(directory, '.claude/settings.json'), 'utf8'), text);
  }
});
