export { SolGuardAgent } from './agent.js';
export { loadConfig } from './config.js';
export { CoinGeckoClient, isLikelySolanaAddress } from './clients/coingecko.js';
export { SolanaRpcClient } from './clients/solana-rpc.js';
export { fetchJupiterQuote } from './clients/jupiter.js';
export { AutonomousWatchdog, detectSnapshotAnomalies } from './watchdog/monitor.js';
export {
  buildDueDiligenceReport,
  buildPriceMoveExplanation,
  buildProvenance,
  evaluatePreSwapGuard,
} from './analyzer/risk-engine.js';
export * from './types.js';
