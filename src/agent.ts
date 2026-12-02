import { loadConfig } from './config.js';
import { CoinGeckoClient } from './clients/coingecko.js';
import { SolanaRpcClient } from './clients/solana-rpc.js';
import { fetchJupiterQuote, type JupiterQuoteSummary } from './clients/jupiter.js';
import {
  buildDueDiligenceReport,
  buildPriceMoveExplanation,
  evaluatePreSwapGuard,
} from './analyzer/risk-engine.js';
import { synthesizeReportMemo } from './analyzer/llm-synthesizer.js';
import { AutonomousWatchdog } from './watchdog/monitor.js';
import type {
  AgentConfig,

  DueDiligenceReport,
  PriceMoveExplanation,
  SwapGuardVerdict,
} from './types.js';

export class SolGuardAgent {
  public readonly config: AgentConfig;
  public readonly cg: CoinGeckoClient;
  public readonly solana: SolanaRpcClient;
  public readonly watchdog: AutonomousWatchdog;

  constructor(config?: Partial<AgentConfig>, watchdogStatePath?: string) {
    this.config = { ...loadConfig(), ...config };
    this.cg = new CoinGeckoClient(this.config);
    this.solana = new SolanaRpcClient(this.config);
    this.watchdog = new AutonomousWatchdog((token) => this.analyzeToken(token), watchdogStatePath);
  }

  async analyzeToken(queryOrMint: string): Promise<DueDiligenceReport> {
    const mint = await this.cg.resolveSolanaMint(queryOrMint);
    const [market, onchain, pools] = await Promise.all([
      this.cg.getCoinMarketByMint(mint),
      this.solana.getTokenSecurity(mint),
      this.cg.getSolanaPools(mint),
    ]);

    const report = buildDueDiligenceReport({
      query: queryOrMint,
      mint,
      market,
      onchain,
      pools,
    });

    const llmMemo = await synthesizeReportMemo(report, this.config);
    if (llmMemo) {
      report.llmMemo = llmMemo;
    }

    return report;
  }

  async explainPriceMove(queryOrMint: string): Promise<PriceMoveExplanation> {
    const mint = await this.cg.resolveSolanaMint(queryOrMint);
    const [market, pools] = await Promise.all([
      this.cg.getCoinMarketByMint(mint),
      this.cg.getSolanaPools(mint),
    ]);

    const topPool = [...pools].sort((a, b) => b.liquidityUsd - a.liquidityUsd)[0];
    const candles = topPool
      ? await this.cg.getPoolOhlcv(topPool.poolAddress, 'hour', 24, topPool.baseTokenMint === mint ? 'base' : 'quote').catch(() => [])
      : [];

    return buildPriceMoveExplanation({
      mint,
      market,
      pools,
      candles,
      network: this.config.solanaNetwork,
    });
  }

  async guardSwap(params: {
    inputToken: string;
    outputToken: string;
    amountUsd: number;
    maxSlippageBps?: number;
  }): Promise<SwapGuardVerdict & { quote: JupiterQuoteSummary | null; executionBlocked: boolean }> {
    if (!Number.isFinite(params.amountUsd) || params.amountUsd <= 0 ||
        (params.maxSlippageBps !== undefined && (!Number.isInteger(params.maxSlippageBps) ||
        params.maxSlippageBps < 1 || params.maxSlippageBps > 10000))) {
      throw new Error('Enter a positive USD amount and slippage between 1 and 10000 bps.');
    }
    const [inputMint, outputMint] = await Promise.all([
      this.cg.resolveSolanaMint(params.inputToken),
      this.cg.resolveSolanaMint(params.outputToken),
    ]);
    const [inputMarket, outputReport] = await Promise.all([
      this.cg.getCoinMarketByMint(inputMint).catch(() => null),
      this.analyzeToken(outputMint),
    ]);

    const verdict = evaluatePreSwapGuard(
      {
        inputMint,
        outputMint,
        amountUsd: params.amountUsd,
        maxSlippageBps: params.maxSlippageBps,
      },
      outputReport
    );

    const executionBlocked = verdict.decision === 'BLOCK';
    let quote: JupiterQuoteSummary | null = null;

    if (!executionBlocked) {
      const input = await this.solana.getTokenSecurity(inputMint);
      const price = inputMarket?.priceUsd;
      if (!input.rpcVerified || !price || price <= 0) {
        throw new Error('Quote unavailable: missing verified input decimals or market price.');
      }
      const baseAmount = Math.floor(params.amountUsd / price * 10 ** input.decimals);
      if (!Number.isSafeInteger(baseAmount) || baseAmount < 1) {
        throw new Error('Amount exceeds supported precision or is below one token unit.');
      }

      quote = await fetchJupiterQuote({
        inputMint,
        outputMint,
        amountLamportsOrBase: baseAmount,
        slippageBps: verdict.maxSlippageBps,
        fallbackImpactPct: (verdict.estimatedPriceImpactBps ?? 0) / 100,
        fallbackDex: verdict.bestPool?.dex,
      });
    }

    if (quote) {
      const price = outputReport.market?.priceUsd;
      const outputValue = Number(quote.outAmount) / 10 ** outputReport.onchain.decimals * (price ?? 0);
      const gapBps = (1 - outputValue / params.amountUsd) * 10000;
      if (quote.source !== 'jupiter_api' || !price || !Number.isFinite(gapBps) || gapBps > verdict.maxSlippageBps) {
        return { ...verdict, decision: 'BLOCK', reasons: [
          ...verdict.reasons.filter(reason => !reason.startsWith('All checks passed')),
          quote.source !== 'jupiter_api' ? 'Live Jupiter route unavailable.' :
          !price ? 'Output reference price unavailable.' : 'Quoted output falls outside the reference-price tolerance.'
        ], recommendations: ['Refresh market data and request a new quote.'], executionBlocked: true, quote };
      }
    }
    return { ...verdict, quote, executionBlocked };
  }

  async getTrendingWithQuickRisk(): Promise<
    Array<{
      poolName: string;
      dex: string;
      mint: string;
      poolAddress: string;
      priceUsd: number | null;
      liquidityUsd: number;
      volume24hUsd: number;
      priceChange24hPct: number | null;
      geckoTerminalUrl: string;
    }>
  > {
    const pools = await this.cg.getTrendingSolanaPools();
    return pools.map((p) => ({
      poolName: p.name,
      dex: p.dex,
      mint: p.baseTokenMint,
      poolAddress: p.poolAddress,
      priceUsd: p.priceUsd,
      liquidityUsd: p.liquidityUsd,
      volume24hUsd: p.volume24hUsd,
      priceChange24hPct: p.priceChange24hPct,
      geckoTerminalUrl: `https://www.geckoterminal.com/solana/pools/${p.poolAddress}`,
    }));
  }

  async inspectWallet(address: string) {
    return this.solana.getWalletOverview(address);
  }
}
