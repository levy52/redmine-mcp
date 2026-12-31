import { connectHost } from '@openchamber/sdk';
import {
  applyHostReady,
  mountBadge,
  mountBanner,
  mountButton,
  mountCheckbox,
  mountEmpty,
  mountList,
  mountSearchField,
  mountSelect,
  mountSpinner,
  mountTabs,
  mountTextField,
  type BannerHandle,
  type ButtonHandle,
  type CheckboxHandle,
  type ListHandle,
  type SearchFieldHandle,
  type SelectHandle,
  type TabsHandle,
  type TextFieldHandle,
} from '@openchamber/sdk/ui';

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Redmine: missing root');

type IssueRow = {
  id: number;
  subject: string;
  project: string;
  tracker: string;
  status: string;
  priority: string;
  assigned_to: string;
  created_on: string | null;
  updated_on: string | null;
  due_date: string | null;
};

type WatchRow = {
  issueId: number;
  sessionId: string;
  fromJournal: number | null;
  flags: string[];
  createdAt: string | null;
  lastCycle: string | null;
  consecutiveErrors: number;
  errorNotified: boolean;
};

type SessionRow = {
  id: string;
  title: string;
  projectId: string;
  projectName: string;
  directory: string;
  updatedAt: number;
  archivedAt: number | null;
};

type RichError = Error & { hint?: string; detail?: string };

const state = {
  started: false,
  surface: 'panel',
  user: null as { id?: number; login?: string; name?: string } | null,
  issues: [] as IssueRow[],
  totalCount: 0,
  truncated: false,
  mine: true,
  query: '',
  loadToken: 0,
  detailToken: 0,
  attachmentToken: 0,
  selectedIssueId: null as number | null,
  detail: null as any,
  watches: [] as WatchRow[],
  sessions: [] as SessionRow[],
  sessionsError: '',
  subjectCache: new Map<number, string>(),
  noticeTimer: null as ReturnType<typeof setTimeout> | null,
  activeTab: 'issues' as 'issues' | 'watches',
  issueNumber: '',
  selectedSessionId: null as string | null,
};

const RELATION_LABELS: Record<string, string> = {
  relates: 'Relates to',
  duplicates: 'Duplicates',
  duplicated: 'Duplicated by',
  blocks: 'Blocks',
  blocked: 'Blocked by',
  precedes: 'Precedes',
  follows: 'Follows',
  copied_to: 'Copied to',
  copied_from: 'Copied from',
};

const CSS = `
*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:var(--oc-bg);color:var(--oc-fg);font-family:var(--oc-font);font-size:1rem;line-height:1.5}body{overflow-wrap:anywhere}button,input,textarea,select{font:inherit}[hidden]{display:none!important}
.rm-app{max-width:1160px;margin:0 auto;padding:16px;display:flex;flex-direction:column;gap:16px;min-width:0}
.rm-header{display:flex;flex-direction:column;gap:8px;min-width:0}
.rm-title-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
.rm-title-row h1{margin:0;font-size:clamp(22px,4vw,30px);font-weight:650;letter-spacing:-.03em}
.rm-user{color:var(--oc-muted);font-size:12px;min-height:1em}
.rm-tabs:empty{display:none}
.rm-panel{display:flex;flex-direction:column;gap:16px;min-width:0}
.rm-toolbar{display:flex;flex-direction:column;gap:8px;min-width:0}
.rm-summary{color:var(--oc-muted);font-size:12px}
.rm-card{min-width:0;background:color-mix(in srgb,var(--oc-fg) 4%,transparent);border-radius:var(--oc-radius);padding:16px;display:flex;flex-direction:column;gap:12px}
.rm-card h2,.rm-card h3{margin:0;font-size:14px;font-weight:600}
.rm-form-grid{display:grid;gap:12px;grid-template-columns:minmax(0,1fr);align-items:start}
.rm-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0;position:sticky;top:0;z-index:20;background:var(--oc-bg);padding:6px 0}
.rm-stack{display:flex;flex-direction:column;gap:12px;min-width:0}
.rm-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
.rm-muted{color:var(--oc-muted);font-size:12px}
.rm-section{border-top:1px solid var(--oc-border);padding-top:14px;display:flex;flex-direction:column;gap:10px;min-width:0}
.rm-section:first-child{border-top:0;padding-top:0}
.rm-kv{display:grid;grid-template-columns:minmax(110px,auto) minmax(0,1fr);gap:4px 14px;margin:0;font-size:13px}
.rm-kv dt{color:var(--oc-muted)}.rm-kv dd{margin:0;min-width:0}
.rm-rich{white-space:pre-wrap;min-width:0}.rm-rich a{color:var(--oc-primary-text)}
.rm-entry{border-top:1px solid var(--oc-border);padding-top:10px;display:flex;flex-direction:column;gap:6px;min-width:0}.rm-entry:first-child{border-top:0;padding-top:0}
.rm-entry-head{display:flex;flex-wrap:wrap;gap:8px;font-size:12px;color:var(--oc-muted)}
.rm-changes{margin:0;padding-left:18px;font-size:12px;color:var(--oc-muted)}
.rm-attachment-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0;border:1px solid var(--oc-border);border-radius:calc(var(--oc-radius) - 2px);padding:6px 8px}
.rm-attachment-name{min-width:0;flex:1;font-size:13px;overflow-wrap:anywhere}
.rm-attachment-preview img{max-width:100%;height:auto;border-radius:calc(var(--oc-radius) - 2px);cursor:zoom-in}
.rm-attachment-preview pre{white-space:pre-wrap;overflow-wrap:anywhere;font:11px/1.6 var(--oc-mono);background:var(--oc-muted-surface);padding:10px;border-radius:calc(var(--oc-radius) - 2px);max-height:360px;overflow:auto}
.rm-watch-row{border:1px solid var(--oc-border);border-radius:calc(var(--oc-radius) - 2px);padding:12px;display:flex;flex-direction:column;gap:8px;min-width:0}
.rm-watch-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap;min-width:0}
.rm-watch-title{font-weight:600;font-size:14px;min-width:0}.rm-watch-meta{color:var(--oc-muted);font-size:12px}
.rm-watch-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.rm-lightbox{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.82);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px}
.rm-lightbox img{max-width:100%;max-height:80vh;border-radius:calc(var(--oc-radius) - 2px)}
@container(min-width:620px){.rm-form-grid{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}}
@media(min-width:760px){.rm-app{padding:24px;gap:20px}}
`;
if (!document.getElementById('rm-style')) {
  const style = document.createElement('style');
  style.id = 'rm-style';
  style.textContent = CSS;
  document.head.append(style);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function formatDate(value: unknown): string {
  if (!value) return '—';
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  try {
    return date.toLocaleString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return text;
  }
}

function formatHours(value: unknown, totalValue: unknown): string {
  const hasValue = typeof value === 'number' && Number.isFinite(value);
  const hasTotal = typeof totalValue === 'number' && Number.isFinite(totalValue);
  if (!hasValue && !hasTotal) return '—';
  if (hasValue && hasTotal && totalValue !== value) return `${value} h (total ${totalValue} h)`;
  if (hasValue) return `${value} h`;
  return `${totalValue} h`;
}

function formatSize(bytes: unknown): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isNumberQuery(value: string): boolean {
  return /^#?\d+$/.test(value);
}

function numberFromQuery(value: string): number {
  return Number(value.replace(/^#/, ''));
}

async function serviceJson(method: string, path: string, query?: Record<string, string>, body?: unknown): Promise<any> {
  const request: any = { method, path };
  if (query) request.query = query;
  if (body !== undefined) request.body = JSON.stringify(body);
  const result: any = await host.serviceRequest(request);
  let parsed: any = null;
  if (result.body) {
    try { parsed = JSON.parse(result.body); } catch { parsed = null; }
  }
  if (result.status !== 200) {
    const error = new Error((parsed && typeof parsed.error === 'string' && parsed.error) || `HTTP ${result.status}`) as RichError;
    if (parsed && typeof parsed.hint === 'string') error.hint = parsed.hint;
    if (parsed && typeof parsed.detail === 'string') error.detail = parsed.detail;
    throw error;
  }
  if (!parsed) throw new Error('The extension service returned invalid JSON.');
  return parsed;
}

let userLine: HTMLElement;
let refreshButton: ButtonHandle;
let errorSlot: HTMLElement;
let errorBanner: BannerHandle;
let noticeSlot: HTMLElement;
let noticeBanner: BannerHandle;
let tabsHandle: TabsHandle;
let issuesPanel: HTMLElement;
let detailPanel: HTMLElement;
let watchesPanel: HTMLElement;
let listSummary: HTMLElement;
let listRoot: HTMLElement;
let listHandle: ListHandle;
let searchHandle: SearchFieldHandle;
let mineHandle: CheckboxHandle;
let lightbox: HTMLElement;
let lightboxImage: HTMLImageElement;
let issueField: TextFieldHandle;
let myIssueSelect: SelectHandle;
let sessionSelect: SelectHandle;
let watchSubmit: ButtonHandle;
let sessionsNote: HTMLElement;
let watchesSummary: HTMLElement;
let watchesList: HTMLElement;
let watchRowCleanup: Array<() => void> = [];

function clearError(): void {
  errorSlot.hidden = true;
}

function showError(error: RichError | Error): void {
  errorSlot.hidden = false;
  const title = error && error.message ? String(error.message) : 'Something went wrong.';
  const body = [error && (error as RichError).hint, error && (error as RichError).detail].filter(Boolean).join(' — ');
  errorBanner.update({ tone: 'error', title, body });
}

function clearNotice(): void {
  if (state.noticeTimer) {
    clearTimeout(state.noticeTimer);
    state.noticeTimer = null;
  }
  noticeSlot.hidden = true;
}

function showNotice(message: string): void {
  clearNotice();
  noticeSlot.hidden = false;
  noticeBanner.update({ tone: 'success', title: message, body: '' });
  state.noticeTimer = setTimeout(() => {
    state.noticeTimer = null;
    noticeSlot.hidden = true;
  }, 3000);
}

function mountUi(): void {
  root!.replaceChildren();
  const app = el('main', 'rm-app');
  root!.append(app);

  const header = el('header', 'rm-header');
  const titleRow = el('div', 'rm-title-row');
  titleRow.append(el('h1', '', 'Redmine'));
  const refreshHolder = el('div');
  refreshButton = mountButton(refreshHolder, {
    label: 'Refresh',
    variant: 'outline',
    size: 'sm',
    onClick: () => { void refreshAll({ reloadDetail: true }); },
  });
  titleRow.append(refreshHolder);
  userLine = el('div', 'rm-user');
  header.append(titleRow, userLine);
  app.append(header);

  errorSlot = el('div');
  errorSlot.hidden = true;
  errorBanner = mountBanner(errorSlot, { tone: 'error', title: '', body: '' });
  app.append(errorSlot);

  noticeSlot = el('div');
  noticeSlot.hidden = true;
  noticeBanner = mountBanner(noticeSlot, { tone: 'success', title: '', body: '' });
  app.append(noticeSlot);

  const tabsHolder = el('div', 'rm-tabs');
  tabsHandle = mountTabs(tabsHolder, {
    items: [
      { id: 'issues', label: 'Issues' },
      { id: 'watches', label: 'Pilnowane zadania', count: 0 },
    ],
    activeId: 'issues',
    onChange: (id) => {
      state.activeTab = id === 'watches' ? 'watches' : 'issues';
      tabsHandle.update({ activeId: state.activeTab });
      if (state.activeTab === 'watches') showWatchesView();
      else showIssuesView();
    },
  });
  app.append(tabsHolder);

  issuesPanel = el('section', 'rm-panel');
  const toolbar = el('div', 'rm-toolbar');
  const searchHolder = el('div');
  searchHandle = mountSearchField(searchHolder, {
    value: '',
    placeholder: 'Search title or #number',
    label: 'Search issues',
    onChange: (value) => {
      handleSearchInput(value);
    },
  });
  toolbar.append(searchHolder);
  const mineHolder = el('div');
  mineHandle = mountCheckbox(mineHolder, {
    label: 'Only my issues',
    checked: true,
    onChange: (checked) => {
      state.mine = checked;
      mineHandle.update({ checked });
      state.query = '';
      searchHandle.update({ value: '' });
      state.selectedIssueId = null;
      state.detail = null;
      void refreshAll({ reloadDetail: false });
    },
  });
  toolbar.append(mineHolder);
  issuesPanel.append(toolbar);

  listView = el('div', 'rm-stack');
  listSummary = el('div', 'rm-summary');
  listRoot = el('div');
  listView.append(listSummary, listRoot);
  listHandle = mountList(listRoot, {
    items: [],
    selectedId: null,
    ariaLabel: 'Redmine issues',
    emptyText: 'No open issues.',
    onSelect: (id) => { void openIssue(Number(id)); },
  });
  issuesPanel.append(listView);

  detailPanel = el('section', 'rm-panel');
  detailPanel.hidden = true;
  app.append(issuesPanel, detailPanel);

  watchesPanel = el('section', 'rm-panel');
  watchesPanel.hidden = true;
  const formCard = el('div', 'rm-card');
  formCard.append(el('h2', '', 'Pilnuj zadanie w sesji'));
  const formGrid = el('div', 'rm-form-grid');
  const issueFieldHolder = el('div');
  issueField = mountTextField(issueFieldHolder, {
    label: 'Numer zadania Redmine',
    value: state.issueNumber,
    placeholder: 'np. 123',
    helper: 'Wpisz numer lub wybierz z listy moich zadań',
    onChange: (value) => {
      state.issueNumber = value;
      issueField.update({ value });
      myIssueSelect.update({ value: state.issues.some((issue) => String(issue.id) === value) ? value : null });
    },
  });
  const issueSelectHolder = el('div');
  myIssueSelect = mountSelect(issueSelectHolder, {
    label: 'Moje zadania',
    value: null,
    options: [],
    placeholder: 'Wybierz z moich zadań…',
    searchable: true,
    searchPlaceholder: 'Tytuł lub numer',
    onChange: (id) => {
      state.issueNumber = id;
      issueField.update({ value: id });
      myIssueSelect.update({ value: id });
    },
  });
  const sessionSelectHolder = el('div');
  sessionSelect = mountSelect(sessionSelectHolder, {
    label: 'Sesja',
    value: null,
    options: [],
    placeholder: 'Wybierz sesję…',
    searchable: true,
    searchPlaceholder: 'Tytuł sesji',
    onChange: (id) => {
      state.selectedSessionId = id;
      sessionSelect.update({ value: id });
    },
  });
  formGrid.append(issueFieldHolder, issueSelectHolder, sessionSelectHolder);
  formCard.append(formGrid);
  sessionsNote = el('div', 'rm-muted');
  formCard.append(sessionsNote);
  const submitRow = el('div', 'rm-row');
  const submitHolder = el('div');
  watchSubmit = mountButton(submitHolder, {
    label: 'Pilnuj',
    variant: 'default',
    onClick: () => { void submitWatch(); },
  });
  submitRow.append(submitHolder);
  formCard.append(submitRow);
  watchesPanel.append(formCard);

  const listCard = el('div', 'rm-card');
  listCard.append(el('h2', '', 'Pilnowane zadania'));
  watchesSummary = el('div', 'rm-summary');
  watchesList = el('div', 'rm-stack');
  listCard.append(watchesSummary, watchesList);
  watchesPanel.append(listCard);

  app.append(watchesPanel);

  lightbox = el('div', 'rm-lightbox');
  lightbox.hidden = true;
  const lightboxCloseHolder = el('div');
  mountButton(lightboxCloseHolder, {
    label: 'Close',
    variant: 'outline',
    size: 'sm',
    onClick: () => hideLightbox(),
  });
  lightboxImage = el('img');
  lightboxImage.alt = '';
  lightbox.append(lightboxCloseHolder, lightboxImage);
  lightbox.addEventListener('click', (event) => {
    if (event.target === lightbox) hideLightbox();
  });
  app.append(lightbox);
}

function hideLightbox(): void {
  lightbox.hidden = true;
  lightboxImage.removeAttribute('src');
  lightboxImage.alt = '';
}

function showLightbox(src: string, alt: string): void {
  lightboxImage.src = src;
  lightboxImage.alt = alt || '';
  lightbox.hidden = false;
}

function showIssuesView(): void {
  issuesPanel.hidden = false;
  listView.hidden = state.selectedIssueId !== null;
  detailPanel.hidden = state.selectedIssueId === null;
  watchesPanel.hidden = true;
}

function showWatchesView(): void {
  issuesPanel.hidden = true;
  detailPanel.hidden = true;
  watchesPanel.hidden = false;
  void refreshWatchesOnly();
}

let listView: HTMLElement;

function renderUser(): void {
  const name = state.user && state.user.name ? String(state.user.name) : '';
  userLine.textContent = name ? `Signed in as ${name}` : '';
}

function renderListSummary(shownCount: number): void {
  const q = state.query.trim();
  if (q && !isNumberQuery(q)) {
    listSummary.textContent = `${shownCount} matching of ${state.issues.length} loaded`;
    return;
  }
  let text = `${state.issues.length} open issue${state.issues.length === 1 ? '' : 's'}`;
  if (state.mine) text += ' assigned to you';
  if (state.truncated && state.totalCount > state.issues.length) text += ` (showing ${state.issues.length} of ${state.totalCount})`;
  else if (state.totalCount > state.issues.length) text += ` (${state.totalCount} total)`;
  if (shownCount !== state.issues.length) text = `${shownCount} matching — ${text}`;
  listSummary.textContent = text;
}

function renderList(): void {
  if (!listHandle) return;
  const query = state.query.trim();
  let rows = state.issues;
  if (query && !isNumberQuery(query)) {
    const needle = query.toLowerCase();
    rows = state.issues.filter((issue) => String(issue.subject || '').toLowerCase().includes(needle));
  }
  renderListSummary(rows.length);
  const filtered = rows.map((issue) => {
    const meta: string[] = [];
    if (issue.project) meta.push(issue.project);
    if (issue.status) meta.push(issue.status);
    if (issue.priority) meta.push(issue.priority);
    if (issue.updated_on) meta.push(`updated ${formatDate(issue.updated_on)}`);
    return {
      id: String(issue.id),
      title: `#${issue.id} ${issue.subject || ''}`,
      ...(meta.length ? { subtitle: meta.join(' · ') } : {}),
    };
  });
  let emptyText = 'No open issues.';
  if (query && !isNumberQuery(query)) emptyText = 'No issues match the title.';
  else if (state.mine) emptyText = 'No open issues assigned to you.';
  listHandle.update({
    items: filtered,
    selectedId: state.selectedIssueId === null ? null : String(state.selectedIssueId),
    emptyText,
  });
}

function renderRichText(text: unknown): HTMLElement {
  const container = el('div', 'rm-rich');
  const value = String(text || '');
  const linkPattern = /https?:\/\/[^\s<>"')]+/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = linkPattern.exec(value)) !== null) {
    if (match.index > lastIndex) container.append(document.createTextNode(value.slice(lastIndex, match.index)));
    const url = match[0];
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.textContent = url;
    anchor.rel = 'noopener noreferrer';
    anchor.addEventListener('click', (event) => {
      event.preventDefault();
      void host.openUrl(url).catch(() => undefined);
    });
    container.append(anchor);
    lastIndex = match.index + url.length;
  }
  if (lastIndex < value.length) container.append(document.createTextNode(value.slice(lastIndex)));
  return container;
}

function addKV(dl: HTMLElement, label: string, value: unknown): void {
  dl.append(el('dt', '', label));
  const dd = el('dd');
  if (value instanceof Node) dd.append(value);
  else dd.textContent = value === null || value === undefined ? '—' : String(value);
  dl.append(dd);
}

function formatCustomValue(value: unknown): string {
  if (Array.isArray(value)) return value.join(', ');
  if (value === null || value === undefined) return '—';
  return String(value);
}

async function loadAttachment(attachment: any, preview: HTMLElement): Promise<void> {
  const token = ++state.attachmentToken;
  preview.replaceChildren(el('div', 'rm-muted', 'Downloading...'));
  try {
    const data = await serviceJson('GET', '/attachment', { id: String(attachment.id) });
    if (token !== state.attachmentToken) return;
    renderAttachmentPreview(data, preview);
  } catch (error) {
    if (token !== state.attachmentToken) return;
    const err = error as RichError;
    preview.replaceChildren(el('div', 'rm-muted', err.message || 'Download failed.'));
    if (err.hint) preview.append(el('div', 'rm-muted', err.hint));
  }
}

function renderAttachmentPreview(data: any, preview: HTMLElement): void {
  preview.replaceChildren();
  const attachment = (data && data.attachment) || {};
  const filename = attachment.filename || 'attachment';
  if (data.kind === 'image' && typeof data.data_url === 'string') {
    const img = document.createElement('img');
    img.src = data.data_url;
    img.alt = filename;
    img.title = 'Click to enlarge';
    img.addEventListener('click', () => showLightbox(data.data_url, filename));
    preview.append(img);
    return;
  }
  if (data.kind === 'text' && typeof data.text === 'string') {
    preview.append(el('pre', '', data.text));
    if (data.truncated) preview.append(el('div', 'rm-muted', 'Preview truncated.'));
    return;
  }
  if (data.note) preview.append(el('div', 'rm-muted', String(data.note)));
  if (data.saved_to) preview.append(el('div', 'rm-muted', String(data.saved_to)));
  else preview.append(el('div', 'rm-muted', 'No saved file path.'));
}

function renderAttachmentSection(issue: any): HTMLElement | null {
  const attachments = Array.isArray(issue.attachments) ? issue.attachments : [];
  if (attachments.length === 0) return null;
  const section = el('section', 'rm-section');
  section.append(el('h3', '', 'Attachments'));
  const preview = el('div', 'rm-attachment-preview');
  for (const attachment of attachments) {
    const row = el('div', 'rm-attachment-row');
    const name = el('span', 'rm-attachment-name', attachment.filename || `Attachment ${attachment.id}`);
    const buttonHolder = el('div');
    mountButton(buttonHolder, {
      label: 'Preview',
      variant: 'outline',
      size: 'xs',
      onClick: () => { void loadAttachment(attachment, preview); },
    });
    row.append(name, el('span', 'rm-muted', formatSize(attachment.filesize)), buttonHolder);
    section.append(row);
  }
  section.append(preview);
  return section;
}

function renderIssueDetail(data: any): void {
  const issue = data.issue;
  detailPanel.replaceChildren();

  const actions = el('div', 'rm-actions');
  const backHolder = el('div');
  mountButton(backHolder, {
    label: 'Back',
    variant: 'outline',
    onClick: () => {
      state.selectedIssueId = null;
      state.detail = null;
      renderList();
      showIssuesView();
    },
  });
  const insertHolder = el('div');
  mountButton(insertHolder, {
    label: 'Insert into chat',
    variant: 'default',
    onClick: () => { void insertIntoChat(); },
  });
  actions.append(backHolder, insertHolder);
  if (data.url) {
    const openHolder = el('div');
    mountButton(openHolder, {
      label: 'Open in Redmine',
      variant: 'ghost',
      onClick: () => { void host.openUrl(data.url).catch((error) => showError(error)); },
    });
    actions.append(openHolder);
  }
  detailPanel.append(actions);
  detailPanel.append(el('h2', '', `#${issue.id} ${issue.subject || ''}`));

  const metaSection = el('section', 'rm-section');
  metaSection.append(el('h3', '', 'Details'));
  const dl = el('dl', 'rm-kv');
  addKV(dl, 'Project', issue.project && issue.project.name ? issue.project.name : '—');
  addKV(dl, 'Status', issue.status && issue.status.name ? issue.status.name : '—');
  addKV(dl, 'Priority', issue.priority && issue.priority.name ? issue.priority.name : '—');
  addKV(dl, 'Assigned to', issue.assigned_to && issue.assigned_to.name ? issue.assigned_to.name : '—');
  addKV(dl, 'Start date', issue.start_date || '—');
  addKV(dl, 'Due date', issue.due_date || '—');
  addKV(dl, 'Created', formatDate(issue.created_on));
  addKV(dl, 'Updated', formatDate(issue.updated_on));
  if (issue.closed_on) addKV(dl, 'Closed', formatDate(issue.closed_on));
  addKV(dl, 'Estimated hours', formatHours(issue.estimated_hours, issue.total_estimated_hours));
  addKV(dl, 'Spent hours', formatHours(issue.spent_hours, issue.total_spent_hours));
  metaSection.append(dl);
  detailPanel.append(metaSection);

  const descSection = el('section', 'rm-section');
  descSection.append(el('h3', '', 'Description'));
  if (typeof issue.description === 'string' && issue.description.trim()) descSection.append(renderRichText(issue.description));
  else descSection.append(el('div', 'rm-muted', 'No description.'));
  detailPanel.append(descSection);

  const customFields = Array.isArray(issue.custom_fields) ? issue.custom_fields : [];
  if (customFields.length > 0) {
    const section = el('section', 'rm-section');
    section.append(el('h3', '', 'Custom fields'));
    const customDl = el('dl', 'rm-kv');
    for (const field of customFields) {
      addKV(customDl, field && field.name ? field.name : `Field ${field && field.id}`, formatCustomValue(field && field.value));
    }
    section.append(customDl);
    detailPanel.append(section);
  }

  if (issue.parent && issue.parent.id) {
    const section = el('section', 'rm-section');
    section.append(el('h3', '', 'Parent issue'));
    const holder = el('div');
    mountButton(holder, {
      label: `#${issue.parent.id} ${issue.parent.subject || ''}`,
      variant: 'ghost',
      size: 'sm',
      onClick: () => { void openIssue(issue.parent.id); },
    });
    section.append(holder);
    detailPanel.append(section);
  }

  const children = Array.isArray(issue.children) ? issue.children : [];
  if (children.length > 0) {
    const section = el('section', 'rm-section');
    section.append(el('h3', '', 'Subtasks'));
    const list = el('div', 'rm-stack');
    for (const child of children) {
      const holder = el('div');
      mountButton(holder, {
        label: `#${child.id} ${child.subject || ''}`,
        variant: 'ghost',
        size: 'sm',
        onClick: () => { void openIssue(child.id); },
      });
      list.append(holder);
    }
    section.append(list);
    detailPanel.append(section);
  }

  const relations = Array.isArray(issue.relations) ? issue.relations : [];
  if (relations.length > 0) {
    const section = el('section', 'rm-section');
    section.append(el('h3', '', 'Relations'));
    const list = el('div', 'rm-stack');
    const currentId = Number(issue.id);
    for (const relation of relations) {
      const item = el('div', 'rm-row');
      const otherId = Number(relation.issue_id) === currentId ? relation.issue_to_id : relation.issue_id;
      const label = RELATION_LABELS[relation.relation_type] || relation.relation_type || 'Related';
      item.append(el('span', 'rm-muted', `${label}: `));
      if (otherId !== undefined && otherId !== null) {
        const holder = el('div');
        mountButton(holder, {
          label: `#${otherId}`,
          variant: 'ghost',
          size: 'xs',
          onClick: () => { void openIssue(otherId); },
        });
        item.append(holder);
      } else {
        item.append(el('span', '', String(relation.issue_to_id || '—')));
      }
      list.append(item);
    }
    section.append(list);
    detailPanel.append(section);
  }

  const attachmentsSection = renderAttachmentSection(issue);
  if (attachmentsSection) detailPanel.append(attachmentsSection);

  const commentsSection = el('section', 'rm-section');
  commentsSection.append(el('h3', '', 'Comments'));
  const journals = Array.isArray(issue.journals)
    ? [...issue.journals].sort((a, b) => (Date.parse((a && a.created_on) || '') || 0) - (Date.parse((b && b.created_on) || '') || 0))
    : [];
  if (journals.length === 0) {
    commentsSection.append(el('div', 'rm-muted', 'No comments.'));
  } else {
    for (const journal of journals) {
      const entry = el('div', 'rm-entry');
      const head = el('div', 'rm-entry-head');
      head.append(el('span', '', journal.user && journal.user.name ? journal.user.name : 'Unknown'));
      head.append(el('span', '', formatDate(journal.created_on)));
      if (journal.private_notes) head.append(el('span', '', 'private'));
      entry.append(head);
      if (journal.notes && String(journal.notes).trim()) entry.append(renderRichText(String(journal.notes)));
      const details = Array.isArray(journal.details) ? journal.details : [];
      if (details.length > 0) {
        const changes = el('ul', 'rm-changes');
        for (const detail of details) {
          if (!detail) continue;
          const name = detail.name || detail.property || 'field';
          const oldValue = detail.old_value === null || detail.old_value === undefined || detail.old_value === '' ? '(empty)' : String(detail.old_value);
          const newValue = detail.new_value === null || detail.new_value === undefined || detail.new_value === '' ? '(empty)' : String(detail.new_value);
          changes.append(el('li', '', `${name}: ${oldValue} → ${newValue}`));
        }
        entry.append(changes);
      }
      commentsSection.append(entry);
    }
  }
  detailPanel.append(commentsSection);
}

async function openIssue(id: number): Promise<void> {
  const issueId = String(id).trim();
  if (!/^\d+$/.test(issueId)) {
    showError(new Error('Issue number must be digits.'));
    return;
  }
  const token = ++state.detailToken;
  state.selectedIssueId = Number(issueId);
  clearError();
  showIssuesView();
  detailPanel.replaceChildren();
  const spinnerHolder = el('div');
  mountSpinner(spinnerHolder, { label: `Loading issue #${issueId}…` });
  detailPanel.append(spinnerHolder);
  renderList();
  try {
    const data = await serviceJson('GET', '/issue', { id: issueId });
    if (token !== state.detailToken) return;
    state.detail = data;
    state.selectedIssueId = Number(data.issue && data.issue.id !== undefined ? data.issue.id : issueId);
    if (data.issue && data.issue.subject) state.subjectCache.set(Number(state.selectedIssueId), String(data.issue.subject));
    renderIssueDetail(data);
    renderList();
    showIssuesView();
  } catch (error) {
    if (token !== state.detailToken) return;
    state.detail = null;
    state.selectedIssueId = null;
    showError(error as RichError);
    renderList();
    showIssuesView();
  }
}

function buildInsertText(): string {
  const data = state.detail;
  if (!data || !data.issue) return '';
  const issue = data.issue;
  const subject = String(issue.subject || '').trim();
  const lines = [`Redmine #${issue.id}${subject ? `: ${subject}` : ''}`];
  if (data.url) lines.push(String(data.url));
  lines.push('');
  lines.push(`Please fetch this issue with the redmine_issues tool (action="get", issue_id="${issue.id}", include=["journals"]) and use it as context.`);
  return lines.join('\n');
}

async function insertIntoChat(): Promise<void> {
  const text = buildInsertText();
  if (!text) {
    showError(new Error('Open an issue first.'));
    return;
  }
  clearError();
  try {
    await host.compose({ text, mode: 'append' });
    if (state.surface === 'dialog') await host.close();
    else showNotice('Inserted into chat.');
  } catch (error) {
    showError(error as RichError);
  }
}

function applyIssues(data: any): void {
  state.issues = Array.isArray(data.items) ? (data.items as IssueRow[]) : [];
  state.totalCount = typeof data.total_count === 'number' ? data.total_count : state.issues.length;
  state.truncated = Boolean(data.truncated);
  for (const issue of state.issues) {
    if (issue && issue.id && issue.subject) state.subjectCache.set(Number(issue.id), String(issue.subject));
  }
  renderIssueOptions();
}

function renderIssueOptions(): void {
  if (!myIssueSelect) return;
  const options = state.issues.map((issue) => ({
    id: String(issue.id),
    label: `#${issue.id} ${issue.subject || ''}`,
    ...(issue.project || issue.status ? { hint: [issue.project, issue.status].filter(Boolean).join(' · ') } : {}),
  }));
  const current = state.issueNumber && state.issues.some((issue) => String(issue.id) === state.issueNumber) ? state.issueNumber : null;
  myIssueSelect.update({ options, value: current });
}

let searchTimer: ReturnType<typeof setTimeout> | null = null;

function handleSearchInput(value: string): void {
  state.query = value;
  searchHandle.update({ value });
  const trimmed = value.trim();
  if (searchTimer) clearTimeout(searchTimer);
  if (isNumberQuery(trimmed)) {
    searchTimer = setTimeout(() => {
      searchTimer = null;
      if (state.query.trim() !== trimmed) return;
      void openIssue(numberFromQuery(trimmed));
    }, 250);
    return;
  }
  if (trimmed === '') {
    state.selectedIssueId = null;
    state.detail = null;
    renderList();
    showIssuesView();
    return;
  }
  searchTimer = setTimeout(() => {
    searchTimer = null;
    if (state.query !== value) return;
    renderList();
    showIssuesView();
  }, 80);
}

function renderSessionSelect(): void {
  if (!sessionSelect) return;
  const options = state.sessions.map((session) => ({
    id: session.id,
    label: session.title || session.id,
    hint: [session.projectName, session.archivedAt ? 'archived' : '', session.directory].filter(Boolean).join(' · '),
  }));
  const exists = state.selectedSessionId && state.sessions.some((session) => session.id === state.selectedSessionId);
  if (!exists) state.selectedSessionId = null;
  sessionSelect.update({
    options,
    value: state.selectedSessionId,
    disabled: Boolean(state.sessionsError) || options.length === 0,
  });
  if (state.sessionsError) {
    sessionsNote.textContent = `Nie udało się pobrać sesji: ${state.sessionsError} (uprawnienie sessions trzeba zatwierdzić po aktualizacji rozszerzenia).`;
  } else if (options.length === 0) {
    sessionsNote.textContent = 'Brak sesji do wyboru.';
  } else {
    sessionsNote.textContent = `${options.length} sesji z ${new Set(state.sessions.map((s) => s.projectId)).size} projektów.`;
  }
}

async function loadSessionsSafe(): Promise<void> {
  try {
    const projectsSnap: any = await host.listProjects();
    const projects = Array.isArray(projectsSnap && projectsSnap.projects) ? projectsSnap.projects : [];
    const lists = await Promise.all(
      projects.map(async (project: any) => {
        try {
          const snap: any = await host.listSessions(String(project.id));
          const sessions = Array.isArray(snap && snap.sessions) ? snap.sessions : [];
          return sessions.map((session: any) => ({
            id: String(session.id),
            title: String(session.title || session.id),
            projectId: String(session.projectId ?? project.id),
            projectName: String(project.name || ''),
            directory: String(session.directory || project.directory || ''),
            updatedAt: Number(session.updatedAt) || 0,
            archivedAt: session.archivedAt ?? null,
          } as SessionRow));
        } catch {
          return [] as SessionRow[];
        }
      }),
    );
    state.sessions = lists
      .flat()
      .sort((a, b) => (a.archivedAt ? 1 : 0) - (b.archivedAt ? 1 : 0) || b.updatedAt - a.updatedAt);
    state.sessionsError = '';
  } catch (error) {
    const err = error as RichError;
    state.sessionsError = err.message || 'brak dostępu do listy sesji';
    state.sessions = [];
  }
  renderSessionSelect();
  renderWatchList();
}

function sessionTitle(sessionId: string): string {
  const found = state.sessions.find((session) => session.id === sessionId);
  return found ? found.title || sessionId : sessionId;
}

function disposeWatchRows(): void {
  for (const dispose of watchRowCleanup) dispose();
  watchRowCleanup = [];
}

function renderWatchList(): void {
  if (!watchesList) return;
  disposeWatchRows();
  watchesList.replaceChildren();
  const sorted = [...state.watches].sort((a, b) => a.issueId - b.issueId || a.sessionId.localeCompare(b.sessionId));
  watchesSummary.textContent = sorted.length === 0
    ? 'Brak pilnowanych zadań.'
    : `${sorted.length} pilnowane${sorted.length === 1 ? '' : ' zadania'} w rejestrze usługi.`;
  tabsHandle.update({
    items: [
      { id: 'issues', label: 'Issues' },
      { id: 'watches', label: 'Pilnowane zadania', count: sorted.length },
    ],
  });

  if (sorted.length === 0) {
    const emptyHolder = el('div');
    mountEmpty(emptyHolder, {
      title: 'Nic nie jest pilnowane',
      body: 'Wybierz zadanie i sesję, potem kliknij Pilnuj. Usługa sprawdzi Redmine i ustawi znacznik przy sesji.',
    });
    watchesList.append(emptyHolder);
    return;
  }

  for (const watch of sorted) {
    const row = el('div', 'rm-watch-row');
    const head = el('div', 'rm-watch-head');
    const subject = state.subjectCache.get(watch.issueId);
    const title = el('div', 'rm-watch-title', `#${watch.issueId}${subject ? ` ${subject}` : ''}`);
    const badges = el('div', 'rm-row');
    const statusHolder = el('div');
    const statusBadge = mountBadge(statusHolder, { label: 'czeka na klienta', tone: 'info' });
    badges.append(statusHolder);
    if (watch.consecutiveErrors > 0) {
      const warnHolder = el('div');
      const warnBadge = mountBadge(warnHolder, { label: `Błędy: ${watch.consecutiveErrors}`, tone: 'warning' });
      badges.append(warnHolder);
      watchRowCleanup.push(() => warnBadge.dispose());
    }
    watchRowCleanup.push(() => statusBadge.dispose());
    head.append(title, badges);
    row.append(head);

    const sessionLabel = sessionTitle(watch.sessionId);
    row.append(el('div', 'rm-watch-meta', `Sesja: ${sessionLabel}${sessionLabel !== watch.sessionId ? ` (${watch.sessionId})` : ''}`));
    const metaParts = [
      `Status: czeka na klienta`,
      watch.fromJournal === null ? 'od journala: —' : `od journala #${watch.fromJournal}`,
      watch.lastCycle ? `ostatnie sprawdzenie: ${formatDate(watch.lastCycle)}` : 'ostatnie sprawdzenie: jeszcze nie sprawdzano',
      `błędy: ${watch.consecutiveErrors}`,
    ];
    row.append(el('div', 'rm-watch-meta', metaParts.join(' · ')));
    if (watch.consecutiveErrors > 0) {
      row.append(el('div', 'rm-muted', `Uwaga: ${watch.consecutiveErrors} nieudanych sprawdzeń z rzędu. Sprawdź konfigurację Redmine i plik env pilnowania.`));
    }

    const actions = el('div', 'rm-watch-actions');
    const deleteHolder = el('div');
    const deleteButton = mountButton(deleteHolder, {
      label: 'Usuń',
      variant: 'destructive',
      size: 'sm',
      onClick: () => { void removeWatch(watch, deleteButton); },
    });
    actions.append(deleteHolder);
    row.append(actions);
    watchRowCleanup.push(() => deleteButton.dispose());
    watchesList.append(row);
  }
}

async function enrichWatchSubjects(): Promise<void> {
  const missing = [...new Set(state.watches.map((watch) => watch.issueId))].filter((id) => !state.subjectCache.has(id));
  if (missing.length === 0) return;
  let changed = false;
  await Promise.all(
    missing.map(async (issueId) => {
      try {
        const data: any = await serviceJson('GET', '/issue', { id: String(issueId) });
        const subject = data && data.issue && data.issue.subject ? String(data.issue.subject) : '';
        if (subject) {
          state.subjectCache.set(issueId, subject);
          changed = true;
        }
      } catch {
        // The issue may have been deleted or Redmine may be unavailable; keep the row without a subject.
      }
    }),
  );
  if (changed) renderWatchList();
}

async function refreshWatchesOnly(): Promise<void> {
  try {
    const data: any = await serviceJson('GET', '/watches');
    state.watches = Array.isArray(data && data.watches) ? data.watches : [];
    renderWatchList();
    void enrichWatchSubjects();
  } catch (error) {
    showError(error as RichError);
  }
}

async function submitWatch(): Promise<void> {
  clearError();
  const raw = state.issueNumber.trim().replace(/^#/, '');
  if (!/^\d+$/.test(raw) || Number(raw) < 1) {
    showError(new Error('Podaj numer zadania Redmine (same cyfry).'));
    return;
  }
  if (!state.selectedSessionId) {
    showError(new Error('Wybierz sesję, do której ma trafiać powiadomienie.'));
    return;
  }
  watchSubmit.update({ loading: true, disabled: true });
  try {
    await serviceJson('POST', '/watches', undefined, {
      issueId: Number(raw),
      sessionId: state.selectedSessionId,
    });
    showNotice(`Pilnowanie zadania #${raw} w sesji zostało utworzone.`);
    watchSubmit.update({ success: 'Pilnuję' });
    setTimeout(() => watchSubmit.update({ success: null }), 1500);
    await refreshWatchesOnly();
  } catch (error) {
    showError(error as RichError);
  } finally {
    watchSubmit.update({ loading: false, disabled: false });
  }
}

async function removeWatch(watch: WatchRow, button: ButtonHandle): Promise<void> {
  clearError();
  button.update({ loading: true, disabled: true });
  try {
    await serviceJson('DELETE', '/watches', { issueId: String(watch.issueId), sessionId: watch.sessionId });
    showNotice(`Usunięto pilnowanie zadania #${watch.issueId}.`);
    await refreshWatchesOnly();
  } catch (error) {
    showError(error as RichError);
    button.update({ loading: false, disabled: false });
  }
}

async function refreshAll(options?: { reloadDetail?: boolean }): Promise<void> {
  const reloadDetail = Boolean(options && options.reloadDetail);
  const token = ++state.loadToken;
  clearError();
  refreshButton.update({ loading: true, disabled: true });
  try {
    const [meData, issuesData, watchesData] = await Promise.all([
      serviceJson('GET', '/me'),
      serviceJson('GET', '/issues', { mine: state.mine ? '1' : '0' }),
      serviceJson('GET', '/watches'),
    ]);
    if (token !== state.loadToken) return;
    state.user = meData && meData.user ? meData.user : null;
    renderUser();
    applyIssues(issuesData);
    state.watches = Array.isArray(watchesData && watchesData.watches) ? watchesData.watches : [];
    void loadSessionsSafe();
    renderWatchList();
    void enrichWatchSubjects();
    if (reloadDetail && state.selectedIssueId !== null) {
      await openIssue(state.selectedIssueId);
    } else {
      state.selectedIssueId = null;
      state.detail = null;
      renderList();
      showIssuesView();
    }
  } catch (error) {
    if (token !== state.loadToken) return;
    showError(error as RichError);
    state.issues = [];
    state.totalCount = 0;
    state.truncated = false;
    state.watches = [];
    state.detail = null;
    state.selectedIssueId = null;
    renderIssueOptions();
    renderList();
    renderWatchList();
    showIssuesView();
  } finally {
    if (token === state.loadToken) refreshButton.update({ loading: false, disabled: false });
  }
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && lightbox && !lightbox.hidden) hideLightbox();
});

host.onServiceEvent(({ topic }) => {
  if (topic === 'watches' && state.started) void refreshWatchesOnly();
});

host.onDirectory(() => {
  if (state.started) void loadSessionsSafe();
});

let mounted = false;
host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  if (context.surface === 'background') return;
  if (mounted) return;
  mounted = true;
  state.started = true;
  state.surface = context.surface;
  mountUi();
  void refreshAll({ reloadDetail: false });
});

window.addEventListener('pagehide', () => {
  host.dispose();
});
