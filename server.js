const express = require('express');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;
const CONFIG_FILE = path.join(__dirname, 'config.json');

// claude.ai internal endpoints that carry usage data
const CLAUDE_USAGE_ENDPOINTS = [
  'https://claude.ai/api/usage_limits',
  'https://claude.ai/api/organizations/{org}/usage',
];

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeConfig(data) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(data, null, 2));
}

app.get('/api/config', (req, res) => {
  const cfg = readConfig();
  res.json({
    hasSessionKey: !!cfg.sessionKey,
    endpoint: cfg.endpoint || '',
    orgId: cfg.orgId || '',
  });
});

app.post('/api/config', (req, res) => {
  const cfg = readConfig();
  const { sessionKey, endpoint, orgId } = req.body;
  if (sessionKey !== undefined) cfg.sessionKey = sessionKey;
  if (endpoint !== undefined) cfg.endpoint = endpoint;
  if (orgId !== undefined) cfg.orgId = orgId;
  writeConfig(cfg);
  res.json({ ok: true });
});

app.get('/api/usage', async (req, res) => {
  const cfg = readConfig();

  if (!cfg.sessionKey) {
    return res.status(401).json({ error: 'No session key configured. Open Settings to add it.' });
  }

  // Build the URL — replace {org} placeholder if an orgId is set
  let url = cfg.endpoint || 'https://claude.ai/api/usage_limits';
  if (cfg.orgId) {
    url = url.replace('{org}', cfg.orgId);
  }

  try {
    const response = await fetch(url, {
      headers: {
        'Accept': 'application/json',
        'Cookie': `sessionKey=${cfg.sessionKey}`,
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Referer': 'https://claude.ai/settings/usage',
        'sec-fetch-site': 'same-origin',
        'sec-fetch-mode': 'navigate',
      },
    });

    if (response.status === 401 || response.status === 403) {
      return res.status(401).json({ error: 'Session expired or invalid. Update your session key in Settings.' });
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      const text = await response.text();
      return res.status(502).json({
        error: 'Unexpected response from claude.ai (not JSON). Check the endpoint URL in Settings.',
        hint: text.slice(0, 200),
      });
    }

    const data = await response.json();
    res.json({ ok: true, data, fetchedAt: new Date().toISOString(), url });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`\n  Anthropic Usage Monitor running at http://localhost:${PORT}\n`);
  if (!readConfig().sessionKey) {
    console.log('  No session key found — open the app and go to Settings to configure it.\n');
  }
});
