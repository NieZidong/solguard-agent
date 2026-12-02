#!/usr/bin/env node
import { SolGuardAgent } from './agent.js';

function printUsage(): void {
  console.log(`
SolGuard AI Agent CLI — Grounded Solana Due Diligence & Pre-Swap Safety Guard

Usage:
  npm run cli -- analyze <symbol-or-mint>
  npm run cli -- explain <symbol-or-mint>
  npm run cli -- guard <inputToken> <outputToken> <amountUsd> [maxSlippageBps]
  npm run cli -- trending
  npm run cli -- wallet <solana-address>

Examples:
  npm run cli -- analyze JUP
  npm run cli -- explain BONK
  npm run cli -- guard SOL JUP 5000 100
  npm run cli -- trending
`);
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (!cmd || cmd === '--help' || cmd === '-h') {
    printUsage();
    process.exit(0);
  }

  const agent = new SolGuardAgent();

  switch (cmd) {
    case 'analyze': {
      const target = args[1];
      if (!target) {
        console.error('Error: missing <symbol-or-mint>');
        process.exit(1);
      }
      const report = await agent.analyzeToken(target);
      console.log(JSON.stringify(report, null, 2));
      break;
    }
    case 'explain': {
      const target = args[1];
      if (!target) {
        console.error('Error: missing <symbol-or-mint>');
        process.exit(1);
      }
      const explanation = await agent.explainPriceMove(target);
      console.log(JSON.stringify(explanation, null, 2));
      break;
    }
    case 'guard': {
      const [, inputToken, outputToken, amountStr, slippageStr] = args;
      if (!inputToken || !outputToken || !amountStr) {
        console.error('Error: usage: guard <inputToken> <outputToken> <amountUsd> [maxSlippageBps]');
        process.exit(1);
      }
      const verdict = await agent.guardSwap({
        inputToken,
        outputToken,
        amountUsd: Number(amountStr),
        maxSlippageBps: slippageStr ? Number(slippageStr) : undefined,
      });
      console.log(JSON.stringify(verdict, null, 2));
      break;
    }
    case 'trending': {
      const trending = await agent.getTrendingWithQuickRisk();
      console.log(JSON.stringify(trending, null, 2));
      break;
    }
    case 'wallet': {
      const addr = args[1];
      if (!addr) {
        console.error('Error: missing <solana-address>');
        process.exit(1);
      }
      const overview = await agent.inspectWallet(addr);
      console.log(JSON.stringify(overview, null, 2));
      break;
    }
    default:
      console.error(`Unknown command: ${cmd}`);
      printUsage();
      process.exit(1);
  }
}

main().catch((err) => {
  console.error('CLI Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
