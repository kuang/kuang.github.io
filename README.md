# kuang.github.io
https://justinkuang.com/

## Run the site and backend

Use Node.js 22 or newer.

```sh
npm ci
npm start
```

Open [the site](http://localhost:3000/) or [the GDP comparator](http://localhost:3000/gdp.html). Set `PORT` to override port 3000, or run `npm run dev` to restart the server when code changes.

The Express app in `_server/index.js` serves the existing site. The GDP router in `_server/gdp.js` renders the comparator on `/gdp.html` and `/gdp`. It uses the original IMF data source and serves both `/api/gdp?countries=USA,JPN` and the legacy `/api/gdp/USA` endpoint. Its disk cache is local to the running instance and is ignored by Git.

GitHub Pages hosts the static site. Its `gdp.html` forwards to the Railway comparator and preserves query parameters. Railway builds the repo from its root using `railway.toml`, which starts Express in backend-only mode and checks `/healthz`. In that mode Express serves the GDP routes and chart assets, and the Railway root URL forwards to `/gdp.html` to support existing links.
