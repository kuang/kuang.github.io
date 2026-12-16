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

## Domestic travel data

`travel.html` stays on GitHub Pages and reads `GET /api/travel/domestic` from Railway. The local Express preview uses the same endpoint on localhost.

The data lives in `_server/data/domestic-travel.json`. The spreadsheet supplied the list of visits. College markers use campus coordinates from the [NCES IPEDS 2024 directory](https://nces.ed.gov/ipeds/datacenter/DataFiles.aspx?gotoReportId=7&year=2024). Park markers use National Park Service reference points from [Park Atlas open data](https://theparkatlas.com/data/parks/). Coordinates are ordered as longitude, then latitude.

## International travel data

The international sidebar ships with an initial visit list in `travel.html` so it can render before the network request. The page uses the most recently fetched list when available and refreshes it from `GET /api/travel/international`. The backend seeds that endpoint from `_server/data/international-travel.json`. Admin edits persist in the same volume as the other editable lists. Visits can link to an existing gallery in `js/imageURLs.js`.

## Site admin

[Site admin](https://justinkuang.com/admin.html) redirects to the owner sign-in on Railway. The owner can edit domestic map markers, visited states, international visits, Internet Reads, and Books. The public pages stay on GitHub Pages and read the latest published data from the backend. Books starts with the imported spreadsheet entries in `_server/data/books.json`, and the public Books page reads `GET /api/books`.

To enable admin on Railway, attach a volume at `/data` and set a private `ADMIN_PASSWORD` service variable to the password you want to use. Sign in with that exact value. Railway provides the public domain and volume path to the app. Until both the password and volume are configured, the public API serves the checked-in seed lists.

For local editing, set `ADMIN_PASSWORD` before starting the server and visit [localhost:3000/admin](http://localhost:3000/admin). Local saves go to `_server/runtime/site-content.json` unless `SITE_DATA_DIR` is set. Both lists are seeded from the repo until the first save. The admin writes updates atomically to a JSON file on disk. Sign-in sessions expire after eight hours or a server restart.
