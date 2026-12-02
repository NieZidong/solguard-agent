import fs from 'node:fs';
import path from 'node:path';
import type { AgentConfig } from './types.js';

function loadDotEnv(envPath: string): void {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export function loadConfig(cwd: string = process.cwd()): AgentConfig {
  loadDotEnv(path.join(cwd, '.env'));

  const tier = process.env.COINGECKO_API_TIER === 'pro' ? 'pro' : 'demo';
  const rawProvider = (process.env.LLM_PROVIDER || 'none').toLowerCase();
  const llmProvider =
    rawProvider === 'openai' || rawProvider === 'gemini' || rawProvider === 'ollama'
      ? rawProvider
      : 'none';

  return {
    coingeckoApiKey: process.env.COINGECKO_API_KEY || '',
    coingeckoApiTier: tier,
    solanaRpcUrl: process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com',
    solanaNetwork: process.env.SOLANA_NETWORK || 'mainnet-beta',
    llmProvider,
    llmApiKey: process.env.LLM_API_KEY || '',
    llmModel: process.env.LLM_MODEL || '',
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
    port: Number(process.env.PORT || 3000),
  };
}
