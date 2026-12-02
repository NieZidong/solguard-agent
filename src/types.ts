export type RiskTier = 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';
export type FindingSeverity = 'info' | 'low' | 'medium' | 'high' | 'critical';
export type SwapDecision = 'ALLOW' | 'WARN' | 'BLOCK';

export interface AgentConfig {
  coingeckoApiKey: string;
  coingeckoApiTier: 'demo' | 'pro';
  solanaRpcUrl: string;
  solanaNetwork: string;
  llmProvider: 'none' | 'openai' | 'gemini' | 'ollama';
  llmApiKey: string;
  llmModel: string;
  ollamaBaseUrl: string;
  port: number;
}

export interface DataProvenance {
  solscanMintUrl: string;
  coingeckoUrl: string | null;
  geckoTerminalPoolUrl: string | null;
  solanaNetwork: string;
  coingeckoSource: string;
  fetchedAt: string;
}

export interface TokenMarketData {
  id: string;
  symbol: string;
  name: string;
  mint: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  priceChange7dPct: number | null;
  priceChange30dPct: number | null;
  athUsd: number | null;
  athChangePct: number | null;
  categories: string[];
  homepage: string | null;
  imageUrl: string | null;
  source: 'coingecko' | 'geckoterminal_fallback';
}

export interface DexPoolInfo {
  poolAddress: string;
  name: string;
  dex: string;
  baseTokenMint: string;
  quoteTokenSymbol: string;
  priceUsd: number | null;
  liquidityUsd: number;
  volume24hUsd: number;
  priceChange5mPct: number | null;
  priceChange1hPct: number | null;
  priceChange6hPct: number | null;
  priceChange24hPct: number | null;
  txns24hBuys: number;
  txns24hSells: number;
  poolCreatedAt: string | null;
}

export interface OhlcvCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
}

export interface HolderAccount {
  address: string;
  uiAmount: number;
  pctOfSupply: number;
}

export interface OnchainTokenSecurity {
  mint: string;
  network: string;
  tokenProgram: 'spl-token' | 'token-2022' | 'unknown';
  decimals: number;
  supplyUi: number;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  isToken2022: boolean;
  extensions: string[];
  topHolders: HolderAccount[];
  top1HolderPct: number;
  top5HoldersPct: number;
  top10HoldersPct: number;
  recentTxCount: number;
  rpcVerified: boolean;
  rpcError?: string;
}

export interface RiskFinding {
  severity: FindingSeverity;
  category: 'onchain' | 'liquidity' | 'concentration' | 'market' | 'orderflow';
  title: string;
  evidence: string;
  sourceUrl?: string;
}

export interface DueDiligenceReport {
  timestamp: string;
  query: string;
  mint: string;
  safetyScore: number;
  riskTier: RiskTier;
  market: TokenMarketData | null;
  onchain: OnchainTokenSecurity;
  topPools: DexPoolInfo[];
  totalLiquidityUsd: number;
  findings: RiskFinding[];
  provenance: DataProvenance;
  executiveMemo: string;
  llmMemo?: string;
}

export interface PriceMoveExplanation {
  timestamp: string;
  mint: string;
  symbol: string;
  priceUsd: number | null;
  priceChange1hPct: number | null;
  priceChange24hPct: number | null;
  volume24hUsd: number;
  totalLiquidityUsd: number;
  txns24hBuys: number;
  txns24hSells: number;
  buySellRatio24h: number | null;
  volatilityPct24h: number | null;
  drivers: string[];
  summary: string;
  candles: OhlcvCandle[];
  provenance: DataProvenance;
}

export interface SwapGuardInput {
  inputMint: string;
  outputMint: string;
  amountUsd: number;
  maxSlippageBps?: number;
}

export interface SwapGuardVerdict {
  timestamp: string;
  decision: SwapDecision;
  safetyScore: number;
  riskTier: RiskTier;
  inputMint: string;
  outputMint: string;
  amountUsd: number;
  maxSlippageBps: number;
  estimatedPriceImpactBps: number | null;
  bestPool: DexPoolInfo | null;
  reasons: string[];
  recommendations: string[];
  provenance: DataProvenance;
}

export interface WatchdogSnapshot {
  token: string;
  mint: string;
  symbol: string;
  timestamp: string;
  priceUsd: number | null;
  totalLiquidityUsd: number;
  safetyScore: number;
  riskTier: RiskTier;
  mintAuthority: string | null;
  freezeAuthority: string | null;
}

export interface WatchdogAlert {
  id: string;
  timestamp: string;
  severity: 'info' | 'warning' | 'critical';
  token: string;
  mint: string;
  title: string;
  detail: string;
  sourceUrl: string;
}
