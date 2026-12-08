const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 10000;
const API_KEY = process.env.LEADLINK_API_KEY || '';
const UPSTREAM = 'https://atabaak.leadlinkcrm.net/api/leads';
const ROOT = __dirname;
const ALLOWED_ORIGINS = new Set([
  'https://ataabak.com',
  'https://www.ataabak.com',
  'https://atabaak.onrender.com'
]);

const FORWARDED_FIELDS = [
  'name',
  'phone',
  'id_number',
  'city',
  'page',
  'utm_source',
  'utm_campaign',
  'timestamp',
  'user_agent',
  'referrer',
  'page_title'
];

function corsHeaders(origin) {
  const headers = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function sendJson(res, status, body, origin) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...corsHeaders(origin)
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 20000) {
        reject(Object.assign(new Error('too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function leadPayload(input) {
  const lead = {};
  for (const key of FORWARDED_FIELDS) {
    const value = input[key];
    if (typeof value === 'string' && value.trim()) lead[key] = value.trim();
  }
  return lead;
}

function forwardLead(lead) {
  const body = JSON.stringify(lead);
  return new Promise((resolve, reject) => {
    const req = https.request(UPSTREAM, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-API-Key': API_KEY,
        'Content-Length': Buffer.byteLength(body)
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
        resolve({ status: res.statusCode || 502, body: parsed, text });
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function handleLead(req, res) {
  const origin = req.headers.origin || '';
  if (!API_KEY) {
    sendJson(res, 500, { error: 'Lead service is not configured' }, origin);
    return;
  }
  let input = {};
  try {
    input = JSON.parse(await readBody(req) || '{}');
  } catch (e) {
    sendJson(res, e.status || 400, { error: 'Invalid JSON' }, origin);
    return;
  }
  if (typeof input.website === 'string' && input.website.trim()) {
    sendJson(res, 200, { ok: true }, origin);
    return;
  }
  const lead = leadPayload(input);
  if (!lead.name || !lead.phone || !lead.id_number) {
    sendJson(res, 400, { error: 'Name, phone, and ID are required' }, origin);
    return;
  }
  try {
    const upstream = await forwardLead(lead);
    if (upstream.status >= 200 && upstream.status < 300) {
      sendJson(res, 200, { ok: true, id: upstream.body && upstream.body.id }, origin);
      return;
    }
    sendJson(res, 502, { error: 'Lead service rejected the request' }, origin);
  } catch (e) {
    sendJson(res, 502, { error: 'Lead service is unavailable' }, origin);
  }
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8'
};

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const filePath = path.normalize(path.join(ROOT, pathname));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const type = TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const origin = req.headers.origin || '';
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/lead') {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(origin));
      res.end();
      return;
    }
    if (req.method === 'POST') {
      handleLead(req, res);
      return;
    }
    sendJson(res, 405, { error: 'Method not allowed' }, origin);
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
    return;
  }
  serveStatic(req, res);
});

server.listen(PORT, () => {
  console.log('Listening on ' + PORT);
});
