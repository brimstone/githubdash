# AGENTS.md

Static GitHub dashboard. Plain HTML/CSS/JS, no build step, no dependencies,
no git repository tracking yet in this checkout.

## Structure

- `index.html` - single page; four views toggled by `hidden` (login, repos,
  loading, status)
- `app.js` - all logic: OAuth authorize redirect, token handling via
  `sessionStorage`, GitHub REST calls, pagination, table render
- `style.css` - system-font styling with a light/dark scheme

## Conventions

- No frameworks, no build tools. Keep it dependency-free.
- `CLIENT_ID`, `REDIRECT_URI`, and `SCOPES` are constants at the top of
  `app.js`; the redirect URI must match the GitHub OAuth App registration
  exactly.
- Token never goes to any origin except api.github.com; never log it.

## Verification

- No JS toolchain installed in this environment (no node/deno). Review code
  manually or verify in a browser against the deployed site.