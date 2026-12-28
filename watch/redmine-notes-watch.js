#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_URL = 'http://127.0.0.1:3001';
const DEFAULT_KEY_FILE = '/home/levy52/.config/redmine-mcp-test/api-key';
const DEFAULT_MAX_CHARS = 1500;

function fail(message) {
  process.stderr.write(String(message) + '\n');
  process.exit(2);
}

function isoUtc(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function parseArgs(argv) {
  let issuesArg = null;
  let statePath = null;
  let skipOwn = false;
  let noPrivate = false;
  let maxChars = DEFAULT_MAX_CHARS;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--issues' || arg === '--state' || arg === '--max-chars') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) {
        fail(`missing value for ${arg}`);
      }
      if (arg === '--issues') issuesArg = value;
      else if (arg === '--state') statePath = value;
      else {
        if (!/^\d+$/.test(value) || Number(value) < 1) {
          fail('--max-chars must be a positive integer');
        }
        maxChars = Number(value);
      }
    } else if (arg === '--skip-own') {
      skipOwn = true;
    } else if (arg === '--no-private') {
      noPrivate = true;
    } else {
      fail(`unknown argument: ${arg}`);
    }
  }

  if (issuesArg === null) fail('--issues is required');
  if (!/^\d+(,\d+)*$/.test(issuesArg)) {
    fail('--issues must be comma-separated issue numbers');
  }
  if (statePath === null || statePath === '') fail('--state is required');

  const issueIds = [];
  const seen = new Set();
  for (const part of issuesArg.split(',')) {
    const n = Number(part);
    if (!seen.has(n)) {
      seen.add(n);
      issueIds.push(n);
    }
  }
  return { issueIds, statePath, skipOwn, noPrivate, maxChars };
}

function loadApiKey() {
  const fromEnv = process.env.REDMINE_API_KEY;
  if (fromEnv && fromEnv.trim() !== '') return fromEnv.trim();
  const keyFile = process.env.REDMINE_API_KEY_FILE || DEFAULT_KEY_FILE;
  try {
    const key = fs.readFileSync(keyFile, 'utf8').trim();
    if (key === '') fail(`empty API key file: ${keyFile}`);
    return key;
  } catch (err) {
    fail(`cannot read API key file: ${keyFile}`);
  }
}

function loadState(statePath) {
  if (!fs.existsSync(statePath)) return { issues: {} };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  } catch (err) {
    fail(`invalid state file: ${statePath}`);
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.issues || typeof parsed.issues !== 'object') {
    return { issues: {} };
  }
  return parsed;
}

function saveStateAtomic(statePath, state) {
  const dir = path.dirname(statePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${statePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2) + '\n');
  fs.renameSync(tmpPath, statePath);
}

function maxJournalId(issue) {
  let max = 0;
  const journals = Array.isArray(issue.journals) ? issue.journals : [];
  for (const journal of journals) {
    if (typeof journal.id === 'number' && journal.id > max) max = journal.id;
  }
  return max;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const baseUrl = (process.env.REDMINE_URL || DEFAULT_URL).replace(/\/+$/, '');
  const apiKey = loadApiKey();

  async function getJson(url) {
    let response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: {
          'X-Redmine-API-Key': apiKey,
          Accept: 'application/json',
        },
      });
    } catch (err) {
      fail(`network error: ${err.message}`);
    }
    if (!response.ok) fail(`HTTP ${response.status} for ${url}`);
    try {
      return await response.json();
    } catch (err) {
      fail(`invalid JSON response for ${url}`);
    }
  }

  const state = loadState(options.statePath);
  if (!state.issues) state.issues = {};

  const now = new Date();
  const nowIso = isoUtc(now);

  let currentUserId = null;
  if (options.skipOwn) {
    const me = await getJson(`${baseUrl}/users/current.json`);
    currentUserId = me && me.user ? me.user.id : null;
    if (currentUserId == null) fail('could not determine current user id');
  }

  const tracked = [];
  const untracked = [];
  for (const id of options.issueIds) {
    const entry = state.issues[String(id)];
    if (entry && typeof entry.lastJournalId === 'number') tracked.push(id);
    else untracked.push(id);
  }

  const notes = [];
  const seenIssueIds = new Set();

  if (tracked.length > 0) {
    const updatedIds = new Set();
    const lastCheckDate = state.lastCheck ? new Date(state.lastCheck) : null;
    const lastCheckValid = lastCheckDate instanceof Date && !Number.isNaN(lastCheckDate.getTime());
    if (lastCheckValid) {
      const since = isoUtc(new Date(lastCheckDate.getTime() - 3600 * 1000));
      const url =
        `${baseUrl}/issues.json?issue_id=${tracked.join(',')}` +
        `&status_id=*&updated_on=${encodeURIComponent('>=' + since)}&limit=100`;
      const list = await getJson(url);
      for (const item of list.issues || []) updatedIds.add(item.id);
    } else {
      for (const id of tracked) updatedIds.add(id);
    }

    for (const id of tracked) {
      if (!updatedIds.has(id)) continue;
      const data = await getJson(`${baseUrl}/issues/${id}.json?include=journals`);
      const issue = data && data.issue ? data.issue : {};
      const lastId = state.issues[String(id)].lastJournalId;
      const journals = Array.isArray(issue.journals) ? issue.journals : [];
      const fresh = journals
        .filter((j) => typeof j.id === 'number' && j.id > lastId)
        .filter((j) => typeof j.notes === 'string' && j.notes.trim() !== '')
        .filter((j) => !options.noPrivate || j.private_notes !== true)
        .filter((j) => !options.skipOwn || !j.user || j.user.id !== currentUserId)
        .sort((a, b) => a.id - b.id);
      for (const journal of fresh) {
        const user = journal.user || {};
        const userName = user.name || user.login || `#${user.id != null ? user.id : '?'}`;
        let text = journal.notes;
        if (text.length > options.maxChars) {
          text = text.slice(0, options.maxChars) + '…[ucięte]';
        }
        const privateSuffix = journal.private_notes ? ', prywatna' : '';
        const header =
          `Zadanie #${issue.id} "${issue.subject}" — nowa notatka #${journal.id} ` +
          `od ${userName} (${journal.created_on})${privateSuffix}:`;
        notes.push({ journalId: journal.id, issueId: issue.id, block: `${header}\n${text}` });
      }
      state.issues[String(id)].lastJournalId = maxJournalId(issue);
      seenIssueIds.add(id);
    }
  }

  for (const id of untracked) {
    const data = await getJson(`${baseUrl}/issues/${id}.json?include=journals`);
    const issue = data && data.issue ? data.issue : {};
    state.issues[String(id)] = { lastJournalId: maxJournalId(issue) };
    seenIssueIds.add(id);
  }

  state.lastCheck = nowIso;
  saveStateAtomic(options.statePath, state);

  if (notes.length === 0) {
    process.exit(1);
  }

  notes.sort((a, b) => a.journalId - b.journalId || a.issueId - b.issueId);
  const body = notes.map((n) => n.block).join('\n\n');
  const hint =
    'Pobierz zadanie narzędziem redmine_issues ' +
    '(action="get", issue_id=<id>, include=["journals"]), jeśli potrzebujesz kontekstu.';
  process.stdout.write(`${body}\n\n${hint}\n`);
  process.exit(0);
}

main().catch((err) => {
  fail(`unexpected error: ${err && err.message ? err.message : 'unknown'}`);
});
