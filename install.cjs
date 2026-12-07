'use strict';

const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
if (args.includes('--help') || args.length === 0) {
  console.log('Usage: node install.cjs --target <project-directory> [--apply]');
  console.log('Default: preview changes only. --apply writes files; existing documents are preserved.');
  process.exit(0);
}
let target;
let apply = false;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--target' && args[i + 1] && !args[i + 1].startsWith('--')) target = path.resolve(args[++i]);
  else if (args[i] === '--apply') apply = true;
  else throw new Error(`Unknown or incomplete argument: ${args[i]}`);
}
if (!target || !fs.statSync(target).isDirectory()) throw new Error('--target must name an existing project directory.');

// Construct and validate the entire plan before writing anything.
const plan = [];
const conflicts = [];
function checkPath(relative) {
  let current = target;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    if (!fs.existsSync(current)) continue;
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error(`Refusing linked install path: ${relative}`);
  }
  return path.join(target, relative);
}
function add(relative, content, policy = 'managed') {
  const destination = checkPath(relative);
  if (fs.existsSync(destination)) {
    if (!fs.statSync(destination).isFile()) throw new Error(`Expected a file: ${relative}`);
    const existing = fs.readFileSync(destination, 'utf8');
    if (existing === content || policy === 'preserve') return;
    if (policy === 'managed') {
      conflicts.push(relative);
      return;
    }
  }
  plan.push({ relative, destination, content, exists: fs.existsSync(destination) });
}
for (const [source, destination] of [
  ['skills/project-memory/SKILL.md', '.claude/skills/project-memory/SKILL.md'],
  ['hooks/project-memory.cjs', '.claude/hooks/project-memory.cjs'],
  ['templates/项目决策.md', 'docs/项目决策.md'],
  ['templates/工作摘要.md', 'docs/工作摘要.md'],
  ['templates/协作偏好.md', 'docs/协作偏好.md'],
  ['templates/易错经验.md', 'docs/易错经验.md'],
]) {
  add(destination, fs.readFileSync(path.join(__dirname, source), 'utf8'), destination.startsWith('docs/') ? 'preserve' : 'managed');
}

const settingsPath = checkPath('.claude/settings.json');
const settings = fs.existsSync(settingsPath) ? JSON.parse(fs.readFileSync(settingsPath, 'utf8')) : {};
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
if (!object(settings) || (settings.hooks !== undefined && !object(settings.hooks))) throw new Error('Invalid settings object; no files written.');
settings.hooks ??= {};
const command = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/project-memory.cjs"';
let settingsChanged = false;
for (const event of ['SessionStart', 'Stop']) {
  if (settings.hooks[event] !== undefined && !Array.isArray(settings.hooks[event])) throw new Error(`Invalid ${event} hooks; no files written.`);
  const groups = settings.hooks[event] || [];
  const found = groups.some(group => Array.isArray(group.hooks) && group.hooks.some(hook => hook.type === 'command' && hook.command === command));
  if (!found) {
    groups.push({ hooks: [{ type: 'command', command, timeout: 10, statusMessage: event === 'SessionStart' ? '读取项目记忆入口' : '检查项目记忆是否需要更新' }] });
    settings.hooks[event] = groups;
    settingsChanged = true;
  }
}
if (settingsChanged) add('.claude/settings.json', `${JSON.stringify(settings, null, 2)}\n`, 'merge');

const claudePath = checkPath('CLAUDE.md');
const existingClaude = fs.existsSync(claudePath) ? fs.readFileSync(claudePath, 'utf8') : '# CLAUDE.md\n';
if (!existingClaude.includes('<!-- project-memory:start -->') && !existingClaude.includes('.claude/skills/project-memory/SKILL.md')) {
  const snippet = fs.readFileSync(path.join(__dirname, 'templates/CLAUDE.snippet.md'), 'utf8');
  add('CLAUDE.md', `${existingClaude.trimEnd()}\n\n${snippet}`, 'merge');
}
if (conflicts.length) {
  console.error(`Existing skill or hook differs; compare and merge manually before retrying:\n${conflicts.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log(apply ? 'Applying installation:' : 'Preview only (add --apply to install):');
  for (const file of plan) console.log(`${file.exists ? 'UPDATE' : 'CREATE'} ${file.relative}`);
  if (!plan.length) console.log('Already installed; no changes needed.');
  if (apply) {
    for (const file of plan) {
      // Refuse a path changed to a symlink since planning. Never replace user docs.
      checkPath(file.relative);
      fs.mkdirSync(path.dirname(file.destination), { recursive: true });
      fs.writeFileSync(file.destination, file.content, { encoding: 'utf8', flag: file.exists ? 'w' : 'wx' });
    }
    console.log('Installed. Restart the project session to load the skill and hooks.');
    console.log('Check git ignore rules before sharing these files; local settings must stay private.');
  }
}
