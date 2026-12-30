const CLIENT_ID = "Iv23liaeNUrMqK8AOlXW";
const REDIRECT_URI = "https://brimstone.github.io/githubdash/";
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

function authorizeUrl() {
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: "token",
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    state: crypto.randomUUID(),
  });
  return "https://github.com/login/oauth/authorize?" + params;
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
  try {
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
  } catch (err) {
    document.getElementById("status-msg").textContent = err.message;
    show("status");
  }
}

function handleCallback() {
  const hash = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, "", location.pathname + location.search);
  const token = hash.get("access_token");
  if (!token) return false;
  sessionStorage.setItem("gh_token", token);
  return true;
}

async function boot() {
  const gotToken = handleCallback();
  const token = sessionStorage.getItem("gh_token");
  if (!gotToken && !token) {
    show("login");
    return;
  }
  show("loading");
  document.getElementById("loading-msg").textContent = "Checking session...";
  try {
    const user = await ghFetch(sessionStorage.getItem("gh_token"), "/user");
    await loadRepos(sessionStorage.getItem("gh_token"), user);
  } catch (err) {
    sessionStorage.removeItem("gh_token");
    document.getElementById("status-msg").textContent =
      err.message + " Sign-in may have expired. Try again.";
    show("status");
  }
}

document.getElementById("login-btn").addEventListener("click", () => {
  location.assign(authorizeUrl());
});

document.getElementById("logout-btn").addEventListener("click", () => {
  sessionStorage.removeItem("gh_token");
  show("login");
});

boot();