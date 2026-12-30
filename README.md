# githubdash

A single static page that signs in with GitHub (OAuth implicit flow) and lists
the signed-in user's repositories in a table. No backend; everything runs in
the browser and talks directly to api.github.com.

Hosted at https://brimstone.github.io/githubdash/

## How it works

1. Click "Login with GitHub", which redirects to
   `https://github.com/login/oauth/authorize` with client id
   `Iv23liaeNUrMqK8AOlXW`, scope `repo`, and the redirect URI
   `https://brimstone.github.io/githubdash/`.
2. GitHub redirects back with the access token in the URL fragment.
3. The token is kept in `sessionStorage` and used to fetch `/user` and
   `/user/repos` (paginated, 100 per page), sorted by last updated.

## GitHub app configuration

In the OAuth App settings (Developer settings > OAuth Apps), set the
**Authorization callback URL** to:

```
https://brimstone.github.io/githubdash/
```

It must match `REDIRECT_URI` in `app.js` exactly.

## Local testing

GitHub requires a registered callback URL, so local testing is limited to
`http://localhost` only if that exact URL is also registered on the OAuth app.
Otherwise deploy to the gh-pages site first.

```
python3 -m http.server 8000
```

## Files

- `index.html` - page structure and views (login, repos, loading, error)
- `style.css` - light/dark styles (follows system preference)
- `app.js` - OAuth flow, API calls, table rendering