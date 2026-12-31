# githubdash

A web app that signs in with GitHub (OAuth authorization-code flow) and lists
the signed-in user's repositories in a table. Hosted on Vercel: static frontend
plus one serverless function that holds the OAuth client secret.

## How it works

1. Click "Login with GitHub", which redirects to
   `https://github.com/login/oauth/authorize` with the client id
   `Iv23liaeNUrMqK8AOlXW`, a random `state`, and the redirect
   URI set to the current origin + path (e.g. `https://githubdash.vercel.app/`).
2. GitHub redirects back with `?code=...&state=...`. The page validates the
   state against `sessionStorage` and POSTs the code to `/api/token`.
3. `api/token.js` (Vercel serverless function) exchanges the code for an access
   token using `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` env vars. The
   token goes back to the browser and is kept in `sessionStorage`; it is used
   only against api.github.com.
4. The page fetches `/user` and `/user/repos` (paginated, 100 per page, sorted
   by last updated) and renders them in a spreadsheet-style table: row numbers
   in a gutter column, gridlines on every cell, right-aligned numeric columns.
   While this runs, a determinate progress bar under the status message shows
   how far the load has gotten: each stage of the load owns a slice of the
   bar, the GraphQL passes (fork sources, archive dates, and
   issue/PR/vulnerability counts)
   advance it chunk by chunk, and the fill never goes backwards.
   Archived repositories get their archive date from a follow-up GraphQL query
   (`archivedAt`), since the REST API only exposes the archived flag.
   On desktop viewports, clicking a column heading opens a popup with sort
   choices and that column's filter values; the heading shows a dot while the
   column is filtered. Columns with many distinct values get a search box in
   the popup: typing a few letters narrows the list to the values that
   contain them (case-insensitive substring match), and picked values stay
   picked while the list is narrowed. On narrow viewports the table reflows
   into stacked cards with a sort bar and a filter panel instead: selected
   values within a column are OR-ed and columns are AND-ed, with a
   "Filter (n)" summary and a clear action. The wiki, issues, and projects
   cells are toggle buttons:
   clicking one PATCHes its `has_*` flag on GitHub and flips the label
   between Yes and No. The Archived column shows the archive date for
   archived repositories and an Archive button for the rest; the button asks
   for confirmation in a dialog, then PATCHes `archived: true`. The Vulns
   column shows each repository's open
   Dependabot alert count, filled in from a batched GraphQL query
   (`vulnerabilityAlerts(states: [OPEN])`). The Fork of column links to the
   upstream repository for forks (a batched GraphQL pass fills in each
   fork's parent, then a REST walk resolves the network root when the
   parent is itself a fork) and shows "-" otherwise. The Description column
   shows each repository's description text, wrapped to a fixed column
   width, or "-" when there is none. The Dependabot column is Yes/No:
   whether the default branch carries `.github/dependabot.yml`.

The access token is never logged or stored server-side.

## Vercel deployment

1. Import the repo in Vercel (or `vercel` CLI). No build settings needed:
   static files at the root, one function in `api/`.
2. Set environment variables in the project settings:
   - `GITHUB_CLIENT_ID` = `Iv23liaeNUrMqK8AOlXW`
   - `GITHUB_CLIENT_SECRET` = the app's client secret
3. In the GitHub OAuth App settings, add the deployed URL (with trailing
   slash) as an **Authorization callback URL**, e.g.
   `https://<your-project>.vercel.app/`
4. Deploy. The redirect URI is derived from the page origin at runtime, so
   preview deployments work too, as long as their URLs are registered as
   callback URLs (or use the production URL only).

## GitHub app configuration note

This app uses the standard web application flow with a client secret. The
implicit flow (`response_type=token`) is no longer supported by GitHub, and
the device flow's endpoints send no CORS headers, so neither works from a
purely static page. The serverless function is what makes the redirect flow
possible.

## Local development

Static files can be served by any static server, but `/api/token` needs the
Vercel runtime (`vercel dev`) to work. For a full local test:

```
vercel dev
```

Then register `http://localhost:3000/` as a callback URL on the OAuth app.

## Files

- `index.html` - page structure and views (login, repos, loading, error)
- `app.js` - OAuth redirect flow, state check, code exchange, table render,
  column-heading filter/sort popups (desktop) and the sort bar / filter panel
  (narrow)
- `style.css` - spreadsheet-style table (gridlines, row-number gutter,
  right-aligned numbers), light/dark scheme
- `api/token.js` - Vercel serverless function: code-to-token exchange
- `vercel.json` - `cleanUrls` so `/index` resolves without extension
- `package.json` - project metadata only, no dependencies