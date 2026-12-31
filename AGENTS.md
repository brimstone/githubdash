# AGENTS.md

GitHub dashboard on Vercel. Static frontend (plain HTML/CSS/JS, no build step,
no dependencies) plus one serverless function in `api/` for the OAuth code
exchange.

## Structure

- `index.html` - single page; views toggled by `hidden` (login, repos, loading,
  status); the loading view carries the determinate progress bar
- `app.js` - all frontend logic: authorize redirect with `state`, code
  exchange via `/api/token`, GitHub REST calls (GET and PATCH), pagination,
  table render, column-heading filter/sort popups (wide viewports, with a
  substring search box over the filter values when a column has many) and the
  sort bar plus filter panel (narrow viewports, below 56rem). The wiki,
  issues, and projects cells are toggle buttons that PATCH their `has_*` flag
  via `PATCH /repos/{owner}/{repo}`. The Archived cell is a date for archived
  repos and an Archive button (with a confirm dialog) for unarchived ones.
  The Fork of column shows the upstream
  repository (linked) for forks; the repo-list endpoints omit `source`/`parent`
  and GraphQL has only `parent`, so a batched GraphQL pass fills in each
  fork's parent, then a REST walk resolves the network root when the parent
  is itself a fork. The Description column shows each repo's description
  text. The README column is Yes/No: whether the default branch has a README
  file (matched case-insensitively as README, README.md, README.rst, or
  README.txt at the root), filled in by a batched GraphQL pass that lists
  each repo's default-branch root entries. The Dependabot column is Yes/No:
  whether the default branch has `.github/dependabot.yml`, resolved by the
  same GraphQL pass via `object(expression: "HEAD:.github/dependabot.yml")`. Loading runs through `LOAD_STAGES`:
  each stage owns a percentage band; the four GraphQL passes (fork parents,
  archive dates, README checks, counts) are counted in
  chunks of 50 and advance the bar per chunk, single-request stages hold
  their band's floor, and the bar never goes backwards.
- `style.css` - system-font styling with a light/dark scheme
- `api/token.js` - Vercel serverless function; exchanges the OAuth code for a
  token using `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` env vars
- `vercel.json` - `cleanUrls: true`

## Conventions

- No frameworks, no build tools. Keep it dependency-free.
- `CLIENT_ID` is a constant at the top of `app.js`. GitHub Apps take their
  permissions from the App definition (Administration: Read & write for repo
  settings PATCHes), not from the authorize request, so no scope parameter is
  sent. The redirect
  URI is derived at runtime from `location.origin + location.pathname`, so it
  must match whatever URL is registered on the GitHub OAuth App (per
  environment: production, preview, localhost).
- The client secret lives only in Vercel env vars, never in the repo or in
  client code.
- The access token is kept in `sessionStorage`, sent only to api.github.com,
  never logged.
- Sort and filter state is kept in `sessionStorage` (`gh_view`) so a browser
  refresh restores the table as the user left it; sign-out clears it. The
  Refresh button in the repos bar re-fetches without a page reload.

## Verification

- Frontend logic was smoke-tested in a headless browser against a local static
  server (state mismatch, callback, error paths all handled). The column-popup
  filter search was exercised the same way: narrowing by substring, picked
  values surviving a narrow, the no-match note, and the box staying away on
  columns with few values. The loading progress bar was exercised the same
  way against a stubbed GitHub API: the fill advanced through the stage bands
  (session, repo pages, GraphQL chunks) to 100% with `aria-valuenow`
  following, and the table rendered afterwards. `node --check app.js` catches
  syntax errors; node is on PATH.
- Full flow requires deployment: `vercel dev` locally or push to Vercel, with
  the callback URL registered on the GitHub OAuth App.