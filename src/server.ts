import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SolGuardAgent } from './agent.js';
import { searchRecentPosts } from './clients/x.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '..', 'public');
const agent = new SolGuardAgent(undefined, process.env.WATCHDOG_STATE_PATH || '.data/watchdog.json');

// Start autonomous watchdog loop (scans every 2 minutes in background)
agent.watchdog.start(120_000);

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(data));
}

async function readBody(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  try {
    if (url.pathname === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, {
        status: 'ok',
        network: agent.config.solanaNetwork,
        coingeckoTier: agent.config.coingeckoApiKey ? agent.config.coingeckoApiTier : 'public',
        llmProvider: agent.config.llmProvider,
        watchdogRunning: agent.watchdog.getStatus().running,
      });
      return;
    }

    if (url.pathname === '/api/analyze' && req.method === 'GET') {
      const token = url.searchParams.get('token');
      if (!token) return sendJson(res, 400, { error: 'Missing ?token= parameter' });
      const report = await agent.analyzeToken(token);
      return sendJson(res, 200, report);
    }

    if (url.pathname === '/api/discussion' && req.method === 'GET') {
      const mint = url.searchParams.get('mint') || '';
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
        return sendJson(res, 400, { error: 'A Solana mint address is required.' });
      }
      const symbol = url.searchParams.get('symbol') || '';
      const ticker = /^[a-z0-9]{2,12}$/i.test(symbol) ? symbol.toUpperCase() : '';
      const discussion = await searchRecentPosts(mint, ticker, process.env.X_BEARER_TOKEN);
      return sendJson(res, 200, discussion);
    }

    if (url.pathname === '/api/explain' && req.method === 'GET') {
      const token = url.searchParams.get('token');
      if (!token) return sendJson(res, 400, { error: 'Missing ?token= parameter' });
      const explanation = await agent.explainPriceMove(token);
      return sendJson(res, 200, explanation);
    }

    if (url.pathname === '/api/guard' && req.method === 'POST') {
      const body = await readBody(req);
      if (!body.inputToken || !body.outputToken || !body.amountUsd) {
        return sendJson(res, 400, { error: 'inputToken, outputToken, and amountUsd are required' });
      }
      const verdict = await agent.guardSwap({
        inputToken: String(body.inputToken),
        outputToken: String(body.outputToken),
        amountUsd: Number(body.amountUsd),
        maxSlippageBps: body.maxSlippageBps ? Number(body.maxSlippageBps) : undefined,
      });
      return sendJson(res, 200, verdict);
    }

    if (url.pathname === '/api/trending' && req.method === 'GET') {
      const trending = await agent.getTrendingWithQuickRisk();
      return sendJson(res, 200, { pools: trending });
    }

    if (url.pathname === '/api/wallet' && req.method === 'GET') {
      const address = url.searchParams.get('address');
      if (!address) return sendJson(res, 400, { error: 'Missing ?address= parameter' });
      const overview = await agent.inspectWallet(address);
      return sendJson(res, 200, overview);
    }

    if (url.pathname === '/api/watchdog/status' && req.method === 'GET') {
      return sendJson(res, 200, agent.watchdog.getStatus());
    }

    if (url.pathname === '/api/watchdog/watch' && req.method === 'POST') {
      const body = await readBody(req);
      if (!body.token) return sendJson(res, 400, { error: 'token is required' });
      const watchlist = agent.watchdog.addToken(String(body.token));
      return sendJson(res, 200, { watchlist });
    }

    if (url.pathname === '/api/watchdog/unwatch' && req.method === 'POST') {
      const body = await readBody(req);
      if (!body.token) return sendJson(res, 400, { error: 'token is required' });
      const watchlist = agent.watchdog.removeToken(String(body.token));
      return sendJson(res, 200, { watchlist });
    }

    if (url.pathname === '/api/watchdog/scan' && req.method === 'POST') {
      const scan = await agent.watchdog.runScanOnce();
      return sendJson(res, 200, { ...scan, status: agent.watchdog.getStatus() });
    }

    if (url.pathname === '/' || url.pathname === '/index.html') {
      const htmlPath = path.join(publicDir, 'index.html');
      const html = fs.readFileSync(htmlPath, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Internal server error',
    });
  }
});

const port = agent.config.port;
server.listen(port, () => {
  console.log(`SolGuard AI Agent Dashboard running at http://localhost:${port}`);
});
