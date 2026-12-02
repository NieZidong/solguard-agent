#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { SolGuardAgent } from './agent.js';

const agent = new SolGuardAgent();

const server = new McpServer({
  name: 'solguard-agent',
  version: '1.1.0',
});

server.tool(
  'solana_token_due_diligence',
  'Run grounded due diligence on a Solana token (by symbol or mint address) combining CoinGecko market/DEX pool data with Solana RPC mint/freeze/holder verification and verifiable provenance links.',
  {
    token: z.string().describe('Solana token symbol (e.g. JUP, BONK) or SPL mint address'),
  },
  async ({ token }) => {
    const report = await agent.analyzeToken(token);
    return {
      content: [{ type: 'text', text: JSON.stringify(report, null, 2) }],
    };
  }
);

server.tool(
  'explain_solana_price_move',
  'Explain recent price movement for a Solana token using CoinGecko OHLCV candles, DEX buy/sell orderflow, and liquidity depth.',
  {
    token: z.string().describe('Solana token symbol or SPL mint address'),
  },
  async ({ token }) => {
    const explanation = await agent.explainPriceMove(token);
    return {
      content: [{ type: 'text', text: JSON.stringify(explanation, null, 2) }],
    };
  }
);

server.tool(
  'pre_swap_safety_guard',
  'Evaluate whether a Solana token swap is safe to execute (ALLOW / WARN / BLOCK) based on on-chain token security, pool liquidity, estimated price impact, and Jupiter quote routing.',
  {
    inputToken: z.string().describe('Input token symbol or mint (e.g. SOL, USDC)'),
    outputToken: z.string().describe('Output token symbol or mint'),
    amountUsd: z.number().positive().describe('Trade size in USD'),
    maxSlippageBps: z.number().int().positive().optional().describe('Max allowed slippage in bps (default 100 = 1%)'),
  },
  async ({ inputToken, outputToken, amountUsd, maxSlippageBps }) => {
    const verdict = await agent.guardSwap({ inputToken, outputToken, amountUsd, maxSlippageBps });
    return {
      content: [{ type: 'text', text: JSON.stringify(verdict, null, 2) }],
    };
  }
);

server.tool(
  'solana_trending_pools',
  'Fetch currently trending Solana DEX pools from CoinGecko / GeckoTerminal.',
  {},
  async () => {
    const trending = await agent.getTrendingWithQuickRisk();
    return {
      content: [{ type: 'text', text: JSON.stringify(trending, null, 2) }],
    };
  }
);

server.tool(
  'inspect_solana_wallet',
  'Inspect SOL balance and SPL token holdings for a Solana wallet or Squads multisig vault.',
  {
    address: z.string().describe('Solana wallet or vault public key'),
  },
  async ({ address }) => {
    const overview = await agent.inspectWallet(address);
    return {
      content: [{ type: 'text', text: JSON.stringify(overview, null, 2) }],
    };
  }
);

server.tool(
  'run_watchdog_scan',
  'Run an autonomous watchdog scan across watched Solana tokens to detect liquidity drops, authority changes, or sharp price swings.',
  {
    tokens: z.array(z.string()).optional().describe('Optional list of tokens to add before scanning'),
  },
  async ({ tokens }) => {
    if (tokens) {
      for (const t of tokens) agent.watchdog.addToken(t);
    }
    const result = await agent.watchdog.runScanOnce();
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('SolGuard MCP Server fatal error:', err);
  process.exit(1);
});
