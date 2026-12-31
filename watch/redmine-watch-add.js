#!/usr/bin/env node

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_WATCH_DIR = path.join(
  os.homedir(),
  '.local',
  'state',
  'redmine-watch',
  'watches'
);
const DEFAULT_ENV_FILE = path.join(
  os.homedir(),
  '.config',
  'redmine-mcp',
  'env'
);
const DEFAULT_FLAGS = ['--skip-own', '--assigned-to-me'];
const ALLOWED_FLAGS = new Set(['--skip-own', '--no-private', '--assigned-to-me']);

function fail(message, code = 2) {
  process.stderr.write(String(message) + '\n');
  process.exit(code);
}

function watchDir() {
  const fromEnv = process.env.REDMINE_WATCH_DIR;
  return fromEnv && fromEnv.trim() !== '' ? fromEnv.trim() : DEFAULT_WATCH_DIR;
}

function parsePositiveInt(value, name) {
  if (!/^\d+$/.test(String(value)) || Number(value) < 1) {
    fail(`${name} must be a positive integer`);
  }
  return Number(value);
}

function parseNonNegativeInt(value, name) {
  if (!/^\d+$/.test(String(value))) {
    fail(`${name} must be a non-negative integer`);
  }
  return Number(value);
}

function validateIssue(value) {
  if (!/^\d+$/.test(String(value)) || Number(value) < 1) {
    fail('--issue must be a positive integer');
  }
  return Number(value);
}

function validateSession(value) {
  if (typeof value !== 'string' || !/^ses_[A-Za-z0-9_-]+$/.test(value)) {
    fail('--session must start with ses_ and contain only letters, digits, _ or -');
  }
  return value;
}

function normalizeFlag(raw) {
  const value = String(raw || '').trim();
  const withDashes = value.startsWith('--') ? value : `--${value}`;
  if (!ALLOWED_FLAGS.has(withDashes)) {
    fail(`unsupported flag: ${raw} (allowed: ${[...ALLOWED_FLAGS].join(', ')})`);
  }
  return withDashes;
}

function parseArgs(argv) {
  const options = {
    issue: null,
    session: null,
    fromJournal: null,
    envFile: DEFAULT_ENV_FILE,
    envFileSet: false,
    flags: [],
    list: false,
    remove: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    let arg = argv[i];
    let inlineValue = null;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq > 0) {
      inlineValue = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }

    const takeValue = () => {
      if (inlineValue !== null) return inlineValue;
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) {
        fail(`missing value for ${arg}`);
      }
      return value;
    };

    if (arg === '--issue') {
      options.issue = validateIssue(takeValue());
    } else if (arg === '--session') {
      options.session = validateSession(takeValue());
    } else if (arg === '--from-journal') {
      options.fromJournal = parseNonNegativeInt(takeValue(), '--from-journal');
    } else if (arg === '--env-file') {
      const value = takeValue();
      if (value.trim() === '') fail('missing value for --env-file');
      options.envFile = value;
      options.envFileSet = true;
    } else if (arg === '--flag') {
      let value = inlineValue;
      if (value === null) {
        value = argv[++i];
        if (value === undefined) fail('missing value for --flag');
      }
      options.flags.push(normalizeFlag(value));
    } else if (arg === '--list') {
      if (inlineValue !== null) fail(`unexpected value for --list`);
      options.list = true;
    } else if (arg === '--remove') {
      if (inlineValue !== null) fail(`unexpected value for --remove`);
      options.remove = true;
    } else {
      fail(`unknown argument: ${arg}`);
    }
  }

  return options;
}

function watchFileName(issue, session) {
  return `${issue}-${session}.json`;
}

function watchBaseName(issue, session) {
  return `${issue}-${session}`;
}

function writeFileAtomic(file, content) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${file}.${process.pid}.${Date.now()}.tmp`;
  const fd = fs.openSync(tmpPath, 'w');
  try {
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, file);
  try {
    const dirFd = fs.openSync(dir, 'r');
    try {
      fs.fsyncSync(dirFd);
    } finally {
      fs.closeSync(dirFd);
    }
  } catch (err) {
    if (!err || !['EINVAL', 'ENOTSUP', 'EOPNOTSUPP'].includes(err.code)) throw err;
  }
}

function listWatches(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    fail(`cannot read watch directory: ${dir}`);
  }

  const watches = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith('.json')) continue;
    if (entry.name.endsWith('.state.json') || entry.name.endsWith('.service.json')) continue;
    if (!/^\d+-ses_[A-Za-z0-9_-]+\.json$/.test(entry.name)) continue;
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(path.join(dir, entry.name), 'utf8'));
    } catch {
      continue;
    }
    watches.push({ file: entry.name, ...parsed });
  }
  watches.sort((a, b) => {
    const left = String(a.createdAt || '');
    const right = String(b.createdAt || '');
    if (left < right) return -1;
    if (left > right) return 1;
    return String(a.file).localeCompare(String(b.file));
  });
  return watches;
}

function removeWatch(dir, issue, session) {
  const base = watchBaseName(issue, session);
  const files = [
    `${base}.json`,
    `${base}.state.json`,
    `${base}.service.json`,
  ];
  let removed = false;
  for (const name of files) {
    const full = path.join(dir, name);
    try {
      fs.unlinkSync(full);
      removed = true;
    } catch (err) {
      if (!err || err.code !== 'ENOENT') fail(`cannot remove ${full}`);
    }
  }
  if (!removed) fail(`watch not found: ${issue}-${session}`, 1);
  process.stdout.write(`removed ${path.join(dir, `${base}.json`)}\n`);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const dir = watchDir();

  if (options.list) {
    const watches = listWatches(dir);
    process.stdout.write(JSON.stringify(watches, null, 2) + '\n');
    return;
  }

  if (options.remove) {
    if (options.issue === null) fail('--remove requires --issue');
    if (options.session === null) fail('--remove requires --session');
    removeWatch(dir, options.issue, options.session);
    return;
  }

  if (options.issue === null) fail('--issue is required');
  if (options.session === null) fail('--session is required');

  const flags = options.flags.length > 0 ? [...new Set(options.flags)] : [...DEFAULT_FLAGS];
  const target = path.join(dir, watchFileName(options.issue, options.session));

  let createdAt = new Date().toISOString();
  try {
    const existing = JSON.parse(fs.readFileSync(target, 'utf8'));
    if (existing && typeof existing.createdAt === 'string' && existing.createdAt) {
      createdAt = existing.createdAt;
    }
  } catch {
    // new watch or unreadable old file: use a fresh timestamp
  }

  const record = {
    issueId: options.issue,
    sessionId: options.session,
    fromJournal: options.fromJournal,
    envFile: options.envFile,
    flags,
    createdAt,
  };

  writeFileAtomic(target, JSON.stringify(record, null, 2) + '\n');
  process.stdout.write(target + '\n');
}

main();
