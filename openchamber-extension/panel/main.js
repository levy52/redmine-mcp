(function () {
  "use strict";

  const CHANNEL = "openchamber.sdk";
  const API_VERSION = 1;

  const TOKEN_VARS = [
    ["--oc-bg", "background"],
    ["--oc-elevated", "elevated"],
    ["--oc-fg", "foreground"],
    ["--oc-muted", "muted"],
    ["--oc-subtle", "subtle"],
    ["--oc-border", "border"],
    ["--oc-hover", "hover"],
    ["--oc-selection", "selection"],
    ["--oc-focus", "focus"],
    ["--oc-primary", "primary"],
    ["--oc-muted-surface", "mutedSurface"],
    ["--oc-elevated-fg", "elevatedForeground"],
    ["--oc-active", "active"],
    ["--oc-selection-fg", "selectionForeground"],
    ["--oc-primary-fg", "primaryForeground"],
    ["--oc-primary-text", "primaryText"],
    ["--oc-success-text", "successText"],
    ["--oc-warning-text", "warningText"],
    ["--oc-error-text", "errorText"],
    ["--oc-info-text", "infoText"],
    ["--oc-success", "success"],
    ["--oc-warning", "warning"],
    ["--oc-error", "error"],
    ["--oc-info", "info"],
    ["--oc-font", "font"],
    ["--oc-mono", "mono"],
    ["--oc-radius", "radius"],
    ["--surface-background", "background"],
    ["--surface-elevated", "elevated"],
    ["--surface-foreground", "foreground"],
    ["--surface-muted-foreground", "muted"],
    ["--surface-subtle", "subtle"],
    ["--interactive-border", "border"],
    ["--interactive-hover", "hover"],
    ["--interactive-selection", "selection"],
    ["--interactive-focus-ring", "focus"],
    ["--primary", "primary"],
    ["--surface-muted", "mutedSurface"],
    ["--surface-elevated-foreground", "elevatedForeground"],
    ["--interactive-active", "active"],
    ["--interactive-selection-foreground", "selectionForeground"],
    ["--primary-foreground", "primaryForeground"],
    ["--primary-text", "primaryText"],
    ["--success-text", "successText"],
    ["--warning-text", "warningText"],
    ["--error-text", "errorText"],
    ["--info-text", "infoText"],
    ["--status-success", "success"],
    ["--status-warning", "warning"],
    ["--status-error", "error"],
    ["--status-info", "info"],
    ["--font-sans", "font"],
    ["--font-mono", "mono"],
    ["--radius", "radius"],
  ];

  const RELATION_LABELS = {
    relates: "Relates to",
    duplicates: "Duplicates",
    duplicated: "Duplicated by",
    blocks: "Blocks",
    blocked: "Blocked by",
    precedes: "Precedes",
    follows: "Follows",
    copied_to: "Copied to",
    copied_from: "Copied from",
  };

  function makeHostClient() {
    let sequence = 0;
    let readyContext = null;
    let disposed = false;
    const pending = new Map();
    const readyListeners = new Set();

    function post(message) {
      window.parent.postMessage(message, "*");
    }

    function nextId() {
      sequence += 1;
      return `redmine-issues-${sequence}`;
    }

    function request(type, payload, timeoutMs) {
      if (disposed || window.parent === window) {
        return Promise.reject(new Error("OpenChamber host is unavailable."));
      }
      const id = nextId();
      const limit = timeoutMs || 60000;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error("OpenChamber host did not answer in time."));
        }, limit);
        pending.set(id, { resolve, reject, timer });
        const message = { channel: CHANNEL, v: API_VERSION, type, id };
        if (payload !== undefined) message.payload = payload;
        post(message);
      });
    }

    window.addEventListener("message", (event) => {
      if (event.source !== window.parent) return;
      const message = event.data;
      if (!message || message.channel !== CHANNEL || message.v !== API_VERSION) return;
      if (message.type === "ready") {
        readyContext = message.payload;
        for (const listener of readyListeners) listener(readyContext);
        return;
      }
      if (message.type !== "result") return;
      const waiter = pending.get(message.id);
      if (!waiter) return;
      clearTimeout(waiter.timer);
      pending.delete(message.id);
      if (message.ok) {
        waiter.resolve(message.payload);
      } else {
        const error = new Error(message.error || "Host request failed.");
        error.code = message.code;
        waiter.reject(error);
      }
    });

    post({ channel: CHANNEL, v: API_VERSION, type: "hello" });

    return {
      onReady(listener) {
        readyListeners.add(listener);
        if (readyContext) listener(readyContext);
        return () => readyListeners.delete(listener);
      },
      async prompt(text) {
        const result = await request("prompt", { text }, 30000);
        return result;
      },
      async close() {
        try {
          await request("close", undefined, 10000);
        } catch {
          // A rail panel has nothing to close.
        }
      },
      async openUrl(url) {
        await request("open-url", { url }, 20000);
      },
      async toast(kind, message) {
        try {
          await request("toast", { kind, message }, 10000);
        } catch {
          // Toast is optional.
        }
      },
      async serviceGet(path, query, timeoutMs) {
        const payload = { method: "GET", path };
        if (query) payload.query = query;
        const answer = await request("service-request", payload, timeoutMs || 60000);
        if (!answer || typeof answer !== "object") {
          throw new Error("Empty response from the extension service.");
        }
        let body = answer.body;
        let parsed = null;
        if (typeof body === "string") {
          try {
            parsed = JSON.parse(body);
          } catch {
            parsed = null;
          }
        } else if (body && typeof body === "object") {
          parsed = body;
        }
        if (answer.status !== 200) {
          const message =
            (parsed && typeof parsed.error === "string" && parsed.error) ||
            (typeof body === "string" && body.trim() ? body.trim().slice(0, 300) : `HTTP ${answer.status}`);
          const error = new Error(message);
          if (parsed && typeof parsed.hint === "string") error.hint = parsed.hint;
          if (parsed && typeof parsed.detail === "string") error.detail = parsed.detail;
          throw error;
        }
        if (!parsed) throw new Error("The extension service returned invalid JSON.");
        return parsed;
      },
    };
  }

  const host = makeHostClient();

  const root = document.documentElement;
  const userLine = document.getElementById("user-line");
  const searchInput = document.getElementById("search");
  const mineCheckbox = document.getElementById("mine");
  const refreshButton = document.getElementById("refresh");
  const errorBanner = document.getElementById("error");
  const noticeBanner = document.getElementById("notice");
  const listView = document.getElementById("list-view");
  const listSummary = document.getElementById("list-summary");
  const listRoot = document.getElementById("list");
  const detailView = document.getElementById("detail-view");
  const lightbox = document.getElementById("lightbox");
  const lightboxImage = document.getElementById("lightbox-img");
  const lightboxClose = document.getElementById("lightbox-close");

  const state = {
    started: false,
    surface: "panel",
    user: null,
    issues: [],
    totalCount: 0,
    truncated: false,
    mine: true,
    query: "",
    loadToken: 0,
    detailToken: 0,
    attachmentToken: 0,
    selectedIssueId: null,
    detail: null,
    busy: false,
    noticeTimer: null,
  };

  function applyTheme(theme) {
    if (!theme) return;
    const rootStyle = document.documentElement.style;
    if (theme.mode) {
      rootStyle.colorScheme = theme.mode;
      root.dataset.ocTheme = theme.mode;
    }
    const tokens = theme.tokens || {};
    for (const [name, key] of TOKEN_VARS) {
      const value = tokens[key];
      if (typeof value === "string") rootStyle.setProperty(name, value);
    }
    if (typeof tokens.font === "string") rootStyle.setProperty("font-family", tokens.font);
    if (typeof tokens.fontSize === "string") rootStyle.setProperty("font-size", tokens.fontSize);
    if (typeof tokens.foreground === "string") rootStyle.setProperty("color", tokens.foreground);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function makeButton(label, className, onClick) {
    const button = el("button", className || "button", label);
    button.type = "button";
    button.addEventListener("click", onClick);
    return button;
  }

  function formatDate(value) {
    if (!value) return "—";
    const text = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) return text;
    try {
      return date.toLocaleString(undefined, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return text;
    }
  }

  function formatHours(value, totalValue) {
    const hasValue = typeof value === "number" && Number.isFinite(value);
    const hasTotal = typeof totalValue === "number" && Number.isFinite(totalValue);
    if (!hasValue && !hasTotal) return "—";
    if (hasValue && hasTotal && totalValue !== value) return `${value} h (total ${totalValue} h)`;
    if (hasValue) return `${value} h`;
    return `${totalValue} h`;
  }

  function formatSize(bytes) {
    if (typeof bytes !== "number" || !Number.isFinite(bytes)) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  let searchTimer = null;
  function isNumberQuery(value) {
    return /^#?\d+$/.test(value);
  }

  function numberFromQuery(value) {
    return Number(value.replace(/^#/, ""));
  }

  function clearError() {
    errorBanner.hidden = true;
    errorBanner.replaceChildren();
  }

  function showError(error) {
    const message = error && error.message ? String(error.message) : "Something went wrong.";
    errorBanner.replaceChildren();
    errorBanner.append(el("div", "banner-title", message));
    if (error && error.hint) errorBanner.append(el("div", "banner-detail", String(error.hint)));
    if (error && error.detail) errorBanner.append(el("div", "banner-detail", String(error.detail)));
    errorBanner.hidden = false;
  }

  function clearNotice() {
    if (state.noticeTimer) {
      clearTimeout(state.noticeTimer);
      state.noticeTimer = null;
    }
    noticeBanner.hidden = true;
    noticeBanner.textContent = "";
  }

  function showNotice(message) {
    clearNotice();
    noticeBanner.textContent = message;
    noticeBanner.hidden = false;
    state.noticeTimer = setTimeout(() => {
      state.noticeTimer = null;
      noticeBanner.hidden = true;
      noticeBanner.textContent = "";
    }, 2500);
  }

  function setBusy(busy) {
    state.busy = busy;
    refreshButton.disabled = busy;
    refreshButton.textContent = busy ? "Refreshing..." : "Refresh";
  }

  function renderUser() {
    const name = state.user && state.user.name ? String(state.user.name) : "";
    userLine.textContent = name ? `Signed in as ${name}` : "";
  }

  function showList() {
    detailView.hidden = true;
    listView.hidden = false;
    renderList();
  }

  function showDetail() {
    listView.hidden = true;
    detailView.hidden = false;
  }

  function renderRichText(text) {
    const container = el("div", "rich-text");
    const value = String(text || "");
    const linkPattern = /https?:\/\/[^\s<>"')]+/g;
    let lastIndex = 0;
    let match;
    while ((match = linkPattern.exec(value)) !== null) {
      if (match.index > lastIndex) {
        container.append(document.createTextNode(value.slice(lastIndex, match.index)));
      }
      const url = match[0];
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.textContent = url;
      anchor.rel = "noopener noreferrer";
      anchor.addEventListener("click", (event) => {
        event.preventDefault();
        void host.openUrl(url).catch(() => {});
      });
      container.append(anchor);
      lastIndex = match.index + url.length;
    }
    if (lastIndex < value.length) {
      container.append(document.createTextNode(value.slice(lastIndex)));
    }
    return container;
  }

  function addKV(dl, label, value) {
    dl.append(el("dt", "", label));
    const dd = el("dd");
    if (value instanceof Node) dd.append(value);
    else dd.textContent = value === null || value === undefined ? "—" : String(value);
    dl.append(dd);
  }

  function renderListSummary(shownCount) {
    const q = state.query.trim();
    if (q && !isNumberQuery(q)) {
      listSummary.textContent = `${shownCount} matching of ${state.issues.length} loaded`;
      return;
    }
    let text = `${state.issues.length} open issue${state.issues.length === 1 ? "" : "s"}`;
    if (state.mine) text += " assigned to you";
    if (state.truncated && state.totalCount > state.issues.length) {
      text += ` (showing ${state.issues.length} of ${state.totalCount})`;
    } else if (state.totalCount > state.issues.length) {
      text += ` (${state.totalCount} total)`;
    }
    if (shownCount !== state.issues.length) text = `${shownCount} matching — ${text}`;
    listSummary.textContent = text;
  }

  function renderList() {
    const query = state.query.trim();
    let rows = state.issues;
    if (query && !isNumberQuery(query)) {
      const needle = query.toLowerCase();
      rows = state.issues.filter((issue) => String(issue.subject || "").toLowerCase().includes(needle));
    }

    listRoot.replaceChildren();
    renderListSummary(rows.length);

    if (rows.length === 0) {
      let message = "No open issues.";
      if (query && !isNumberQuery(query)) message = "No issues match the title.";
      else if (state.mine) message = "No open issues assigned to you.";
      listRoot.append(el("div", "empty", message));
      return;
    }

    for (const issue of rows) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "issue-row";
      if (state.selectedIssueId !== null && Number(state.selectedIssueId) === Number(issue.id)) {
        row.classList.add("selected");
      }

      const top = el("div", "issue-top");
      top.append(el("span", "issue-id", `#${issue.id}`));
      top.append(el("span", "issue-subject", issue.subject || ""));
      row.append(top);

      const parts = [];
      if (issue.project) parts.push(issue.project);
      if (issue.status) parts.push(issue.status);
      if (issue.priority) parts.push(issue.priority);
      if (issue.updated_on) parts.push(`updated ${formatDate(issue.updated_on)}`);
      if (parts.length) row.append(el("div", "issue-meta", parts.join(" · ")));

      row.addEventListener("click", () => {
        void openIssue(issue.id);
      });
      listRoot.append(row);
    }
  }

  function showLightbox(src, alt) {
    lightboxImage.src = src;
    lightboxImage.alt = alt || "";
    lightbox.hidden = false;
  }

  function hideLightbox() {
    lightbox.hidden = true;
    lightboxImage.removeAttribute("src");
    lightboxImage.alt = "";
  }

  async function loadAttachment(attachment, preview) {
    const token = ++state.attachmentToken;
    preview.replaceChildren(el("div", "muted", "Downloading..."));
    try {
      const data = await host.serviceGet("/attachment", { id: String(attachment.id) }, 180000);
      if (token !== state.attachmentToken) return;
      renderAttachmentPreview(data, preview);
    } catch (error) {
      if (token !== state.attachmentToken) return;
      preview.replaceChildren(el("div", "muted", error.message || "Download failed."));
      if (error.hint) preview.append(el("div", "muted", error.hint));
    }
  }

  function renderAttachmentPreview(data, preview) {
    preview.replaceChildren();
    const attachment = data.attachment || {};
    const filename = attachment.filename || "attachment";

    if (data.kind === "image" && typeof data.data_url === "string") {
      const img = document.createElement("img");
      img.src = data.data_url;
      img.alt = filename;
      img.title = "Click to enlarge";
      img.addEventListener("click", () => showLightbox(data.data_url, filename));
      preview.append(img);
      return;
    }

    if (data.kind === "text" && typeof data.text === "string") {
      preview.append(el("pre", "", data.text));
      if (data.truncated) {
        preview.append(el("div", "muted", "Preview truncated."));
      }
      return;
    }

    if (data.note) preview.append(el("div", "muted", String(data.note)));
    if (data.saved_to) {
      const pathNode = el("div", "attachment-path", String(data.saved_to));
      preview.append(pathNode);
    } else {
      preview.append(el("div", "muted", "No saved file path."));
    }
  }

  function renderAttachmentSection(issue) {
    const attachments = Array.isArray(issue.attachments) ? issue.attachments : [];
    if (attachments.length === 0) return null;
    const section = el("section", "section");
    section.append(el("h3", "section-title", "Attachments"));
    const preview = el("div", "attachment-preview");
    for (const attachment of attachments) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "attachment-row";

      const name = el("span", "attachment-name", attachment.filename || `Attachment ${attachment.id}`);
      const size = el("span", "attachment-size", formatSize(attachment.filesize));
      row.append(name, size);
      row.addEventListener("click", () => {
        void loadAttachment(attachment, preview);
      });
      section.append(row);
    }
    section.append(preview);
    return section;
  }

  function formatCustomValue(value) {
    if (Array.isArray(value)) return value.join(", ");
    if (value === null || value === undefined) return "—";
    return String(value);
  }

  function renderIssueDetail(data) {
    const issue = data.issue;
    detailView.replaceChildren();

    const head = el("div", "detail-head");
    const actions = el("div", "detail-actions");
    actions.append(
      makeButton("Back", "button", () => {
        state.selectedIssueId = null;
        state.detail = null;
        showList();
      }),
      makeButton("Insert into chat", "button primary", () => {
        void insertIntoChat();
      }),
    );
    if (data.url) {
      actions.append(
        makeButton("Open in Redmine", "button", () => {
          void host.openUrl(data.url).catch((error) => showError(error));
        }),
      );
    }
    head.append(actions);
    head.append(el("h2", "detail-title", `#${issue.id} ${issue.subject || ""}`));
    detailView.append(head);

    const metaSection = el("section", "section");
    metaSection.append(el("h3", "section-title", "Details"));
    const dl = el("dl", "kv");
    addKV(dl, "Project", issue.project && issue.project.name ? issue.project.name : "—");
    addKV(dl, "Status", issue.status && issue.status.name ? issue.status.name : "—");
    addKV(dl, "Priority", issue.priority && issue.priority.name ? issue.priority.name : "—");
    addKV(dl, "Assigned to", issue.assigned_to && issue.assigned_to.name ? issue.assigned_to.name : "—");
    addKV(dl, "Start date", issue.start_date || "—");
    addKV(dl, "Due date", issue.due_date || "—");
    addKV(dl, "Created", formatDate(issue.created_on));
    addKV(dl, "Updated", formatDate(issue.updated_on));
    if (issue.closed_on) addKV(dl, "Closed", formatDate(issue.closed_on));
    addKV(dl, "Estimated hours", formatHours(issue.estimated_hours, issue.total_estimated_hours));
    addKV(dl, "Spent hours", formatHours(issue.spent_hours, issue.total_spent_hours));
    metaSection.append(dl);
    detailView.append(metaSection);

    const descSection = el("section", "section");
    descSection.append(el("h3", "section-title", "Description"));
    if (typeof issue.description === "string" && issue.description.trim()) {
      descSection.append(renderRichText(issue.description));
    } else {
      descSection.append(el("div", "muted", "No description."));
    }
    detailView.append(descSection);

    const customFields = Array.isArray(issue.custom_fields) ? issue.custom_fields : [];
    if (customFields.length > 0) {
      const section = el("section", "section");
      section.append(el("h3", "section-title", "Custom fields"));
      const customDl = el("dl", "kv");
      for (const field of customFields) {
        addKV(customDl, field && field.name ? field.name : `Field ${field && field.id}`, formatCustomValue(field && field.value));
      }
      section.append(customDl);
      detailView.append(section);
    }

    if (issue.parent && issue.parent.id) {
      const section = el("section", "section");
      section.append(el("h3", "section-title", "Parent issue"));
      const link = el("button", "link-button", `#${issue.parent.id} ${issue.parent.subject || ""}`);
      link.type = "button";
      link.addEventListener("click", () => void openIssue(issue.parent.id));
      section.append(link);
      detailView.append(section);
    }

    const children = Array.isArray(issue.children) ? issue.children : [];
    if (children.length > 0) {
      const section = el("section", "section");
      section.append(el("h3", "section-title", "Subtasks"));
      const list = el("div", "link-list");
      for (const child of children) {
        const item = el("div", "link-list-item");
        const link = el("button", "link-button", `#${child.id} ${child.subject || ""}`);
        link.type = "button";
        link.addEventListener("click", () => void openIssue(child.id));
        item.append(link);
        list.append(item);
      }
      section.append(list);
      detailView.append(section);
    }

    const relations = Array.isArray(issue.relations) ? issue.relations : [];
    if (relations.length > 0) {
      const section = el("section", "section");
      section.append(el("h3", "section-title", "Relations"));
      const list = el("div", "link-list");
      for (const relation of relations) {
        const item = el("div", "link-list-item");
        const currentId = Number(issue.id);
        const otherId =
          Number(relation.issue_id) === currentId ? relation.issue_to_id : relation.issue_id;
        const label = RELATION_LABELS[relation.relation_type] || relation.relation_type || "Related";
        item.append(document.createTextNode(`${label}: `));
        if (otherId !== undefined && otherId !== null) {
          const link = el("button", "link-button", `#${otherId}`);
          link.type = "button";
          link.addEventListener("click", () => void openIssue(otherId));
          item.append(link);
        } else {
          item.append(document.createTextNode(String(relation.issue_to_id || "—")));
        }
        list.append(item);
      }
      section.append(list);
      detailView.append(section);
    }

    const attachmentsSection = renderAttachmentSection(issue);
    if (attachmentsSection) detailView.append(attachmentsSection);

    const commentsSection = el("section", "section");
    commentsSection.append(el("h3", "section-title", "Comments"));
    const journals = Array.isArray(issue.journals)
      ? [...issue.journals].sort((a, b) => {
          const left = Date.parse((a && a.created_on) || "") || 0;
          const right = Date.parse((b && b.created_on) || "") || 0;
          return left - right;
        })
      : [];

    if (journals.length === 0) {
      commentsSection.append(el("div", "muted", "No comments."));
    } else {
      const entries = el("div", "entries");
      for (const journal of journals) {
        const entry = el("div", "entry");
        const headRow = el("div", "entry-head");
        headRow.append(el("span", "entry-author", journal.user && journal.user.name ? journal.user.name : "Unknown"));
        headRow.append(el("span", "", formatDate(journal.created_on)));
        if (journal.private_notes) headRow.append(el("span", "", "private"));
        entry.append(headRow);

        if (journal.notes && String(journal.notes).trim()) {
          entry.append(renderRichText(String(journal.notes)));
        }

        const details = Array.isArray(journal.details) ? journal.details : [];
        if (details.length > 0) {
          const changes = el("ul", "entry-changes");
          for (const detail of details) {
            if (!detail) continue;
            const name = detail.name || detail.property || "field";
            const oldValue = detail.old_value === null || detail.old_value === undefined || detail.old_value === "" ? "(empty)" : String(detail.old_value);
            const newValue = detail.new_value === null || detail.new_value === undefined || detail.new_value === "" ? "(empty)" : String(detail.new_value);
            changes.append(el("li", "", `${name}: ${oldValue} → ${newValue}`));
          }
          entry.append(changes);
        }
        entries.append(entry);
      }
      commentsSection.append(entries);
    }
    detailView.append(commentsSection);
  }

  async function openIssue(id) {
    const issueId = String(id).trim();
    if (!/^\d+$/.test(issueId)) {
      showError(new Error("Issue number must be digits."));
      return;
    }
    const token = ++state.detailToken;
    state.selectedIssueId = Number(issueId);
    clearError();
    showDetail();
    detailView.replaceChildren(el("div", "empty", `Loading issue #${issueId}...`));
    renderList();
    try {
      const data = await host.serviceGet("/issue", { id: issueId }, 120000);
      if (token !== state.detailToken) return;
      state.detail = data;
      state.selectedIssueId = Number(data.issue && data.issue.id !== undefined ? data.issue.id : issueId);
      renderIssueDetail(data);
      renderList();
    } catch (error) {
      if (token !== state.detailToken) return;
      state.detail = null;
      state.selectedIssueId = null;
      showError(error);
      showList();
    }
  }

  function buildInsertText() {
    const data = state.detail;
    if (!data || !data.issue) return "";
    const issue = data.issue;
    const subject = String(issue.subject || "").trim();
    const lines = [`Redmine #${issue.id}${subject ? `: ${subject}` : ""}`];
    if (data.url) lines.push(String(data.url));
    lines.push("");
    lines.push(
      `Please fetch this issue with the redmine_issues tool (action="get", issue_id="${issue.id}", include=["journals"]) and use it as context.`,
    );
    return lines.join("\n");
  }

  async function insertIntoChat() {
    const text = buildInsertText();
    if (!text) {
      showError(new Error("Open an issue first."));
      return;
    }
    clearError();
    try {
      await host.prompt(text);
      if (state.surface === "dialog") {
        await host.close();
      } else {
        showNotice("Inserted into chat.");
      }
    } catch (error) {
      showError(error);
    }
  }

  function applyIssues(data) {
    state.issues = Array.isArray(data.items) ? data.items : [];
    state.totalCount = typeof data.total_count === "number" ? data.total_count : state.issues.length;
    state.truncated = Boolean(data.truncated);
  }

  async function refreshAll(options) {
    const reloadDetail = Boolean(options && options.reloadDetail);
    const token = ++state.loadToken;
    setBusy(true);
    clearError();
    try {
      const [meData, issuesData] = await Promise.all([
        host.serviceGet("/me", undefined, 60000),
        host.serviceGet("/issues", { mine: state.mine ? "1" : "0" }, 120000),
      ]);
      if (token !== state.loadToken) return;
      state.user = meData && meData.user ? meData.user : null;
      renderUser();
      applyIssues(issuesData);
      if (reloadDetail && state.selectedIssueId !== null) {
        await openIssue(state.selectedIssueId);
      } else {
        state.selectedIssueId = null;
        state.detail = null;
        renderList();
        showList();
      }
    } catch (error) {
      if (token !== state.loadToken) return;
      showError(error);
      state.issues = [];
      state.totalCount = 0;
      state.truncated = false;
      state.detail = null;
      state.selectedIssueId = null;
      renderList();
      showList();
    } finally {
      if (token === state.loadToken) setBusy(false);
    }
  }

  searchInput.addEventListener("input", () => {
    state.query = searchInput.value;
    const trimmed = state.query.trim();
    if (searchTimer) clearTimeout(searchTimer);

    if (isNumberQuery(trimmed)) {
      searchTimer = setTimeout(() => {
        searchTimer = null;
        if (searchInput.value.trim() !== trimmed) return;
        void openIssue(numberFromQuery(trimmed));
      }, 250);
      return;
    }

    if (trimmed === "") {
      state.selectedIssueId = null;
      state.detail = null;
      renderList();
      showList();
      return;
    }

    searchTimer = setTimeout(() => {
      searchTimer = null;
      if (searchInput.value !== state.query) return;
      renderList();
      showList();
    }, 80);
  });

  mineCheckbox.addEventListener("change", () => {
    state.mine = mineCheckbox.checked;
    state.query = "";
    searchInput.value = "";
    state.selectedIssueId = null;
    state.detail = null;
    void refreshAll({ reloadDetail: false });
  });

  refreshButton.addEventListener("click", () => {
    void refreshAll({ reloadDetail: true });
  });

  lightboxClose.addEventListener("click", hideLightbox);
  lightbox.addEventListener("click", (event) => {
    if (event.target === lightbox) hideLightbox();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !lightbox.hidden) hideLightbox();
  });

  host.onReady((context) => {
    state.surface = context && context.surface ? context.surface : "panel";
    root.dataset.ocSurface = state.surface;
    applyTheme(context && context.theme);
    if (state.started) return;
    state.started = true;
    void refreshAll({ reloadDetail: false });
  });

  renderList();
})();

