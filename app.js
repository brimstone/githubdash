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

function renderRepos(repos) {
  const tbody = document.getElementById("repo-rows");
  tbody.textContent = "";
  for (const repo of repos) {
    const tr = document.createElement("tr");

    const name = document.createElement("td");
    const link = document.createElement("a");
    link.href = repo.html_url;
    link.textContent = repo.full_name;
    name.append(link);

    const visibility = document.createElement("td");
    visibility.textContent = repo.private ? "Private" : "Public";

    const language = document.createElement("td");
    language.textContent = repo.language || "-";

    const stars = document.createElement("td");
    stars.textContent = repo.stargazers_count;

    const forks = document.createElement("td");
    forks.textContent = repo.forks_count;

    const updated = document.createElement("td");
    updated.textContent = formatDate(repo.updated_at);

    tr.append(name, visibility, language, stars, forks, updated);
    tbody.append(tr);
  }
  document.getElementById("repo-note").textContent =
    repos.length + " repositories";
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
  renderRepos(repos);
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