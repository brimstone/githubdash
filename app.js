const CLIENT_ID = "Iv23liaeNUrMqK8AOlXW";
const SCOPES = "repo";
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
}

function showError(message) {
  document.getElementById("status-msg").textContent = message;
  show("status");
}

function redirectUri() {
  return location.origin + location.pathname;
}

async function ghFetch(token, path) {
  const res = await fetch(API + path, {
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
    },
  });
  if (!res.ok) {
    throw new Error("GitHub API returned " + res.status + " for " + path);
  }
  return res.json();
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

let sortKey = "updated";
let sortDir = -1;
let allRepos = [];
// Active filter values per column key, filled in below once SORT_LABELS
// exists; a column with an empty Set is unfiltered. Values are the display
// strings from FILTER_VALUES, so what the user selects is exactly what a
// repo must have.
const filters = {};

const SORTERS = {
  name: (r) => r.full_name.toLowerCase(),
  owner: (r) => (r.owner && r.owner.login || "").toLowerCase(),
  visibility: (r) => r.private ? 1 : 0,
  language: (r) => r.language || "",
  stars: (r) => r.stargazers_count,
  forks: (r) => r.forks_count,
  license: (r) => (r.license && r.license.spdx_id) || "",
  updated: (r) => Date.parse(r.updated_at),
};

// Display value of a repo for a column key. These strings are what the
// filter checkboxes offer and what rows must match.
const FILTER_VALUES = {
  name: (r) => r.full_name,
  owner: (r) => (r.owner && r.owner.login) || "-",
  visibility: (r) => (r.private ? "Private" : "Public"),
  language: (r) => r.language || "-",
  stars: (r) => String(r.stargazers_count),
  forks: (r) => String(r.forks_count),
  license: (r) => (r.license && r.license.spdx_id) || "-",
  updated: (r) => formatDate(r.updated_at),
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

function updateSortIndicators() {
  for (const th of document.querySelectorAll("th")) {
    const btn = th.querySelector("button.sort");
    if (!btn) continue;
    const active = btn.dataset.key === sortKey;
    th.setAttribute("aria-sort", active ? (sortDir === 1 ? "ascending" : "descending") : "none");
    btn.querySelector(".arrow").textContent = active ? (sortDir === 1 ? " ▲" : " ▼") : "";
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

    const name = document.createElement("td");
    name.dataset.label = "Repository";
    const link = document.createElement("a");
    link.href = repo.html_url;
    link.textContent = repo.full_name;
    name.append(link);

    const owner = document.createElement("td");
    owner.dataset.label = "Org";
    owner.textContent = (repo.owner && repo.owner.login) || "-";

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

    const updated = document.createElement("td");
    updated.dataset.label = "Updated";
    updated.className = "num";
    updated.textContent = formatDate(repo.updated_at);

    tr.append(rownum, name, owner, visibility, language, stars, forks, license, updated);
    tbody.append(tr);
  });
  document.getElementById("repo-note").textContent =
    repos.length + (repos.length === allRepos.length
      ? " repositories"
      : " of " + allRepos.length + " repositories (filtered)");
}

async function loadRepos(token, user) {
  show("loading");
  document.getElementById("loading-msg").textContent =
    "Loading repositories for " + user.login + "...";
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
  document.getElementById("whoami").textContent = user.login;
  show("repos");
  allRepos = repos;
  renderTable();
}

const NUMERIC_KEYS = new Set(["stars", "forks", "updated"]);

const SORT_LABELS = {
  name: "Name",
  owner: "Org",
  visibility: "Visibility",
  language: "Language",
  stars: "Stars",
  forks: "Forks",
  license: "License",
  updated: "Updated",
};

for (const key of Object.keys(SORT_LABELS)) filters[key] = new Set();

const sortBar = document.getElementById("sort-mobile");
const NARROW = window.matchMedia("(max-width: 56rem)");

for (const [key, label] of Object.entries(SORT_LABELS)) {
  const btn = document.createElement("button");
  btn.dataset.key = key;
  btn.addEventListener("click", () => {
    if (key === sortKey) {
      sortDir = -sortDir;
    } else {
      sortKey = key;
      // Numeric columns start descending (most first), text columns ascending.
      sortDir = NUMERIC_KEYS.has(key) ? -1 : 1;
    }
    renderTable();
  });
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

if (NARROW.addEventListener) NARROW.addEventListener("change", updateSortBar);

// Filter panel: one multi-select per table column. Built from the loaded
// repos, so options always match real data. Selections persist across
// re-renders; the panel itself is rebuilt only when the repo set changes.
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

function updateFilterChrome() {
  const count = Object.values(filters).reduce((n, set) => n + set.size, 0);
  filterSummary.textContent = count === 0 ? "Filter" : "Filter (" + count + ")";
  filterClear.hidden = count === 0;
}

filterClear.addEventListener("click", () => {
  for (const set of Object.values(filters)) set.clear();
  for (const select of filterCols.querySelectorAll("select")) {
    for (const opt of select.options) opt.selected = false;
  }
  renderTable();
});

// Rebuild options when the repo set changes; keep checkbox state otherwise.
let filterBuiltFor = null;
function refreshFilterPanel() {
  if (filterBuiltFor !== allRepos) {
    filterBuiltFor = allRepos;
    buildFilterPanel();
  }
  updateFilterChrome();
}

function renderTable() {
  updateSortIndicators();
  updateSortBar();
  refreshFilterPanel();
  renderRepos(sortedRepos());
}

for (const btn of document.querySelectorAll("th button.sort")) {
  btn.addEventListener("click", () => {
    const key = btn.dataset.key;
    if (key === sortKey) {
      sortDir = -sortDir;
    } else {
      sortKey = key;
      // Numeric columns start descending (most first), text columns ascending.
      sortDir = NUMERIC_KEYS.has(key) ? -1 : 1;
    }
    renderTable();
  });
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
  document.getElementById("loading-msg").textContent = "Completing sign-in...";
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
  document.getElementById("loading-msg").textContent = "Checking session...";
  await afterLogin();
}

document.getElementById("login-btn").addEventListener("click", () => {
  const state = crypto.randomUUID();
  sessionStorage.setItem("gh_state", state);
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    scope: SCOPES,
    state,
  });
  location.assign("https://github.com/login/oauth/authorize?" + params);
});

document.getElementById("logout-btn").addEventListener("click", () => {
  sessionStorage.removeItem("gh_token");
  show("login");
});

boot();