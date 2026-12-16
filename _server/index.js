const express = require('express');
const compression = require('compression');
const path = require('node:path');
const { router: gdpRoutes, initializeGdpCache } = require('./gdp');
const { readSection } = require('./site-content');
const adminRoutes = require('./admin');

const app = express();
const siteRoot = path.resolve(__dirname, '..');
const port = process.env.PORT || 3000;
const host = process.env.HOST || '0.0.0.0';
const backendOnly = process.argv.includes('--backend-only');

app.set('etag', 'strong');
app.use(compression());
app.get('/healthz', (req, res) => res.sendStatus(200));
for (const [url, section] of [
  ['/api/travel/domestic', 'travel'],
  ['/api/travel/international', 'international'],
  ['/api/internet-reads', 'reads'],
  ['/api/books', 'books'],
]) {
  app.get(url, (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cache-Control', 'public, no-cache');
    res.json(readSection(section).value);
  });
}
app.use('/admin', adminRoutes);
app.use(gdpRoutes);

app.use('/js/gdp/vendor', express.static(path.join(siteRoot, 'js/gdp/vendor'), {
  immutable: true,
  maxAge: '1y',
}));
if (backendOnly) {
  app.use('/js/gdp', express.static(path.join(siteRoot, 'js/gdp'), {
    index: false,
  }));
  app.get('/', (req, res) => res.redirect(`/gdp.html${req.originalUrl.slice(1)}`));
} else {
  for (const directory of ['css', 'images', 'js']) {
    app.use(`/${directory}`, express.static(path.join(siteRoot, directory), {
      dotfiles: 'deny',
      index: false,
      maxAge: directory === 'js' ? 0 : '1h',
    }));
  }
  app.get('/', (req, res) => res.sendFile('index.html', { root: siteRoot }));
  app.get(/^\/(?:[\w-]+\.html|favicon\.ico|sitemap\.xml)$/, (req, res) => {
    res.sendFile(req.path.slice(1), { root: siteRoot });
  });
}

app.listen(port, host, () => {
  console.log(`Personal site listening on port ${port}`);
  initializeGdpCache();
});
