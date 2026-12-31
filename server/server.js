#!/usr/bin/env node
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_NAME = 'redmine-mcp';
const SERVER_VERSION = '0.1.2';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 6791;
const DEFAULT_DOWNLOAD_DIR = path.join(os.homedir(), '.cache', 'redmine-mcp', 'attachments');
const DEFAULT_SETTINGS_FILE = path.join(os.homedir(), '.config', 'redmine-mcp', 'settings.json');
const SETTINGS_SCHEMA_VERSION = 1;

const PAGE_SIZE_DEFAULT = 100;
const PAGE_COUNT_DEFAULT = 10;
const PAGE_OPTION_MAX = 1000;
const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;

const UNSAFE_FILENAME_CHARS = /[^\p{L}\p{N}._-]+/gu;
const SAFE_IDENTIFIER = /^[A-Za-z0-9._-]+$/;
const DIGITS = /^\d+$/;

const TOOLS = [
 {
  "name": "redmine_current_user",
  "description": "Logged-in Redmine user (id, name, login).",
  "inputSchema": {
   "type": "object",
   "additionalProperties": false,
   "required": [],
   "properties": {
    "include": {
     "type": "array",
     "items": {
      "type": "string"
     },
     "description": "Optional: memberships, groups."
    }
   }
  }
 },
 {
  "name": "redmine_search",
  "description": "Full-text search of issues. Returns id, title, url, snippet, date.",
  "inputSchema": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "q"
   ],
   "properties": {
    "q": {
     "type": "string",
     "description": "Search text."
    },
    "project_id": {
     "type": "string",
     "description": "Only this project (id or identifier)."
    },
    "titles_only": {
     "type": "boolean",
     "description": "Match titles only."
    },
    "all_words": {
     "type": "boolean",
     "description": "Require all words to match."
    },
    "limit": {
     "type": "integer",
     "minimum": 1,
     "maximum": 1000,
     "description": "Page size (items per request; Redmine caps pages at 100 items). Default 100. Can also be set in query."
    },
    "max_pages": {
     "type": "integer",
     "minimum": 1,
     "maximum": 1000,
     "description": "Number of pages to fetch. Default 10. limit * max_pages caps total results; 1 is enough for a quick look. Can also be set in query; top-level takes precedence."
    }
   }
  }
 },
 {
  "name": "redmine_issues",
  "description": "Issues. action=list: filtered list. action=get: one issue by issue_id (add include=journals for comments).",
  "inputSchema": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "action"
   ],
   "properties": {
    "action": {
     "type": "string",
     "enum": [
      "list",
      "get"
     ]
    },
    "issue_id": {
     "type": "string",
     "description": "For get: issue number."
    },
    "include": {
     "type": "array",
     "items": {
      "type": "string"
     },
     "description": "For get: journals (comments), attachments, relations, children, watchers, changesets."
    },
    "query": {
     "type": "object",
     "additionalProperties": true,
     "description": "For list: filters, e.g. {assigned_to_id:'me', status_id:'open', sort:'updated_on:desc'}. status_id '*' = all statuses."
    },
    "limit": {
     "type": "integer",
     "minimum": 1,
     "maximum": 1000,
     "description": "For list: page size (items per request; Redmine caps pages at 100 items). Default 100. Can also be set in query."
    },
    "max_pages": {
     "type": "integer",
     "minimum": 1,
     "maximum": 1000,
     "description": "For list: number of pages to fetch. Default 10. limit * max_pages caps total results. Can also be set in query; top-level takes precedence."
    }
   }
  }
 },
 {
  "name": "redmine_projects",
  "description": "Projects. action=list: all projects. action=get: one project by project_id.",
  "inputSchema": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "action"
   ],
   "properties": {
    "action": {
     "type": "string",
     "enum": [
      "list",
      "get"
     ]
    },
    "project_id": {
     "type": "string",
     "description": "For get: id or identifier."
    },
    "include": {
     "type": "array",
     "items": {
      "type": "string"
     },
     "description": "For get: trackers, issue_categories, enabled_modules, time_entry_activities."
    },
    "query": {
     "type": "object",
     "additionalProperties": true,
     "description": "For list: Redmine filters."
    },
    "limit": {
     "type": "integer",
     "minimum": 1,
     "maximum": 1000,
     "description": "For list: page size (items per request; Redmine caps pages at 100 items). Default 100. Can also be set in query."
    },
    "max_pages": {
     "type": "integer",
     "minimum": 1,
     "maximum": 1000,
     "description": "For list: number of pages to fetch. Default 10. limit * max_pages caps total results. Can also be set in query; top-level takes precedence."
    }
   }
  }
 },
 {
  "name": "redmine_issue_statuses",
  "description": "All issue statuses (id, name, is_closed). Use the ids as status_id in redmine_issues query.",
  "inputSchema": {
   "type": "object",
   "additionalProperties": false,
   "required": [],
   "properties": {}
  }
 },
 {
  "name": "redmine_attachments",
  "description": "Downloads an attachment into the attachments directory and returns its metadata plus saved_to (local path). Attachment ids come from redmine_issues get with include=attachments. Files over 50 MB are not downloaded.",
  "inputSchema": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "attachment_id"
   ],
   "properties": {
    "attachment_id": {
     "type": "string",
     "description": "Attachment id."
    },
    "download": {
     "type": "boolean",
     "description": "Set false for metadata only. Default true."
    }
   }
  }
 },
 {
  "name": "redmine_time_entries",
  "description": "Read-only list of time entries with optional filters. Returns total_count, fetched, complete, total_hours, by_issue and a slice of time_entries sorted by spent_on ascending. Sums cover all fetched entries, up to 1000.",
  "inputSchema": {
   "type": "object",
   "additionalProperties": false,
   "required": [],
   "properties": {
    "user_id": {
     "type": "string",
     "description": "Optional: user id (digits) or \"me\"."
    },
    "issue_id": {
     "type": "string",
     "description": "Optional: issue number (digits only)."
    },
    "project_id": {
     "type": "string",
     "description": "Optional: project id (digits) or project identifier (letters, digits, -, _)."
    },
    "from": {
     "type": "string",
     "description": "Optional: start date YYYY-MM-DD (inclusive)."
    },
    "to": {
     "type": "string",
     "description": "Optional: end date YYYY-MM-DD (inclusive)."
    },
    "limit": {
     "type": "integer",
     "minimum": 1,
     "maximum": 100,
     "description": "Number of time_entries in the returned slice. Default 25."
    },
    "offset": {
     "type": "integer",
     "minimum": 0,
     "description": "Offset into the sorted time_entries. Default 0."
    }
   }
  }
 }
];

// Write tools are only exposed when config.allowWrite is true (REDMINE_ALLOW_WRITE=1).
const WRITE_TOOLS = [
 {
  "name": "redmine_time_log",
  "description": "Logs time on an issue (adds one time entry). WRITE tool: Redmine may send e-mail notifications. After saving it re-reads the entry and reports any mismatches with what was requested.",
  "inputSchema": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "issue_id",
    "hours",
    "activity_id"
   ],
   "properties": {
    "issue_id": {
     "type": "string",
     "pattern": "^\\d+$",
     "description": "Issue number (digits only)."
    },
    "hours": {
     "type": "number",
     "exclusiveMinimum": 0,
     "maximum": 24,
     "description": "Hours spent, greater than 0 and at most 24."
    },
    "activity_id": {
     "type": "integer",
     "minimum": 1,
     "description": "Time entry activity id; list them with redmine_projects get include=time_entry_activities."
    },
    "spent_on": {
     "type": "string",
     "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
     "description": "Optional date YYYY-MM-DD. Defaults to today (decided by Redmine)."
    },
    "comments": {
     "type": "string",
     "maxLength": 1024,
     "description": "Optional comment, at most 1024 characters."
    }
   }
  }
 },
 {
  "name": "redmine_issue_add_note",
  "description": "Adds one comment (journal note) to an issue. WRITE tool: Redmine may send e-mail notifications to watchers and the assignee; private notes are visible only to roles allowed to see them. After saving it re-reads the issue journals and reports any mismatches with what was requested.",
  "inputSchema": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "issue_id",
    "notes"
   ],
   "properties": {
    "issue_id": {
     "type": "string",
     "pattern": "^\\d+$",
     "description": "Issue number (digits only)."
    },
    "notes": {
     "type": "string",
     "minLength": 1,
     "maxLength": 65535,
     "description": "Comment text, 1 to 65535 characters."
    },
    "private_notes": {
     "type": "boolean",
     "description": "Optional. Add the comment as a private note (visible only to roles allowed to see private notes). Default false."
    }
   }
  }
 }
];

class RequestError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const badParams = (message) => new RequestError(-32602, message);

let config = null;

function loadConfig(env) {
  return {
    redmineUrl: String(env.REDMINE_URL || '').replace(/\/+$/, ''),
    apiKey: env.REDMINE_API_KEY || '',
    host: env.REDMINE_MCP_HOST || DEFAULT_HOST,
    port: Number(env.REDMINE_MCP_PORT || DEFAULT_PORT),
    token: env.REDMINE_MCP_TOKEN || '',
    downloadDir: env.REDMINE_DOWNLOAD_DIR || DEFAULT_DOWNLOAD_DIR,
    settingsFile: env.REDMINE_SETTINGS_FILE && String(env.REDMINE_SETTINGS_FILE).trim()
      ? String(env.REDMINE_SETTINGS_FILE).trim()
      : DEFAULT_SETTINGS_FILE,
    allowWrite: env.REDMINE_ALLOW_WRITE === '1',
  };
}

function defaultToolSettings() {
  return { timeEntries: true, timeLog: false, issueAddNote: false };
}

function readToolSettings() {
  const defaults = defaultToolSettings();
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(config.settingsFile, 'utf8'));
  } catch {
    return defaults;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaults;
  if (parsed.schemaVersion !== SETTINGS_SCHEMA_VERSION) return defaults;
  const tools = parsed.tools;
  if (!tools || typeof tools !== 'object' || Array.isArray(tools)) return defaults;
  return {
    timeEntries: typeof tools.redmine_time_entries === 'boolean' ? tools.redmine_time_entries : defaults.timeEntries,
    timeLog: typeof tools.redmine_time_log === 'boolean' ? tools.redmine_time_log : defaults.timeLog,
    issueAddNote: typeof tools.redmine_issue_add_note === 'boolean' ? tools.redmine_issue_add_note : defaults.issueAddNote,
  };
}

const WRITE_TOOL_NAMES = new Set(WRITE_TOOLS.map((tool) => tool.name));

function toolVisible(name, settings) {
  if (name === 'redmine_time_entries') return settings.timeEntries;
  if (name === 'redmine_time_log') return config.allowWrite || settings.timeLog;
  if (name === 'redmine_issue_add_note') return config.allowWrite || settings.issueAddNote;
  return true;
}

function availableTools() {
  const settings = readToolSettings();
  const readTools = TOOLS.filter((tool) => toolVisible(tool.name, settings));
  const writeTools = WRITE_TOOLS.filter((tool) => toolVisible(tool.name, settings));
  return [...readTools, ...writeTools];
}

function pickTransport(argv, env) {
  const explicitHttp = argv.includes('--http');
  const explicitStdio = argv.includes('--stdio');
  if (explicitHttp && explicitStdio) {
    console.error('Cannot combine --http and --stdio');
    process.exit(1);
  }
  if (explicitHttp) return 'http';
  if (explicitStdio) return 'stdio';
  return env.REDMINE_MCP_TRANSPORT === 'stdio' ? 'stdio' : 'http';
}

// Reads go through redmineGet. Writes go only through redmineWrite, which is
// disabled unless REDMINE_ALLOW_WRITE=1.
function redmineGet(target) {
  return fetch(target, {
    method: 'GET',
    headers: {
      'X-Redmine-API-Key': config.apiKey,
      Accept: 'application/json',
      'User-Agent': `${SERVER_NAME}/${SERVER_VERSION}`,
    },
  });
}

async function redmineWrite(method, pathname, jsonBody) {
  const settings = readToolSettings();
  if (!config.allowWrite && !settings.timeLog && !settings.issueAddNote) {
    throw new Error('Write mode is disabled');
  }
  if (method !== 'POST' && method !== 'PUT' && method !== 'DELETE') {
    throw new Error('Unsupported write method');
  }
  const options = {
    method,
    headers: {
      'X-Redmine-API-Key': config.apiKey,
      Accept: 'application/json',
      'User-Agent': `${SERVER_NAME}/${SERVER_VERSION}`,
      'Content-Type': 'application/json',
    },
  };
  if (jsonBody !== undefined) options.body = JSON.stringify(jsonBody);
  const response = await fetch(buildUrl(pathname, {}), options);
  const body = parseBodyText(await response.text());
  return {
    ok: response.ok,
    status: response.status,
    statusText: response.statusText,
    headers: keptHeaders(response.headers),
    body,
  };
}

async function writeResource(method, pathname, jsonBody) {
  return redmineWrite(method, pathname, jsonBody);
}

function buildUrl(pathname, params) {
  const url = new URL(config.redmineUrl + pathname);
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const entry of value) url.searchParams.append(key, String(entry));
    } else {
      url.searchParams.append(key, String(value));
    }
  }
  return url;
}

function parseBodyText(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function keptHeaders(headers) {
  const kept = {};
  const contentType = headers.get('content-type');
  if (contentType) kept['content-type'] = contentType;
  const etag = headers.get('etag');
  if (etag) kept.etag = etag;
  return kept;
}

async function getResource(pathname, params) {
  const response = await redmineGet(buildUrl(pathname, params));
  const body = parseBodyText(await response.text());
  return {
    ok: response.ok,
    status: response.status,
    statusText: response.statusText,
    headers: keptHeaders(response.headers),
    body,
  };
}

function pagingOption(args, query, name, fallback) {
  const raw = args[name] !== undefined ? args[name] : query[name];
  if (raw === undefined || raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > PAGE_OPTION_MAX) {
    throw badParams(`${name} must be an integer between 1 and ${PAGE_OPTION_MAX}`);
  }
  return value;
}

async function collectPages(pathname, args, listKey, mapItem) {
  const source = args.query && typeof args.query === 'object' && !Array.isArray(args.query) ? args.query : {};
  const limit = pagingOption(args, source, 'limit', PAGE_SIZE_DEFAULT);
  const maxPages = pagingOption(args, source, 'max_pages', PAGE_COUNT_DEFAULT);
  const filters = {};
  for (const [key, value] of Object.entries(source)) {
    if (key === 'max_pages') continue;
    filters[key] = value;
  }
  const items = [];
  let pages = 0;
  let offset = 0;
  let total = null;
  let status = 200;
  while (pages < maxPages) {
    const response = await redmineGet(buildUrl(pathname, { ...filters, limit, offset }));
    status = response.status;
    if (!response.ok) break;
    const body = parseBodyText(await response.text());
    pages += 1;
    const pageItems = body && Array.isArray(body[listKey]) ? body[listKey] : [];
    for (const item of pageItems) items.push(mapItem ? mapItem(item) : item);
    if (body && typeof body.total_count === 'number') total = body.total_count;
    offset = pages * limit;
    if (total === null || offset >= total) break;
  }
  const payload = { status, page_count: pages, item_count: items.length };
  if (total !== null) payload.total_count = total;
  payload.truncated = total !== null && offset < total;
  payload.items = items;
  return payload;
}

function joinList(value) {
  if (!Array.isArray(value) || value.length === 0) return '';
  return value.map(String).join(',');
}

function requireIdentifier(value) {
  if (value === undefined || value === null || value === '') {
    throw badParams('Required Redmine ID/identifier value is missing');
  }
  const id = String(value);
  if (!SAFE_IDENTIFIER.test(id) || id === '.' || id === '..') {
    throw badParams('Invalid Redmine ID/identifier value');
  }
  return id;
}

async function toolCurrentUser(args) {
  const include = joinList(args.include);
  const payload = await getResource('/users/current.json', include ? { include } : {});
  const user = payload.body && typeof payload.body === 'object' ? payload.body.user : null;
  if (user && typeof user === 'object') delete user.api_key;
  return payload;
}

async function toolIssueStatuses() {
  return getResource('/issue_statuses.json');
}

const ACTION_RESOURCES = {
  redmine_issues: { path: '/issues', idField: 'issue_id', listKey: 'issues' },
  redmine_projects: { path: '/projects', idField: 'project_id', listKey: 'projects' },
};

async function toolResourceAction(toolName, args) {
  const resource = ACTION_RESOURCES[toolName];
  const action = args.action;
  if (typeof action !== 'string' || action === '') {
    throw badParams(`${toolName}.action must be a non-empty string`);
  }
  if (action !== 'list' && action !== 'get') {
    throw badParams(`${toolName}.action is not enabled by MCP server config: ${action}`);
  }
  if (action === 'list') {
    return collectPages(`${resource.path}.json`, args, resource.listKey);
  }
  const id = requireIdentifier(args[resource.idField]);
  const include = joinList(args.include);
  return getResource(`${resource.path}/${encodeURIComponent(id)}.json`, include ? { include } : {});
}

function pickSearchResult(result) {
  return {
    id: result.id,
    title: result.title,
    type: result.type,
    url: result.url,
    description: result.description,
    datetime: result.datetime,
  };
}

const EMPTY_SEARCH_PAGE = { status: 200, page_count: 1, item_count: 0, total_count: 0, truncated: false, items: [] };

async function toolSearch(args) {
  const text = args.q === undefined || args.q === null ? '' : String(args.q);
  if (text === '') return { ...EMPTY_SEARCH_PAGE, items: [] };
  const filters = { q: text };
  if (args.titles_only !== undefined && args.titles_only !== null) filters.titles_only = args.titles_only;
  if (args.all_words !== undefined && args.all_words !== null) filters.all_words = args.all_words;
  if (args.project_id !== undefined && args.project_id !== null && args.project_id !== '') filters.project_id = args.project_id;
  return collectPages('/search.json', { ...args, query: filters }, 'results', pickSearchResult);
}

function withNote(payload, note) {
  payload.saved_to = null;
  payload.note = note;
  return payload;
}

async function toolAttachment(args) {
  const raw = args.attachment_id;
  if (raw === undefined || raw === null || raw === '') {
    throw badParams('Required Redmine ID/identifier value is missing');
  }
  const id = String(raw);
  if (!DIGITS.test(id)) throw badParams('attachment_id must contain only digits');
  const payload = await getResource(`/attachments/${id}.json`);
  if (args.download === false || payload.ok !== true) return payload;
  const meta = payload.body && typeof payload.body === 'object' ? payload.body.attachment : null;
  if (!meta || typeof meta !== 'object') return payload;
  const contentUrl = meta.content_url;
  if (contentUrl === undefined || contentUrl === null || contentUrl === '') return payload;

  let parsed;
  try {
    parsed = new URL(String(contentUrl));
  } catch {
    return withNote(payload, 'Download skipped: content_url is not a valid URL.');
  }
  if (parsed.host !== new URL(config.redmineUrl).host) {
    return withNote(payload, 'Download skipped: content_url is on a different host.');
  }
  if (Number(meta.filesize) > MAX_ATTACHMENT_BYTES) {
    return withNote(payload, `Download skipped: file is larger than ${MAX_ATTACHMENT_BYTES} bytes.`);
  }
  const response = await redmineGet(String(contentUrl));
  if (!response.ok) return withNote(payload, `Download failed: HTTP ${response.status}.`);
  const data = Buffer.from(await response.arrayBuffer());
  const dir = path.resolve(config.downloadDir);
  const safeName = String(meta.filename).replace(UNSAFE_FILENAME_CHARS, '_');
  await fs.promises.mkdir(dir, { recursive: true });
  const savedTo = path.join(dir, `${id}-${safeName}`);
  await fs.promises.writeFile(savedTo, data);
  payload.saved_to = savedTo;
  payload.saved_bytes = data.length;
  return payload;
}

function pickIdName(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    id: value.id !== undefined ? value.id : null,
    name: value.name !== undefined ? value.name : null,
  };
}

function roundHours(value) {
  return Math.round(value * 100) / 100;
}

function optionalStringArg(args, name) {
  const value = args[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw badParams(`${name} must be a string`);
  return value;
}

function timeEntriesFilters(args) {
  const filters = {};
  const userId = optionalStringArg(args, 'user_id');
  if (userId !== undefined) {
    if (userId !== 'me' && !DIGITS.test(userId)) throw badParams('user_id must be digits or "me"');
    filters.user_id = userId;
  }
  const issueId = optionalStringArg(args, 'issue_id');
  if (issueId !== undefined) {
    if (!DIGITS.test(issueId)) throw badParams('issue_id must contain only digits');
    const issueNumber = Number(issueId);
    if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) throw badParams('issue_id must be a positive integer within the safe range');
    filters.issue_id = issueId;
  }
  const projectId = optionalStringArg(args, 'project_id');
  if (projectId !== undefined) {
    const validDigits = DIGITS.test(projectId);
    const validIdentifier = /^[A-Za-z0-9_-]+$/.test(projectId);
    if (!validDigits && !validIdentifier) throw badParams('project_id must be digits or a project identifier (letters, digits, -, _)');
    filters.project_id = projectId;
  }
  const from = optionalStringArg(args, 'from');
  if (from !== undefined) {
    if (!isValidDateString(from)) throw badParams('from must be a valid date in YYYY-MM-DD format');
    filters.from = from;
  }
  const to = optionalStringArg(args, 'to');
  if (to !== undefined) {
    if (!isValidDateString(to)) throw badParams('to must be a valid date in YYYY-MM-DD format');
    filters.to = to;
  }
  if (from !== undefined && to !== undefined && from > to) throw badParams('from must not be later than to');
  return filters;
}

function timeEntriesSliceOption(args, name, fallback, minimum, maximum) {
  const value = args[name];
  if (value === undefined || value === null) return fallback;
  const tooHigh = maximum !== null && value > maximum;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || tooHigh) {
    const range = maximum === null ? `an integer >= ${minimum}` : `an integer between ${minimum} and ${maximum}`;
    throw badParams(`${name} must be ${range}`);
  }
  return value;
}

async function fetchIssueSubjects(issueIds) {
  const subjects = new Map();
  for (let index = 0; index < issueIds.length; index += 100) {
    const chunk = issueIds.slice(index, index + 100);
    try {
      const response = await redmineGet(buildUrl('/issues.json', {
        issue_id: chunk.join(','),
        status_id: '*',
        limit: 100,
      }));
      if (!response.ok) continue;
      const body = parseBodyText(await response.text());
      const issues = body && Array.isArray(body.issues) ? body.issues : [];
      for (const issue of issues) {
        if (!issue || issue.id === undefined || issue.id === null) continue;
        subjects.set(String(issue.id), issue.subject !== undefined && issue.subject !== null ? String(issue.subject) : null);
      }
    } catch {
      continue;
    }
  }
  return subjects;
}

function entryIssueId(entry) {
  const issue = entry && entry.issue && typeof entry.issue === 'object' ? entry.issue : null;
  return issue && issue.id !== undefined && issue.id !== null ? issue.id : null;
}

function compareTimeEntries(a, b) {
  const dateA = a && a.spent_on !== undefined && a.spent_on !== null ? String(a.spent_on) : '';
  const dateB = b && b.spent_on !== undefined && b.spent_on !== null ? String(b.spent_on) : '';
  if (dateA < dateB) return -1;
  if (dateA > dateB) return 1;
  const idA = Number(a && a.id);
  const idB = Number(b && b.id);
  if (Number.isFinite(idA) && Number.isFinite(idB) && idA !== idB) return idA - idB;
  const rawA = String(a && a.id);
  const rawB = String(b && b.id);
  if (rawA < rawB) return -1;
  if (rawA > rawB) return 1;
  return 0;
}

function mapTimeEntry(entry, subjects) {
  const issueId = entryIssueId(entry);
  let issue = null;
  if (issueId !== null) {
    const subject = subjects.has(String(issueId)) ? subjects.get(String(issueId)) : null;
    issue = { id: issueId, subject };
  }
  return {
    id: entry && entry.id !== undefined ? entry.id : null,
    spent_on: entry && entry.spent_on !== undefined ? entry.spent_on : null,
    hours: entry && entry.hours !== undefined ? entry.hours : null,
    user: pickIdName(entry && entry.user),
    issue,
    project: pickIdName(entry && entry.project),
    activity: pickIdName(entry && entry.activity),
    comments: entry && entry.comments !== undefined ? entry.comments : null,
  };
}

async function toolTimeEntries(args) {
  const filters = timeEntriesFilters(args);
  const limit = timeEntriesSliceOption(args, 'limit', 25, 1, 100);
  const sliceOffset = timeEntriesSliceOption(args, 'offset', 0, 0, null);

  const MAX_ENTRIES = 1000;
  const MAX_PAGES = 10;
  const PAGE_LIMIT = 100;
  const entries = [];
  let pageOffset = 0;
  let pages = 0;
  let totalCount = null;
  let partialError = false;

  while (pages < MAX_PAGES && entries.length < MAX_ENTRIES) {
    const response = await redmineGet(buildUrl('/time_entries.json', { ...filters, limit: PAGE_LIMIT, offset: pageOffset }));
    if (!response.ok) {
      if (pages === 0) {
        return {
          ok: false,
          status: response.status,
          statusText: response.statusText,
          headers: keptHeaders(response.headers),
          body: parseBodyText(await response.text()),
        };
      }
      partialError = true;
      break;
    }
    const body = parseBodyText(await response.text());
    pages += 1;
    if (body && typeof body.total_count === 'number') totalCount = body.total_count;
    const pageEntries = body && Array.isArray(body.time_entries) ? body.time_entries : [];
    if (pageEntries.length === 0) break;
    for (const entry of pageEntries) {
      if (entries.length >= MAX_ENTRIES) break;
      entries.push(entry);
    }
    pageOffset += pageEntries.length;
    if (pageEntries.length < PAGE_LIMIT) break;
    if (totalCount !== null && entries.length >= totalCount) break;
  }

  const fetched = entries.length;
  const totalCountOut = totalCount !== null ? totalCount : fetched;
  const complete = !partialError && (totalCount === null ? fetched < MAX_ENTRIES : totalCount <= fetched);

  const issueIds = [];
  const seenIssueIds = new Set();
  let totalSum = 0;
  const issueTotals = new Map();
  for (const entry of entries) {
    const hoursValue = Number(entry && entry.hours);
    const hours = Number.isFinite(hoursValue) ? hoursValue : 0;
    totalSum += hours;
    const issueId = entryIssueId(entry);
    if (issueId !== null) {
      const key = String(issueId);
      if (!seenIssueIds.has(key)) {
        seenIssueIds.add(key);
        issueIds.push(issueId);
      }
    }
    const groupKey = issueId === null ? 'null' : String(issueId);
    const existing = issueTotals.get(groupKey);
    if (existing) {
      existing.hours += hours;
    } else {
      issueTotals.set(groupKey, { issue_id: issueId, hours });
    }
  }

  const subjects = issueIds.length > 0 ? await fetchIssueSubjects(issueIds) : new Map();
  const byIssue = [...issueTotals.values()]
    .sort((a, b) => {
      if (b.hours !== a.hours) return b.hours - a.hours;
      if (a.issue_id === null) return 1;
      if (b.issue_id === null) return -1;
      return String(a.issue_id).localeCompare(String(b.issue_id));
    })
    .map((group) => ({
      issue_id: group.issue_id,
      subject: group.issue_id === null ? null : (subjects.has(String(group.issue_id)) ? subjects.get(String(group.issue_id)) : null),
      hours: roundHours(group.hours),
    }));

  const sorted = entries.slice().sort(compareTimeEntries);
  const slice = sorted.slice(sliceOffset, sliceOffset + limit).map((entry) => mapTimeEntry(entry, subjects));

  return {
    total_count: totalCountOut,
    fetched,
    complete,
    total_hours: roundHours(totalSum),
    by_issue: byIssue,
    offset: sliceOffset,
    limit,
    time_entries: slice,
  };
}

const TOOL_HANDLERS = {
  redmine_current_user: toolCurrentUser,
  redmine_search: toolSearch,
  redmine_issues: (args) => toolResourceAction('redmine_issues', args),
  redmine_projects: (args) => toolResourceAction('redmine_projects', args),
  redmine_issue_statuses: toolIssueStatuses,
  redmine_attachments: toolAttachment,
  redmine_time_entries: toolTimeEntries,
};

// Write handlers are only exposed when config.allowWrite is true (REDMINE_ALLOW_WRITE=1).
function isValidDateString(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function compareTimeEntry(entry, requested) {
  const mismatches = [];
  const issue = entry && typeof entry === 'object' && entry.issue ? entry.issue : null;
  const gotIssueId = issue && issue.id !== undefined && issue.id !== null ? String(issue.id) : 'missing';
  if (gotIssueId !== String(requested.issue_id)) {
    mismatches.push(`issue.id: expected ${requested.issue_id}, got ${gotIssueId}`);
  }
  const gotHours = entry && typeof entry === 'object' ? Number(entry.hours) : NaN;
  if (!Number.isFinite(gotHours) || Math.abs(gotHours - requested.hours) >= 0.005) {
    mismatches.push(`hours: expected ${requested.hours}, got ${entry && entry.hours !== undefined ? entry.hours : 'missing'}`);
  }
  const activity = entry && typeof entry === 'object' && entry.activity ? entry.activity : null;
  const gotActivityId = activity && activity.id !== undefined && activity.id !== null ? String(activity.id) : 'missing';
  if (gotActivityId !== String(requested.activity_id)) {
    mismatches.push(`activity.id: expected ${requested.activity_id}, got ${gotActivityId}`);
  }
  if (requested.spent_on !== undefined) {
    const gotSpentOn = entry && entry.spent_on !== undefined && entry.spent_on !== null ? String(entry.spent_on) : 'missing';
    if (gotSpentOn !== requested.spent_on) {
      mismatches.push(`spent_on: expected ${requested.spent_on}, got ${gotSpentOn}`);
    }
  }
  if (requested.comments !== undefined) {
    const gotComments = entry && entry.comments !== undefined && entry.comments !== null ? String(entry.comments) : '';
    if (gotComments !== requested.comments) {
      mismatches.push(`comments: expected ${requested.comments}, got ${gotComments}`);
    }
  }
  return mismatches;
}

async function toolTimeLog(args) {
  const rawIssueId = args.issue_id;
  if (rawIssueId === undefined || rawIssueId === null || rawIssueId === '') {
    throw badParams('Required Redmine ID/identifier value is missing');
  }
  const issueId = String(rawIssueId);
  if (!DIGITS.test(issueId)) throw badParams('issue_id must contain only digits');
  const issueNumber = Number(issueId);
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) throw badParams('issue_id must be a positive integer within the safe range');

  const hours = args.hours;
  if (hours === undefined) throw badParams('hours is required');
  if (typeof hours !== 'number' || !Number.isFinite(hours)) throw badParams('hours must be a number');
  const hoursNumber = hours;
  if (hoursNumber <= 0) throw badParams('hours must be greater than 0');
  if (hoursNumber > 24) throw badParams('hours must be at most 24');

  if (args.activity_id === undefined || args.activity_id === null || args.activity_id === '') {
    throw badParams('activity_id is required');
  }
  const activityId = Number(args.activity_id);
  if (typeof args.activity_id === 'boolean' || !Number.isInteger(activityId) || activityId < 1) {
    throw badParams('activity_id must be a positive integer');
  }

  let spentOn;
  if (args.spent_on !== undefined) {
    if (typeof args.spent_on !== 'string' || !isValidDateString(args.spent_on)) {
      throw badParams('spent_on must be a valid date in YYYY-MM-DD format');
    }
    spentOn = args.spent_on;
  }

  let comments;
  if (args.comments !== undefined && args.comments !== null) {
    comments = String(args.comments);
    if (comments.length > 1024) throw badParams('comments must be at most 1024 characters');
  }

  const requested = {
    issue_id: String(issueNumber),
    hours: hoursNumber,
    activity_id: activityId,
    spent_on: spentOn,
    comments,
  };
  const body = { issue_id: issueNumber, hours: hoursNumber, activity_id: activityId };
  if (spentOn !== undefined) body.spent_on = spentOn;
  if (comments !== undefined) body.comments = comments;

  const response = await writeResource('POST', '/time_entries.json', { time_entry: body });
  if (!response.ok) {
    const errorBody = response.body && typeof response.body === 'object' ? response.body.errors : undefined;
    return {
      created: false,
      status: response.status,
      errors: errorBody !== undefined ? errorBody : response.body,
    };
  }

  const posted = response.body && typeof response.body === 'object' ? response.body.time_entry : null;
  const createdId = posted && posted.id !== undefined && posted.id !== null ? String(posted.id) : null;
  if (createdId === null) {
    return {
      created: true,
      verified: false,
      time_entry: posted,
      mismatches: ['verification skipped: no id in response'],
    };
  }
  let verify;
  try {
    verify = await getResource(`/time_entries/${encodeURIComponent(createdId)}.json`);
  } catch (error) {
    return {
      created: true,
      verified: false,
      time_entry: posted,
      mismatches: ['verification read failed: ' + error.message],
    };
  }
  if (!verify.ok) {
    return {
      created: true,
      verified: false,
      time_entry: posted,
      mismatches: [`verification read failed: HTTP ${verify.status}`],
    };
  }
  const entry = verify.body && typeof verify.body === 'object' ? verify.body.time_entry : null;
  const mismatches = compareTimeEntry(entry, requested);
  return {
    created: true,
    verified: mismatches.length === 0,
    time_entry: entry !== null && entry !== undefined ? entry : posted,
    mismatches,
  };
}

function normalizeNotes(value) {
  return String(value).replace(/\r\n/g, '\n');
}

function truncateForMessage(value) {
  const text = String(value);
  if (text.length <= 80) return text;
  return text.slice(0, 77) + '...';
}

function issueJournals(payload) {
  const issue = payload && payload.body && typeof payload.body === 'object' ? payload.body.issue : null;
  if (!issue || typeof issue !== 'object' || !Array.isArray(issue.journals)) return [];
  return issue.journals;
}

function hasNotes(journal) {
  return journal && typeof journal === 'object' && typeof journal.notes === 'string' && journal.notes.length > 0;
}

function compareJournal(journal, requested) {
  const mismatches = [];
  const expectedNotes = normalizeNotes(requested.notes);
  const gotNotes = journal && journal.notes !== undefined && journal.notes !== null ? normalizeNotes(journal.notes) : '';
  if (gotNotes !== expectedNotes) {
    mismatches.push(`notes: expected ${truncateForMessage(expectedNotes)}, got ${truncateForMessage(gotNotes)}`);
  }
  const gotPrivate = journal && journal.private_notes === true;
  if (gotPrivate !== requested.private_notes) {
    mismatches.push(`private_notes: expected ${requested.private_notes}, got ${gotPrivate}`);
  }
  return mismatches;
}

async function toolIssueAddNote(args) {
  const rawIssueId = args.issue_id;
  if (rawIssueId === undefined || rawIssueId === null || rawIssueId === '') {
    throw badParams('Required Redmine ID/identifier value is missing');
  }
  if (typeof rawIssueId !== 'string') throw badParams('issue_id must contain only digits');
  const issueId = rawIssueId;
  if (!DIGITS.test(issueId)) throw badParams('issue_id must contain only digits');
  const issueNumber = Number(issueId);
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) throw badParams('issue_id must be a positive integer within the safe range');

  const notes = args.notes;
  if (typeof notes !== 'string' || notes.trim() === '') {
    throw badParams('notes must be a non-empty string');
  }
  if (notes.length > 65535) throw badParams('notes must be at most 65535 characters');

  let privateNotes = false;
  if (args.private_notes !== undefined) {
    if (typeof args.private_notes !== 'boolean') throw badParams('private_notes must be a boolean');
    privateNotes = args.private_notes;
  }

  const requested = { notes, private_notes: privateNotes };
  const issuePath = `/issues/${encodeURIComponent(issueId)}.json`;

  let before;
  try {
    before = await getResource(issuePath, { include: 'journals' });
  } catch (error) {
    return {
      created: false,
      status: 0,
      errors: 'issue read failed: ' + (error && error.message ? error.message : String(error)),
    };
  }
  if (!before.ok) {
    const errorBody = before.body && typeof before.body === 'object' ? before.body.errors : undefined;
    return {
      created: false,
      status: before.status,
      errors: errorBody !== undefined ? errorBody : before.body,
    };
  }

  const existingJournals = issueJournals(before);
  let lastJournalId = 0;
  for (const journal of existingJournals) {
    const id = journal && journal.id !== undefined && journal.id !== null ? Number(journal.id) : NaN;
    if (Number.isFinite(id) && id > lastJournalId) lastJournalId = id;
  }

  const issueBody = { notes };
  if (privateNotes) issueBody.private_notes = true;
  let response;
  try {
    response = await writeResource('PUT', issuePath, { issue: issueBody });
  } catch (error) {
    return {
      created: false,
      status: 0,
      errors: 'write failed: ' + (error && error.message ? error.message : String(error)),
    };
  }
  if (!response.ok) {
    const errorBody = response.body && typeof response.body === 'object' ? response.body.errors : undefined;
    return {
      created: false,
      status: response.status,
      errors: errorBody !== undefined ? errorBody : response.body,
    };
  }

  let verify;
  try {
    verify = await getResource(issuePath, { include: 'journals' });
  } catch (error) {
    return {
      created: true,
      verified: false,
      journal: null,
      mismatches: ['verification read failed: ' + (error && error.message ? error.message : String(error))],
    };
  }
  if (!verify.ok) {
    return {
      created: true,
      verified: false,
      journal: null,
      mismatches: [`verification read failed: HTTP ${verify.status}`],
    };
  }

  const newJournals = issueJournals(verify).filter((journal) => {
    if (!hasNotes(journal)) return false;
    const id = journal && journal.id !== undefined && journal.id !== null ? Number(journal.id) : NaN;
    return Number.isFinite(id) && id > lastJournalId;
  });

  const mismatches = [];
  let journal = null;
  if (newJournals.length === 0) {
    mismatches.push('no new journal with notes found');
  } else if (newJournals.length > 1) {
    mismatches.push(`expected exactly 1 new journal with notes, got ${newJournals.length}`);
  } else {
    journal = newJournals[0];
    mismatches.push(...compareJournal(journal, requested));
  }

  return {
    created: true,
    verified: mismatches.length === 0,
    journal,
    mismatches,
  };
}

const WRITE_HANDLERS = {
  redmine_time_log: toolTimeLog,
  redmine_issue_add_note: toolIssueAddNote,
};

function okResponse(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function errorResponse(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function toolResultContent(payload) {
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
}

async function dispatch(message) {
  const isMessageObject = message !== null && typeof message === 'object' && !Array.isArray(message);
  const id = isMessageObject && 'id' in message ? message.id : null;
  if (!isMessageObject || typeof message.method !== 'string') {
    return errorResponse(id, -32600, 'Invalid Request');
  }
  if (!('id' in message)) return null;

  const { method } = message;
  try {
    if (method === 'initialize') {
      return okResponse(message.id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {}, logging: {} },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions: '',
      });
    }
    if (method === 'ping') return okResponse(message.id, {});
    if (method === 'tools/list') {
      return okResponse(message.id, { tools: availableTools() });
    }
    if (method === 'tools/call') {
      const params = message.params && typeof message.params === 'object' && !Array.isArray(message.params) ? message.params : {};
      const name = params.name;
      const settings = readToolSettings();
      let handler = null;
      if (Object.prototype.hasOwnProperty.call(TOOL_HANDLERS, name) && toolVisible(name, settings)) {
        handler = TOOL_HANDLERS[name];
      }
      if (
        !handler &&
        WRITE_TOOL_NAMES.has(name) &&
        toolVisible(name, settings) &&
        Object.prototype.hasOwnProperty.call(WRITE_HANDLERS, name)
      ) {
        handler = WRITE_HANDLERS[name];
      }
      if (!handler) throw badParams(`Unknown tool: ${name}`);
      const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
      return okResponse(message.id, toolResultContent(await handler(args)));
    }
    throw new RequestError(-32601, `Method not found: ${method}`);
  } catch (error) {
    if (error instanceof RequestError) return errorResponse(message.id, error.code, error.message);
    return errorResponse(message.id, -32603, error && error.message ? error.message : String(error));
  }
}

function startHttpServer() {
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const send = (status, body, headers) => {
      response.writeHead(status, headers || {});
      response.end(body);
    };

    if (url.pathname === '/health') {
      send(200, 'ok');
      return;
    }
    if (request.headers.authorization !== `Bearer ${config.token}`) {
      send(401);
      return;
    }
    if (url.pathname !== '/mcp') {
      send(404);
      return;
    }
    if (request.method === 'DELETE') {
      send(200);
      return;
    }
    if (request.method !== 'POST') {
      send(405, undefined, { Allow: 'POST, DELETE' });
      return;
    }

    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    let message;
    try {
      message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      send(400, JSON.stringify(errorResponse(null, -32700, 'Parse error')), { 'Content-Type': 'application/json' });
      return;
    }

    try {
      if (Array.isArray(message)) {
        const answers = (await Promise.all(message.map((entry) => dispatch(entry)))).filter((answer) => answer !== null);
        if (answers.length === 0) {
          send(202);
          return;
        }
        send(200, JSON.stringify(answers), { 'Content-Type': 'application/json' });
      } else {
        const answer = await dispatch(message);
        if (answer === null) {
          send(202);
          return;
        }
        send(200, JSON.stringify(answer), { 'Content-Type': 'application/json' });
      }
    } catch (error) {
      send(500, JSON.stringify(errorResponse(null, -32603, error && error.message ? error.message : String(error))), {
        'Content-Type': 'application/json',
      });
    }
  });
  server.listen(config.port, config.host, () => {
    console.error(`${SERVER_NAME} http on ${config.host}:${config.port}`);
  });
}

const FRAME_HEADER = Buffer.from('content-length:');
const FRAME_BOUNDARY = Buffer.from('\r\n\r\n');

function startStdioServer() {
  let pendingBuffer = Buffer.alloc(0);
  let pendingRequests = 0;
  let inputEnded = false;

  const finishIfIdle = () => {
    if (!inputEnded || pendingRequests > 0) return;
    process.stdout.write('', () => process.exit(0));
  };

  const writeAnswer = (answer, framed) => {
    const text = JSON.stringify(answer);
    if (framed) {
      process.stdout.write(`Content-Length: ${Buffer.byteLength(text, 'utf8')}\r\n\r\n${text}`);
    } else {
      process.stdout.write(`${text}\n`);
    }
  };

  const handleMessage = (message, framed) => {
    pendingRequests += 1;
    dispatch(message)
      .then((answer) => {
        if (answer !== null) writeAnswer(answer, framed);
      })
      .catch((error) => {
        writeAnswer(errorResponse(null, -32603, error && error.message ? error.message : String(error)), framed);
      })
      .then(() => {
        pendingRequests -= 1;
        finishIfIdle();
      });
  };

  const handleRaw = (raw, framed) => {
    let message;
    try {
      message = JSON.parse(raw);
    } catch (error) {
      writeAnswer(errorResponse(null, -32700, `Parse error: ${error.message}`), framed);
      return;
    }
    handleMessage(message, framed);
  };

  const startsWithFrameHeader = () =>
    pendingBuffer.length >= FRAME_HEADER.length
    && pendingBuffer.subarray(0, FRAME_HEADER.length).toString('latin1').toLowerCase() === 'content-length:';

  const drain = () => {
    for (;;) {
      if (startsWithFrameHeader()) {
        const boundary = pendingBuffer.indexOf(FRAME_BOUNDARY);
        if (boundary === -1) return;
        const header = pendingBuffer.subarray(0, boundary).toString('latin1');
        const match = /content-length:\s*(\d+)/i.exec(header);
        const bodyStart = boundary + FRAME_BOUNDARY.length;
        if (!match) {
          pendingBuffer = pendingBuffer.subarray(bodyStart);
          continue;
        }
        const length = Number(match[1]);
        if (pendingBuffer.length < bodyStart + length) return;
        const raw = pendingBuffer.subarray(bodyStart, bodyStart + length).toString('utf8');
        pendingBuffer = pendingBuffer.subarray(bodyStart + length);
        handleRaw(raw, true);
        continue;
      }
      const newline = pendingBuffer.indexOf(0x0a);
      if (newline === -1) return;
      const raw = pendingBuffer.subarray(0, newline).toString('utf8').trim();
      pendingBuffer = pendingBuffer.subarray(newline + 1);
      if (!raw) continue;
      handleRaw(raw, false);
    }
  };

  process.stdin.on('data', (chunk) => {
    pendingBuffer = Buffer.concat([pendingBuffer, chunk]);
    drain();
  });
  process.stdin.on('end', () => {
    inputEnded = true;
    finishIfIdle();
  });
  process.stdin.resume();
}

function main() {
  const transport = pickTransport(process.argv.slice(2), process.env);
  config = loadConfig(process.env);
  if (!config.redmineUrl) {
    console.error('Missing REDMINE_URL in the MCP server config environment.');
    process.exit(1);
  }
  if (!config.apiKey) {
    console.error('Missing REDMINE_API_KEY in the MCP server config environment.');
    process.exit(1);
  }
  if (transport === 'http') {
    if (!config.token) {
      console.error('REDMINE_MCP_TOKEN is required');
      process.exit(1);
    }
    startHttpServer();
  } else {
    startStdioServer();
  }
}

main();
