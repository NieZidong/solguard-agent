# SolGuard AI Agent

**Grounded Solana Token Due-Diligence, Price-Move Attribution, Pre-Swap Safety Guard & Autonomous Watchdog** powered by **CoinGecko API / GeckoTerminal Onchain**, **Solana JSON-RPC**, and **Jupiter Quote Routing**.

Built for the **Long Tail: AI Agents with CoinGecko Data** track (CoinGecko API x Superteam Hackathon).

---

## Demo

[Watch the browser recording (MP4)](demo/solguard-demo.mp4). Follow JUP due diligence, the X discussion panel, BONK price movement, a USDC swap-intent check, a Watchdog scan, and Solana trending pools. The recording replays verified API responses. The X panel demonstrates the search link without an API key.

![Jupiter token due diligence](demo/due-diligence.png)
![BONK price movement and hourly candles](demo/price-move.png)
![Autonomous Watchdog scan](demo/watchdog.png)

## Why SolGuard?

AI trading and research agents on Solana frequently hallucinate token fundamentals or execute swaps into illiquid/malicious pools. **SolGuard** grounds every score, alert, and swap decision in verifiable real-time telemetry—with clickable **Solscan**, **CoinGecko**, and **GeckoTerminal** provenance links on every finding:

1. **CoinGecko Market & Onchain DEX Data** (`api.coingecko.com` / `pro-api.coingecko.com` + Solana DEX pools & 24h OHLCV candles).
2. **Solana On-Chain RPC Verification** (`getAccountInfo`, `getTokenLargestAccounts`, `getSignaturesForAddress`, `getBalance`, `getTokenAccountsByOwner`).
3. **Pre-swap check and wallet intent signing**: Checks live market data, on-chain authorities and Jupiter quotes. Eligible requests can sign a message with Phantom/Solflare. Execution requires a separate transaction on Jupiter.
4. **Autonomous Watchdog Loop**: Continuously monitors watched Solana tokens in the background and raises timestamped alerts on liquidity drops (>=15%), safety score drops, authority activations, or sharp price swings (>=8%).

It runs **100% deterministically with zero paid LLM keys required**, and optionally supports OpenAI, Gemini, or local Ollama for natural-language synthesis.

---

## How CoinGecko API is used

Token-market and Solana pool endpoints supply USD prices, pool reserves and DEX activity. Hourly OHLCV follows the requested mint on either side of the pool. A failed pool request skips the scan and retains the last successful snapshot.

## How Solana is used

The agent checks parsed SPL mint accounts, token authorities and decimals over JSON-RPC. Unknown authorities block intent signing. Watchdog saves its watchlist, alerts and two successful observations per mint in `.data/watchdog.json`. Set `WATCHDOG_STATE_PATH` to a persistent volume on hosted deployments.

## Recent discussion on X

Token reports link to the latest X search for the token. Set `X_BEARER_TOKEN` in the server's `.env` to load public posts from the last seven days on demand. The server caches repeated searches for five minutes. X API reads may incur charges. Posts are shown with links to X and are independent of the token risk score.

## Features & Surfaces

- **Interactive Web Dashboard (`npm start` -> `http://localhost:3000`)**:
  - **Token Due Diligence**: 0–100 Safety Score, Risk Tier (`LOW` / `MODERATE` / `HIGH` / `CRITICAL`), Mint/Freeze Authority & Token-2022 checks, and clickable provenance citations.
  - **Price-Move & 24h Chart**: Inline SVG 24h OHLCV price chart, buy/sell orderflow bar, volume-to-liquidity turnover, and volatility attribution.
  - **Pre-Swap Safety Guard**: Evaluates swap risk + Jupiter quote routing; blocks unsafe intent signing and enables Phantom/Solflare wallet signing for approved trades.
  - **Autonomous Watchdog**: Live watchlist management, background scanning loop, snapshot history, and anomaly alerts.
  - **Trending Solana Pools**: Real-time trending pool discovery with one-click due diligence.
- **MCP Server (`npm run mcp`)**: Exposes 6 Model Context Protocol tools over `stdio` for Claude Desktop, Cursor, or any MCP-compatible AI agent:
  - `solana_token_due_diligence`
  - `explain_solana_price_move`
  - `pre_swap_safety_guard`
  - `solana_trending_pools`
  - `inspect_solana_wallet`
  - `run_watchdog_scan`
- **CLI (`npm run cli`)**: `analyze`, `explain`, `guard`, `trending`, `wallet`.

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment (optional — works out of the box with public endpoints)
cp .env.example .env

# 3. Run unit tests & build
npm test
npm run build

# 4. Launch Web Dashboard + Autonomous Watchdog
npm start
# Open http://localhost:3000
```

### Deploy Free Live Demo (Render / Docker)
- **Render**: Connect your GitHub repo — `render.yaml` is pre-configured for Render's free Node.js tier.
- **Docker**: `docker build -t solguard-agent . && docker run -p 3000:3000 solguard-agent`

---

## Environment Variables

See `.env.example` (**never commit `.env` or API keys**):
- `COINGECKO_API_KEY` — Optional CoinGecko Demo or Analyst/Pro key.
- `COINGECKO_API_TIER` — `demo` or `pro`.
- `SOLANA_RPC_URL` — Defaults to `https://api.mainnet-beta.solana.com` (devnet also supported).
- `LLM_PROVIDER` — `none` (default, deterministic), `openai`, `gemini`, or `ollama`.
