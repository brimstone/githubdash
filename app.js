const CLIENT_ID = "Iv23liaeNUrMqK8AOlXW";
const API = "https://api.github.com";

const views = {
  login: document.getElementById("login-view"),
  repos: document.getElementById("repos-view"),
  status: document.getElementById("status-view"),
  loading: document.getElementById("loading-view"),
};

function show(name) {
  for (const [key, el] of Object.entries(views)) {
    el.hidden = key !== name;
  }
  document.getElementById("page-head").hidden = name !== "login";
}

function showError(message) {
  document.getElementById("status-msg").textContent = message;
  show("status");
}

function redirectUri() {
  return location.origin + location.pathname;
}

async function ghFetch(token, path, opts) {
  const res = await fetch(API + path, {
    method: (opts && opts.method) || "GET",
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      ...(opts && opts.body ? { "Content-Type": "application/json" } : {}),
    },
    body: opts && opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    throw new Error("GitHub API returned " + res.status + " for " + path);
  }
  return res.json();
}

// Whether a repo path (owner/name) is itself a fork. Used to decide whether
// a fork's parent is the network root or another link in the chain. A 404
// (private parent the token can't see) counts as "not a fork" — the best
// guess available.
async function isForkPath(token, fullPath) {
  try {
    const detail = await ghFetch(token, "/repos/" + fullPath);
    return !!(detail && detail.fork);
  } catch (err) {
    return false;
  }
}

async function graphqlFetch(token, query, variables) {
  const res = await fetch(API + "/graphql", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    throw new Error("GitHub API returned " + res.status + " for /graphql");
  }
  const data = await res.json();
  if (data.errors) {
    throw new Error("GraphQL error: " + data.errors[0].message);
  }
  return data.data;
}

async function exchangeCode(code) {
  const res = await fetch("/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, redirect_uri: redirectUri() }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error || "Sign-in failed");
  }
  return data.access_token;
}

function formatDate(iso) {
  return new Date(iso).toLocaleDateString();
}

// Loading progress: one determinate bar for the whole load. Stages with a
// known item count (GraphQL chunks) advance the bar as chunks complete;
// stages with an unknown duration ("Checking session...", "Completing
// sign-in...", "Loading repositories...") show their band's floor without
// pretending to know a percentage. The bar never goes backwards.
const LOAD_STAGES = [
  { key: "session", label: "Checking session...", from: 0, to: 5 },
  { key: "exchange", label: "Completing sign-in...", from: 0, to: 5 },
  { key: "repos", label: "Loading repositories", from: 5, to: 40 },
  { key: "forks", label: "Loading fork sources", from: 40, to: 50, counted: true },
  { key: "archive", label: "Loading archive dates", from: 50, to: 55, counted: true },
  { key: "readme", label: "Checking for README files and Dependabot configs", from: 55, to: 60, counted: true },
  { key: "counts", label: "Loading issue, PR, and vulnerability counts", from: 60, to: 95, counted: true },
  { key: "render", label: "Drawing the table...", from: 95, to: 100 },
];

const progressBar = document.getElementById("loading-bar-progress");
const progressFill = document.getElementById("loading-bar");
let loadTotal = 0;
let loadDone = 0;
let loadPct = 0;
// A refresh reuses the loading bar but keeps the table on screen: the bar
// and its message live in a strip inside the repos view instead of taking
// over the loading view.
let inlineLoad = false;

// The bar element the loader is currently filling.
function progressBarEl() {
  return inlineLoad
    ? document.getElementById("refresh-progress")
    : progressBar;
}

function loadMsgTarget() {
  return inlineLoad
    ? document.getElementById("refresh-msg")
    : document.getElementById("loading-msg");
}

function beginInlineLoad() {
  inlineLoad = true;
  loadPct = 0;
  document.getElementById("refresh-progress").hidden = false;
  progressFill.style.width = "0%";
  progressBarEl().setAttribute("aria-valuenow", "0");
  progressBarEl().setAttribute("aria-valuetext", "0%");
}

function endInlineLoad() {
  inlineLoad = false;
  document.getElementById("refresh-progress").hidden = true;
}

function setLoadPct(pct) {
  loadPct = Math.max(loadPct, Math.min(100, Math.round(pct)));
  progressFill.style.width = loadPct + "%";
  progressBarEl().setAttribute("aria-valuenow", String(loadPct));
  progressBarEl().setAttribute("aria-valuetext", loadPct + "%");
}

function loadStage(key, msgText) {
  const stage = LOAD_STAGES.find((s) => s.key === key);
  if (!stage) return;
  loadTotal = 0;
  loadDone = 0;
  loadMsgTarget().textContent = msgText;
  // Single-request stages have no internal progress; show their band's
  // start as the honest floor rather than animating toward an unknown end.
  setLoadPct(stage.from);
}

// Begin a counted stage: total is the number of units it will report.
function loadStageTotal(key, total, msgText) {
  const stage = LOAD_STAGES.find((s) => s.key === key);
  loadTotal = total;
  loadDone = 0;
  loadMsgTarget().textContent = msgText;
  setLoadPct(stage.from);
}

// Report one completed unit of a counted stage.
function loadStageStep(key, units) {
  const stage = LOAD_STAGES.find((s) => s.key === key);
  loadDone += units || 1;
  if (loadTotal <= 0) return;
  const frac = Math.min(1, loadDone / loadTotal);
  setLoadPct(stage.from + frac * (stage.to - stage.from));
}

let sortKey = "updated";
let sortDir = -1;
let allRepos = [];
// Active filter values per column key, filled in below once SORT_LABELS
// exists; a column with an empty Set is unfiltered. Values are the display
// strings from FILTER_VALUES, so what the user selects is exactly what a
// repo must have.
const filters = {};

// Sort and filter state lives in sessionStorage so a browser refresh keeps
// the table the way the user left it. Values that no longer exist in the
// data (after a refresh or sign-out) simply never match; the Clear buttons
// wipe the whole record.
const STATE_KEY = "gh_view";

function saveViewState() {
  if (!document.getElementById("repos-view").hidden) {
    const filterObj = {};
    for (const key of Object.keys(filters)) {
      if (filters[key].size > 0) filterObj[key] = [...filters[key]];
    }
    sessionStorage.setItem(STATE_KEY, JSON.stringify({ sortKey, sortDir, filters: filterObj }));
  }
}

function restoreViewState() {
  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(STATE_KEY));
  } catch (err) {
    sessionStorage.removeItem(STATE_KEY);
    return;
  }
  if (!saved || typeof saved !== "object") return;
  if (saved.sortKey && SORTERS[saved.sortKey] && SORT_LABELS[saved.sortKey]) {
    sortKey = saved.sortKey;
    sortDir = saved.sortDir === 1 ? 1 : -1;
  }
  if (saved.filters && typeof saved.filters === "object") {
    for (const key of Object.keys(filters)) {
      const values = saved.filters[key];
      if (Array.isArray(values)) filters[key] = new Set(values.filter((v) => typeof v === "string"));
    }
  }
}

// GitHub has no standalone pull-requests flag; PRs live and die with
// has_issues. There is no "enabled features" mega-flag either, so each
// feature gets its own column.

// The upstream repository of a fork. The repo-list endpoints omit the
// `source`/`parent` objects entirely, so a GraphQL pass fills them in for
// forks; `source` is the ultimate root of the fork network, `parent` the
// direct fork point when source is absent.
function upstreamOf(repo) {
  return (repo.source || repo.parent || {}).full_name || "";
}

const SORTERS = {
  name: (r) => r.full_name.toLowerCase(),
  description: (r) => (r.description || "").toLowerCase(),
  forkOf: (r) => upstreamOf(r).toLowerCase(),
  owner: (r) => (r.owner && r.owner.login || "").toLowerCase(),
  visibility: (r) => r.private ? 1 : 0,
  language: (r) => r.language || "",
  stars: (r) => r.stargazers_count,
  forks: (r) => r.forks_count,
  license: (r) => (r.license && r.license.spdx_id) || "",
  readme: (r) => (r.has_readme ? 1 : 0),
  dependabot: (r) => (r.has_dependabot ? 1 : 0),
  wikis: (r) => r.has_wiki ? 1 : 0,
  issues: (r) => r.has_issues ? 1 : 0,
  openIssues: (r) => r.open_issues,
  openPrs: (r) => r.open_prs,
  projects: (r) => r.has_projects ? 1 : 0,
  vulns: (r) => r.vuln_count,
  updated: (r) => Date.parse(r.updated_at),
  archived: (r) => (r.archived_at ? Date.parse(r.archived_at) : 0),
};

// Display value of a repo for a column key. These strings are what the
// filter checkboxes offer and what rows must match.
const FILTER_VALUES = {
  name: (r) => r.name,
  description: (r) => r.description || "-",
  forkOf: (r) => upstreamOf(r) || "-",
  owner: (r) => (r.owner && r.owner.login) || "-",
  visibility: (r) => (r.private ? "Private" : "Public"),
  language: (r) => r.language || "-",
  stars: (r) => String(r.stargazers_count),
  forks: (r) => String(r.forks_count),
  license: (r) => (r.license && r.license.spdx_id) || "-",
  readme: (r) => (r.has_readme ? "Yes" : "No"),
  dependabot: (r) => (r.has_dependabot ? "Yes" : "No"),
  wikis: (r) => (r.has_wiki ? "Yes" : "No"),
  issues: (r) => (r.has_issues ? "Yes" : "No"),
  openIssues: (r) => String(r.open_issues),
  openPrs: (r) => String(r.open_prs),
  projects: (r) => (r.has_projects ? "Yes" : "No"),
  vulns: (r) => String(r.vuln_count),
  updated: (r) => formatDate(r.updated_at),
  archived: (r) => (r.archived_at ? formatDate(r.archived_at) : "-"),
};

function passesFilters(repo) {
  for (const key of Object.keys(filters)) {
    const set = filters[key];
    if (set.size > 0 && !set.has(FILTER_VALUES[key](repo))) return false;
  }
  return true;
}

function filteredRepos() {
  return allRepos.filter(passesFilters);
}

function sortedRepos() {
  const get = SORTERS[sortKey];
  return filteredRepos().sort((a, b) => {
    const av = get(a);
    const bv = get(b);
    let cmp;
    if (typeof av === "string") cmp = av.localeCompare(bv);
    else cmp = av - bv;
    if (cmp === 0) cmp = a.full_name.localeCompare(b.full_name);
    return cmp * sortDir;
  });
}

// Boolean feature cells (wiki, issues, projects) are toggle buttons:
// clicking one PATCHes the matching has_* flag on GitHub and flips the
// label. The button is disabled while the request is in flight; failures
// restore the previous value and show Failed.
function featureToggle(repo, field, label) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "feature-toggle";
  const token = sessionStorage.getItem("gh_token");
  const path = "/repos/" + repo.owner.login + "/" + repo.name;

  function paint() {
    btn.textContent = repo[field] ? "Yes" : "No";
    btn.setAttribute("aria-pressed", repo[field]);
    btn.title = repo[field]
      ? "Turn the " + label + " off for " + repo.name
      : "Turn the " + label + " on for " + repo.name;
  }

  paint();
  btn.addEventListener("click", async () => {
    const next = !repo[field];
    btn.disabled = true;
    btn.textContent = "...";
    try {
      await ghFetch(token, path, {
        method: "PATCH",
        body: { [field]: next },
      });
      repo[field] = next;
      paint();
      renderTable();
    } catch (err) {
      paint();
      btn.textContent = "Failed";
    } finally {
      btn.disabled = false;
    }
  });
  return btn;
}

// The Archived cell of an unarchived repo is a button that opens a native
// confirm dialog, because archiving changes how the repo behaves and people
// should not do it by accident. The PATCH flips `archived`; the client stamps
// its own date rather than waiting for the next GraphQL pass.
async function confirmArchive(repo, btn) {
  const ok = confirm(
    "Archive " + repo.full_name + "?\n\n" +
    "The repository becomes read-only: no pushes, issues, or pull requests. " +
    "You can unarchive it later in the repository settings on GitHub."
  );
  if (!ok) return;
  btn.disabled = true;
  btn.textContent = "...";
  try {
    const token = sessionStorage.getItem("gh_token");
    await ghFetch(token, "/repos/" + repo.owner.login + "/" + repo.name, {
      method: "PATCH",
      body: { archived: true },
    });
    repo.archived = true;
    repo.archived_at = new Date().toISOString();
    renderTable();
  } catch (err) {
    btn.textContent = "Failed";
    btn.disabled = false;
  }
}

function renderRepos(repos) {
  const tbody = document.getElementById("repo-rows");
  tbody.textContent = "";
  repos.forEach((repo, index) => {
    const tr = document.createElement("tr");

    const rownum = document.createElement("td");
    rownum.className = "rownum";
    rownum.textContent = index + 1;

    const owner = document.createElement("td");
    owner.dataset.label = "Org";
    owner.textContent = (repo.owner && repo.owner.login) || "-";

    const name = document.createElement("td");
    name.dataset.label = "Repository";
    const link = document.createElement("a");
    link.href = repo.html_url;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = repo.name;
    name.append(link);

    const description = document.createElement("td");
    description.dataset.label = "Description";
    // The REST payload carries the description; a repo without one shows
    // "-", which is also what the filter offers as a value.
    description.className = "description-cell";
    description.textContent = repo.description || "-";

    const forkOf = document.createElement("td");
    forkOf.dataset.label = "Fork of";
    const upstream = repo.source || repo.parent;
    if (upstream && upstream.full_name) {
      const forkLink = document.createElement("a");
      forkLink.href = upstream.html_url;
      forkLink.target = "_blank";
      forkLink.rel = "noopener";
      forkLink.textContent = upstream.full_name;
      forkOf.append(forkLink);
    } else {
      forkOf.textContent = "-";
    }

    const visibility = document.createElement("td");
    visibility.dataset.label = "Visibility";
    visibility.textContent = repo.private ? "Private" : "Public";

    const language = document.createElement("td");
    language.dataset.label = "Language";
    language.textContent = repo.language || "-";

    const stars = document.createElement("td");
    stars.dataset.label = "Stars";
    stars.className = "num";
    stars.textContent = repo.stargazers_count;

    const forks = document.createElement("td");
    forks.dataset.label = "Forks";
    forks.className = "num";
    forks.textContent = repo.forks_count;

    const license = document.createElement("td");
    license.dataset.label = "License";
    license.textContent = (repo.license && repo.license.spdx_id) || "-";

    const readme = document.createElement("td");
    readme.dataset.label = "README";
    readme.className = "num";
    // The cell stays "-" until the README pass reports; every repo is
    // checked, so by render time it is always Yes or No.
    readme.textContent = repo.has_readme ? "Yes" : "No";

    const dependabot = document.createElement("td");
    dependabot.dataset.label = "Dependabot";
    dependabot.className = "num";
    dependabot.textContent = repo.has_dependabot ? "Yes" : "No";

    const wikis = document.createElement("td");
    wikis.dataset.label = "Wikis";
    wikis.className = "feature-cell";
    wikis.appendChild(featureToggle(repo, "has_wiki", "wiki"));

    const issues = document.createElement("td");
    issues.dataset.label = "Issues";
    issues.className = "feature-cell";
    issues.appendChild(featureToggle(repo, "has_issues", "issues"));

    const openIssues = document.createElement("td");
    openIssues.dataset.label = "Open Issues";
    openIssues.className = "num";
    openIssues.textContent = repo.open_issues;

    const openPrs = document.createElement("td");
    openPrs.dataset.label = "Open PRs";
    openPrs.className = "num";
    openPrs.textContent = repo.open_prs;

    const projects = document.createElement("td");
    projects.dataset.label = "Projects";
    projects.className = "feature-cell";
    projects.appendChild(featureToggle(repo, "has_projects", "projects"));

    const vulns = document.createElement("td");
    vulns.dataset.label = "Vulns";
    vulns.className = "num";
    vulns.textContent = repo.vuln_count;
    if (repo.vuln_count > 0) vulns.title = repo.vuln_count + " open vulnerability alert(s)";

    const updated = document.createElement("td");
    updated.dataset.label = "Updated";
    updated.className = "num";
    updated.textContent = formatDate(repo.updated_at);

    const archived = document.createElement("td");
    archived.dataset.label = "Archived";
    archived.className = "num";
    if (repo.archived) {
      // The date comes from a GraphQL pass that only runs on load; an
      // archive made in this session has no date yet.
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "feature-toggle";
      btn.disabled = true;
      btn.textContent = "Archived";
      btn.title = repo.full_name + " is archived";
      archived.append(btn);
    } else {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "feature-toggle archive-btn";
      btn.textContent = "Archive";
      btn.title = "Archive " + repo.full_name;
      btn.addEventListener("click", () => confirmArchive(repo, btn));
      archived.append(btn);
    }

    tr.append(rownum, owner, name, description, forkOf, visibility, language, stars, forks, license, readme, dependabot, wikis, issues, openIssues, openPrs, projects, vulns, updated, archived);
    tbody.append(tr);
  });
  document.getElementById("repo-note").textContent =
    repos.length + (repos.length === allRepos.length
      ? " repositories"
      : " of " + allRepos.length + " repositories (filtered)");
}

async function loadRepos(token, user) {
  if (!inlineLoad) {
    show("loading");
    loadStage("repos", "Loading repositories for " + user.login + "...");
  }
  const repos = [];
  for (let page = 1; ; page++) {
    const batch = await ghFetch(
      token,
      "/user/repos?per_page=100&page=" + page +
      "&sort=updated&affiliation=owner,collaborator,organization_member"
    );
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  repos.forEach((r) => { r.vuln_count = 0; r.open_issues = 0; r.open_prs = 0; });
  // The repo-list endpoints omit `source`/`parent` even on forks (verified
  // against the live API: /users/{user}/repos items have fork: true but no
  // source/parent, while GET /repos/{owner}/{repo} has both). GraphQL only
  // exposes `parent` (the direct fork point; it has no `source` field), so
  // fetch that in one batched pass — 50 repos per query, same per-variable
  // pattern as the passes below. The REST `source` (the network root) is
  // filled in lazily per fork below: for most forks parent IS the source.
  const forkIds = repos.filter((r) => r.fork).map((r) => r.node_id);
  const forkChunks = Math.ceil(forkIds.length / 50);
  loadStageTotal("forks", Math.max(1, forkChunks), "Loading fork sources...");
  if (forkIds.length > 0) {
    for (let i = 0; i < forkIds.length; i += 50) {
      const chunk = forkIds.slice(i, i + 50);
      const decls = chunk.map((_, n) => "$id" + n + ": ID!").join(", ");
      const query =
        "query(" + decls + ") {" +
        chunk
          .map(
            (_, n) =>
              "r" + n + ": node(id: $id" + n + ") { ... on Repository { " +
              "parent { nameWithOwner url } } }"
          )
          .join(" ") +
        "}";
      const variables = {};
      chunk.forEach((id, n) => { variables["id" + n] = id; });
      const data = await graphqlFetch(token, query, variables);
      chunk.forEach((id, n) => {
        const repo = repos.find((r) => r.node_id === id);
        const node = data["r" + n];
        if (!repo || !node || !node.parent) return;
        repo.parent = { full_name: node.parent.nameWithOwner, html_url: node.parent.url };
      });
      loadStageStep("forks", 1);
    }
  }
  // The GraphQL parent is the direct fork point; the network root (`source`)
  // can differ when a fork is forked from a fork. GitHub's web UI walks the
  // parent chain to find the root, so do the same: one REST GET per fork
  // whose parent is itself a fork. Bounded in practice — fork-of-fork chains
  // are rare and short.
  for (const repo of repos) {
    if (!repo.fork || !repo.parent || !repo.parent.full_name) continue;
    const parentIsFork = await isForkPath(token, repo.parent.full_name);
    if (!parentIsFork) {
      repo.source = repo.parent;
      continue;
    }
    // Walk up until a non-fork parent: that repo is the network root.
    let current = repo.parent;
    const seen = new Set([repo.full_name]);
    while (current && current.full_name && !seen.has(current.full_name)) {
      seen.add(current.full_name);
      const detail = await ghFetch(token, "/repos/" + current.full_name);
      if (!detail || !detail.fork || !detail.parent) break;
      current = detail.parent;
    }
    if (current && current.full_name && current.full_name !== repo.full_name) {
      repo.source = { full_name: current.full_name, html_url: current.html_url };
    }
  }
  // The REST API exposes an `archived` flag but not the date; the GraphQL
  // API has `archivedAt` (since 2023-04). Fill it in, 50 repos per query.
  // GraphQL has no list indexing, so each repo gets its own $id0..$idN
  // variable rather than one list.
  const ids = repos.filter((r) => r.archived).map((r) => r.node_id);
  const archiveChunks = Math.ceil(ids.length / 50);
  loadStageTotal("archive", Math.max(1, archiveChunks), "Loading archive dates...");
  if (ids.length > 0) {
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const decls = chunk.map((_, n) => "$id" + n + ": ID!").join(", ");
      const query =
        "query(" + decls + ") {" +
        chunk
          .map(
            (_, n) =>
              "r" + n + ": node(id: $id" + n + ") { ... on Repository { archivedAt } }"
          )
          .join(" ") +
        "}";
      const variables = {};
      chunk.forEach((id, n) => { variables["id" + n] = id; });
      const data = await graphqlFetch(token, query, variables);
      chunk.forEach((id, n) => {
        const repo = repos.find((r) => r.node_id === id);
        if (repo && data["r" + n]) repo.archived_at = data["r" + n].archivedAt;
      });
      loadStageStep("archive", 1);
    }
  }
  // Whether the repository has a README file at its default branch, and
  // whether it has a .github/dependabot.yml. Neither is a flag in the repo
  // payload, so one GraphQL pass per 50 repos resolves the default branch's
  // root entries and tries to resolve the dependabot config by path.
  const readmeChunks = Math.max(1, Math.ceil(repos.length / 50));
  loadStageTotal("readme", readmeChunks, "Checking for README files and Dependabot configs...");
  for (let i = 0; i < repos.length; i += 50) {
    const chunk = repos.slice(i, i + 50);
    const decls = chunk.map((_, n) => "$id" + n + ": ID!").join(", ");
    const query =
      "query(" + decls + ") {" +
      chunk
        .map(
          (_, n) =>
            "r" + n + ": node(id: $id" + n + ") { ... on Repository { " +
            "defaultBranchRef { target { ... on Tree { entries { name } } } } " +
            "object(expression: \"HEAD:.github/dependabot.yml\") { oid } } }"
        )
        .join(" ") +
      "}";
    const variables = {};
    chunk.forEach((repo, n) => { variables["id" + n] = repo.node_id; });
    const data = await graphqlFetch(token, query, variables);
    chunk.forEach((repo, n) => {
      const node = data["r" + n];
      const entries = node && node.defaultBranchRef &&
        node.defaultBranchRef.target && node.defaultBranchRef.target.entries;
      repo.has_readme = Array.isArray(entries) &&
        entries.some((e) => /^readme(\.md|\.rst|\.txt)?$/i.test(e.name));
      repo.has_dependabot = !!(node && node.object && node.object.oid);
    });
    loadStageStep("readme", 1);
  }
  // Open Dependabot alert counts via GraphQL `vulnerabilityAlerts`
  // (states: OPEN), plus open issue and PR counts (`issues` /
  // `pullRequests` with states: OPEN) — 50 repos per query with the same
  // per-variable pattern. The REST `open_issues_count` mixes issues and PRs
  // together, so the split needs GraphQL. REST equivalents
  // (GET /repos/{owner}/{repo}/issues etc.) would need extra scopes or a
  // request per repo; GraphQL reads them through the repo permission.
  const countChunks = Math.max(1, Math.ceil(repos.length / 50));
  loadStageTotal("counts", countChunks, "Loading issue, PR, and vulnerability counts...");
  for (let i = 0; i < repos.length; i += 50) {
    const chunk = repos.slice(i, i + 50);
    const decls = chunk.map((_, n) => "$id" + n + ": ID!").join(", ");
    const query =
      "query(" + decls + ") {" +
      chunk
        .map(
          (_, n) =>
            "r" + n + ": node(id: $id" + n + ") { ... on Repository { " +
            "issues(states: [OPEN]) { totalCount } " +
            "pullRequests(states: [OPEN]) { totalCount } " +
            "vulnerabilityAlerts(states: [OPEN]) { totalCount } } }"
        )
        .join(" ") +
      "}";
    const variables = {};
    chunk.forEach((repo, n) => { variables["id" + n] = repo.node_id; });
    const data = await graphqlFetch(token, query, variables);
    chunk.forEach((repo, n) => {
      const node = data["r" + n];
      if (!node) return;
      const issues = node.issues;
      const prs = node.pullRequests;
      const vulns = node.vulnerabilityAlerts;
      repo.open_issues = issues ? issues.totalCount : 0;
      repo.open_prs = prs ? prs.totalCount : 0;
      repo.vuln_count = vulns ? vulns.totalCount : 0;
    });
    loadStageStep("counts", 1);
  }
  loadStage("render", "Drawing the table...");
  setLoadPct(100);
  document.getElementById("whoami").textContent = user.login;
  if (!inlineLoad) show("repos");
  allRepos = repos;
  renderTable();
}

const NUMERIC_KEYS = new Set(["stars", "forks", "updated", "archived", "readme", "dependabot", "wikis", "issues", "openIssues", "openPrs", "projects", "vulns"]);

const SORT_LABELS = {
  owner: "Org",
  name: "Name",
  description: "Description",
  forkOf: "Fork of",
  visibility: "Visibility",
  language: "Language",
  stars: "Stars",
  forks: "Forks",
  license: "License",
  readme: "README",
  dependabot: "Dependabot",
  wikis: "Wikis",
  issues: "Issues",
  openIssues: "Open Issues",
  openPrs: "Open PRs",
  projects: "Projects",
  vulns: "Vulns",
  updated: "Updated",
  archived: "Archived",
};

for (const key of Object.keys(SORT_LABELS)) filters[key] = new Set();
restoreViewState();

// Narrow viewports get a sort bar instead of the table headers; wide ones
// get a filter/sort popup opened from the column heading. Both share
// applySort().
function applySort(key) {
  if (key === sortKey) {
    sortDir = -sortDir;
  } else {
    sortKey = key;
    // Numeric columns start descending (most first), text columns ascending.
    sortDir = NUMERIC_KEYS.has(key) ? -1 : 1;
  }
  renderTable();
}

const sortBar = document.getElementById("sort-mobile");
const NARROW = window.matchMedia("(max-width: 56rem)");

for (const [key] of Object.entries(SORT_LABELS)) {
  const btn = document.createElement("button");
  btn.dataset.key = key;
  btn.addEventListener("click", () => applySort(key));
  sortBar.append(btn);
}

function updateSortBar() {
  sortBar.hidden = !NARROW.matches;
  for (const btn of sortBar.children) {
    const active = btn.dataset.key === sortKey;
    btn.setAttribute("aria-pressed", active);
    btn.textContent =
      SORT_LABELS[btn.dataset.key] + (active ? (sortDir === 1 ? " ▲" : " ▼") : "");
  }
}

if (NARROW.addEventListener) NARROW.addEventListener("change", renderTable);

// Column-heading popup: sort options on top, then the column's filter
// values as checkboxes, narrowed by a search box in between when the column
// has more values than are worth scrolling through. One popup instance is
// moved under whichever heading opened it; only reachable on wide viewports,
// where the headings are visible.
const headerPop = document.getElementById("header-pop");
const columnHeads = [...document.querySelectorAll("th.col")];
let openPopKey = null;

// Substring match against the display values, so typing "r" narrows the list
// to the values that contain an r. Case-insensitive because people type
// values, not exact strings.
const SEARCH_MIN = 12;

function columnValues(key) {
  return [...new Set(allRepos.map(FILTER_VALUES[key]))].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  );
}

function buildColumnPopup(key) {
  headerPop.textContent = "";

  for (const dir of [1, -1]) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pop-sort";
    btn.dataset.key = key;
    btn.dataset.dir = String(dir);
    btn.textContent =
      (dir === 1 ? "Sort " : "Sort ") + filterLabel(key) + (dir === 1 ? " ascending" : " descending");
    btn.addEventListener("click", () => {
      sortKey = key;
      sortDir = dir;
      closeColumnPopup();
      renderTable();
    });
    headerPop.append(btn);
  }

  const values = columnValues(key);
  const list = document.createElement("div");
  list.className = "pop-values";
  let search = null;
  let note = null;

  // Rebuild just the checkbox list for the current query; selections live in
  // filters[key], so a value picked before narrowing stays picked.
  function renderValues() {
    const term = search ? search.value.trim().toLowerCase() : "";
    const shown = term ? values.filter((v) => v.toLowerCase().includes(term)) : values;
    list.textContent = "";
    for (const value of shown) {
      const label = document.createElement("label");
      label.className = "pop-value";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = value;
      box.checked = filters[key].has(value);
      box.addEventListener("change", () => {
        const set = new Set(filters[key]);
        if (box.checked) set.add(value);
        else set.delete(value);
        filters[key] = set;
        updateColumnHead(key);
        renderTable();
      });
      label.append(box, document.createTextNode(value));
      list.append(label);
    }
    if (note) {
      const hidden = values.length - shown.length;
      note.hidden = shown.length > 0;
      note.textContent = shown.length === 0
        ? "No " + filterLabel(key) + " values contain \"" + search.value.trim() + "\"."
        : hidden === values.length ? "" : shown.length + " of " + values.length + " values shown";
    }
  }

  if (values.length >= SEARCH_MIN) {
    search = document.createElement("input");
    search.type = "search";
    search.className = "pop-search";
    search.placeholder = "Contains";
    search.setAttribute("aria-label", "Values containing");
    search.addEventListener("input", renderValues);
    headerPop.append(search);
  }

  note = document.createElement("p");
  note.className = "pop-note";
  note.hidden = true;
  headerPop.append(list, note);
  renderValues();

  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "btn ghost pop-clear";
  clear.textContent = "Clear filter";
  clear.addEventListener("click", () => {
    filters[key].clear();
    closeColumnPopup();
    renderTable();
  });
  headerPop.append(clear);
}

function placeColumnPopup(th) {
  headerPop.hidden = false;
  headerPop.style.visibility = "hidden";
  const rect = th.getBoundingClientRect();
  const pop = headerPop.getBoundingClientRect();
  const left = Math.max(
    8,
    Math.min(rect.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - pop.width - 8)
  );
  headerPop.style.left = left + "px";
  headerPop.style.top = rect.bottom + window.scrollY + 4 + "px";
  headerPop.style.visibility = "";
}

function openColumnPopup(th) {
  openPopKey = th.dataset.key;
  buildColumnPopup(openPopKey);
  placeColumnPopup(th);
  const first = headerPop.querySelector("input, button");
  if (first) first.focus();
}

function closeColumnPopup() {
  openPopKey = null;
  headerPop.hidden = true;
}

function toggleColumnPopup(th) {
  if (openPopKey === th.dataset.key) closeColumnPopup();
  else openColumnPopup(th);
}

for (const th of columnHeads) {
  th.addEventListener("click", (event) => {
    if (event.target.closest("input")) return;
    toggleColumnPopup(th);
  });
  th.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleColumnPopup(th);
    }
  });
}

document.addEventListener("click", (event) => {
  if (!headerPop.hidden && !event.target.closest("#header-pop, th.col")) {
    closeColumnPopup();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !headerPop.hidden) closeColumnPopup();
});

window.addEventListener("resize", () => {
  if (!headerPop.hidden) closeColumnPopup();
});

// Heading label, sort arrow, and a dot while any of its values are selected.
function updateColumnHead(key) {
  const th = columnHeads.find((head) => head.dataset.key === key);
  if (!th) return;
  const active = filters[key].size > 0;
  th.classList.toggle("filtered", active);
  th.querySelector(".head-label").textContent = filterLabel(key);
  th.querySelector(".arrow").textContent =
    key === sortKey ? (sortDir === 1 ? " ▲" : " ▼") : "";
  th.setAttribute("aria-sort", key === sortKey ? (sortDir === 1 ? "ascending" : "descending") : "none");
  th.setAttribute(
    "aria-label",
    filterLabel(key) +
      (key === sortKey ? (sortDir === 1 ? ", sorted ascending" : ", sorted descending") : "") +
      (active ? ", " + filters[key].size + " value(s) selected" : "") +
      ", filter and sort"
  );
}

// Filter panel: one multi-select per table column. Used only on narrow
// viewports, where the table headers (and their popups) are hidden. Built
// from the loaded repos, so options always match real data. Selections
// persist across re-renders; the panel itself is rebuilt only when the repo
// set changes.
const filterBox = document.getElementById("filter-box");
const filterCols = document.getElementById("filter-cols");
const filterSummary = document.getElementById("filter-summary");
const filterClear = document.getElementById("filter-clear");

function filterLabel(key) {
  // "name" sorts by full name but the column shows repositories.
  return key === "name" ? "Repository" : SORT_LABELS[key];
}

function buildFilterPanel() {
  filterCols.textContent = "";
  for (const key of Object.keys(FILTER_VALUES)) {
    const values = [...new Set(allRepos.map(FILTER_VALUES[key]))].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    );
    if (values.length === 0) continue;

    const group = document.createElement("div");
    group.className = "filter-group";
    const label = document.createElement("label");
    label.textContent = filterLabel(key);
    const select = document.createElement("select");
    select.multiple = true;
    select.size = Math.min(values.length, 6);
    select.dataset.key = key;
    select.setAttribute("aria-label", "Filter by " + filterLabel(key));
    for (const value of values) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = value;
      opt.selected = filters[key].has(value);
      select.append(opt);
    }
    select.addEventListener("change", () => {
      filters[key] = new Set(
        [...select.selectedOptions].map((opt) => opt.value)
      );
      renderTable();
    });
    group.append(label, select);
    filterCols.append(group);
  }
}

// On wide viewports the headings carry the filters, so the summary is only
// a count of what is selected; the per-column selects below serve narrow
// viewports, where the headings are hidden.
function updateFilterChrome() {
  const count = Object.values(filters).reduce((n, set) => n + set.size, 0);
  filterSummary.textContent = count === 0 ? "Filter" : "Filter (" + count + ")";
  filterClear.hidden = count === 0;
  // Keep the panel selects in step with filters set from elsewhere (the
  // heading popups, or the clear buttons).
  for (const select of filterCols.querySelectorAll("select")) {
    const set = filters[select.dataset.key];
    for (const opt of select.options) opt.selected = set.has(opt.value);
  }
}

filterClear.addEventListener("click", () => {
  for (const set of Object.values(filters)) set.clear();
  for (const select of filterCols.querySelectorAll("select")) {
    for (const opt of select.options) opt.selected = false;
  }
  renderTable();
});

// Rebuild options when the repo set changes; keep selection state otherwise.
let filterBuiltFor = null;
function refreshFilterPanel() {
  if (filterBuiltFor !== allRepos) {
    filterBuiltFor = allRepos;
    buildFilterPanel();
  }
  updateFilterChrome();
}

function renderTable() {
  for (const th of columnHeads) updateColumnHead(th.dataset.key);
  updateSortBar();
  refreshFilterPanel();
  renderRepos(sortedRepos());
  saveViewState();
}

async function afterLogin() {
  try {
    const token = sessionStorage.getItem("gh_token");
    const user = await ghFetch(token, "/user");
    await loadRepos(token, user);
  } catch (err) {
    sessionStorage.removeItem("gh_token");
    showError(err.message + " Sign-in may have expired. Try again.");
  }
}

async function handleCallback() {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  const state = params.get("state");
  if (!code) return false;
  history.replaceState(null, "", location.pathname);

  const savedState = sessionStorage.getItem("gh_state");
  sessionStorage.removeItem("gh_state");
  if (!savedState || savedState !== state) {
    showError("State mismatch. Please sign in again.");
    return true;
  }

  show("loading");
  loadStage("exchange", "Completing sign-in...");
  try {
    const token = await exchangeCode(code);
    sessionStorage.setItem("gh_token", token);
    await afterLogin();
  } catch (err) {
    showError(err.message);
  }
  return true;
}

async function boot() {
  const handled = await handleCallback();
  if (handled) return;
  const token = sessionStorage.getItem("gh_token");
  if (!token) {
    show("login");
    return;
  }
  show("loading");
  loadStage("session", "Checking session...");
  await afterLogin();
}

document.getElementById("login-btn").addEventListener("click", () => {
  const state = crypto.randomUUID();
  sessionStorage.setItem("gh_state", state);
  // No scope parameter: GitHub Apps take their permissions from the App
  // definition, and the authorize request cannot widen them.
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    state,
  });
  location.assign("https://github.com/login/oauth/authorize?" + params);
});

document.getElementById("logout-btn").addEventListener("click", () => {
  sessionStorage.removeItem("gh_token");
  sessionStorage.removeItem(STATE_KEY);
  show("login");
});

const refreshBtn = document.getElementById("refresh-btn");
refreshBtn.addEventListener("click", async () => {
  const token = sessionStorage.getItem("gh_token");
  if (!token) return;
  refreshBtn.disabled = true;
  // The table stays visible; the inline bar replaces the full loading view.
  beginInlineLoad();
  try {
    const user = await ghFetch(token, "/user");
    await loadRepos(token, user);
  } catch (err) {
    sessionStorage.removeItem("gh_token");
    showError(err.message + " Sign-in may have expired. Try again.");
  } finally {
    endInlineLoad();
    refreshBtn.disabled = false;
  }
});
boot();
