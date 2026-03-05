const express = require('express');
const http = require('http');
const path = require('path');
const { URL } = require('url');
const httpProxy = require('http-proxy');

const PORT = 3000;
const app = express();

const proxy = httpProxy.createProxyServer({
  ws: true,
  changeOrigin: true,
  followRedirects: true,
  autoRewrite: true,
  xfwd: true,
  secure: false
});

proxy.on('error', (err, req, res) => {
  if (res && !res.headersSent) {
    res.status(502).json({ error: 'Proxy request failed', details: err.message });
    return;
  }

  if (res && typeof res.end === 'function') {
    res.end();
  }
});

app.use(express.static(path.join(__dirname, 'public')));

function looksLikeUrl(value) {
  if (!value || /\s/.test(value)) {
    return false;
  }

  if (/^https?:\/\//i.test(value)) {
    return true;
  }

  return /^[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(value);
}

function toProxyUrl(input) {
  const value = String(input || '').trim();

  if (!value) {
    return null;
  }

  if (looksLikeUrl(value)) {
    const normalized = /^https?:\/\//i.test(value) ? value : `https://${value}`;

    try {
      return new URL(normalized).toString();
    } catch {
      return null;
    }
  }

  return `https://duckduckgo.com/?q=${encodeURIComponent(value)}`;
}

function extractRawTarget(querySource) {
  if (!querySource) {
    return null;
  }

  if (typeof querySource.get === 'function') {
    return querySource.get('url');
  }

  return querySource.url;
}

function buildTarget(querySource) {
  const raw = extractRawTarget(querySource);

  if (!raw) {
    return null;
  }

  try {
    return new URL(String(raw));
  } catch {
    return null;
  }
}

app.get('/go', (req, res) => {
  const raw = String(req.query.q || '').trim();
  const target = toProxyUrl(raw);

  if (!target) {
    res.redirect('/');
    return;
  }

  // Search terms should go straight to DuckDuckGo. Only explicit URLs use proxy.
  if (!looksLikeUrl(raw)) {
    res.redirect(target);
    return;
  }

  res.redirect(`/proxy?url=${encodeURIComponent(target)}`);
});

app.use('/proxy', (req, res) => {
  const target = buildTarget(req.query);

  if (!target) {
    res.status(400).json({ error: 'Invalid or missing target URL' });
    return;
  }

  req.url = `${target.pathname}${target.search}`;
  proxy.web(req, res, { target: target.origin });
});

const server = http.createServer(app);

server.on('upgrade', (req, socket, head) => {
  const host = req.headers.host;

  if (!host) {
    socket.destroy();
    return;
  }

  const searchParams = new URL(`http://${host}${req.url}`).searchParams;
  const target = buildTarget(searchParams);

  if (!target) {
    socket.destroy();
    return;
  }

  req.url = `${target.pathname}${target.search}`;
  proxy.ws(req, socket, head, { target: target.origin });
});

server.listen(PORT, () => {
  console.log(`Proxy server running at http://localhost:${PORT}`);
});
