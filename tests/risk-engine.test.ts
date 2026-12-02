import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDueDiligenceReport,
  buildPriceMoveExplanation,
  evaluatePreSwapGuard,
} from '../src/analyzer/risk-engine.js';
import type { DexPoolInfo, OnchainTokenSecurity, TokenMarketData } from '../src/types.js';

const safeOnchain: OnchainTokenSecurity = {
  mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  network: 'mainnet-beta',
  tokenProgram: 'spl-token',
  decimals: 6,
  supplyUi: 10_000_000_000,
  mintAuthority: null,
  freezeAuthority: null,
  isToken2022: false,
  extensions: [],
  topHolders: [{ address: 'Holder1', uiAmount: 500_000_000, pctOfSupply: 5 }],
  top1HolderPct: 5,
  top5HoldersPct: 18,
  top10HoldersPct: 28,
  recentTxCount: 20,
  rpcVerified: true,
};

const deepPool: DexPoolInfo = {
  poolAddress: 'Pool111111111111111111111111111111111111111',
  name: 'JUP / USDC',
  dex: 'orca',
  baseTokenMint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  quoteTokenSymbol: 'USDC',
  priceUsd: 0.85,
  liquidityUsd: 4_500_000,
  volume24hUsd: 8_200_000,
  priceChange5mPct: 0.3,
  priceChange1hPct: 1.5,
  priceChange6hPct: 4.1,
  priceChange24hPct: 7.2,
  txns24hBuys: 3200,
  txns24hSells: 2100,
  poolCreatedAt: '2024-01-31T00:00:00Z',
};

const sampleMarket: TokenMarketData = {
  id: 'jupiter-exchange-solana',
  symbol: 'JUP',
  name: 'Jupiter',
  mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  priceUsd: 0.85,
  marketCapUsd: 1_100_000_000,
  fdvUsd: 8_500_000_000,
  volume24hUsd: 80_000_000,
  priceChange24hPct: 7.2,
  priceChange7dPct: 12.4,
  priceChange30dPct: 20.1,
  athUsd: 2.0,
  athChangePct: -57.5,
  categories: ['Solana Ecosystem', 'DEX'],
  homepage: 'https://jup.ag',
  imageUrl: null,
  source: 'coingecko',
};

describe('SolGuard Risk Engine', () => {
  it('assigns LOW risk and high score for renounced, liquid tokens', () => {
    const report = buildDueDiligenceReport({
      query: 'JUP',
      mint: safeOnchain.mint,
      market: sampleMarket,
      onchain: safeOnchain,
      pools: [deepPool],
    });
    assert.equal(report.riskTier, 'LOW');
    assert.ok(report.safetyScore >= 80);
  });

  it('flags CRITICAL risk when mint+freeze authority active and liquidity is thin', () => {
    const riskyReport = buildDueDiligenceReport({
      query: 'SCAM',
      mint: 'ScamMint11111111111111111111111111111111111',
      market: { ...sampleMarket, fdvUsd: 50_000_000 },
      onchain: {
        ...safeOnchain,
        mintAuthority: 'BadAuth111',
        freezeAuthority: 'BadFreeze111',
        top10HoldersPct: 85,
      },
      pools: [{ ...deepPool, liquidityUsd: 3_000, volume24hUsd: 12_000 }],
    });
    assert.equal(riskyReport.riskTier, 'CRITICAL');
    assert.ok(riskyReport.safetyScore < 30);
    assert.ok(riskyReport.findings.some((f) => f.title.includes('Mint Authority')));
    assert.ok(riskyReport.findings.some((f) => f.title.includes('Freeze Authority')));
  });

  it('blocks swaps with excessive price impact or freeze authority', () => {
    const report = buildDueDiligenceReport({
      query: 'JUP',
      mint: safeOnchain.mint,
      market: sampleMarket,
      onchain: safeOnchain,
      pools: [{ ...deepPool, liquidityUsd: 20_000 }],
    });
    const verdict = evaluatePreSwapGuard(
      {
        inputMint: 'So11111111111111111111111111111111111111112',
        outputMint: safeOnchain.mint,
        amountUsd: 1_000,
        maxSlippageBps: 100,
      },
      report
    );
    assert.equal(verdict.decision, 'BLOCK');
    assert.ok((verdict.estimatedPriceImpactBps ?? 0) > 200);
  });

  it('explains price moves using OHLCV and orderflow', () => {
    const explanation = buildPriceMoveExplanation({
      mint: safeOnchain.mint,
      market: sampleMarket,
      pools: [deepPool],
      candles: [
        { timestamp: 1, open: 0.8, high: 0.9, low: 0.75, close: 0.85, volumeUsd: 100_000 },
      ],
    });
    assert.equal(explanation.symbol, 'JUP');
    assert.equal(explanation.volatilityPct24h, 20);
    assert.ok(explanation.drivers.length >= 3);
  });
});

it('blocks intent signing when authorities could not be verified', () => {
  const report = buildDueDiligenceReport({query: 'JUP', mint: safeOnchain.mint, market: sampleMarket,
    pools: [deepPool], onchain: {...safeOnchain, rpcVerified: false}});
  assert.equal(evaluatePreSwapGuard({ inputMint: 'SOL', outputMint: report.mint, amountUsd: 10 }, report).decision, 'BLOCK');
});

it('retains the successful snapshot across a failed scan and restart', async () => {
  const { AutonomousWatchdog } = await import('../src/watchdog/monitor.js');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'solguard-'));
  try {
    const report = buildDueDiligenceReport({query: 'JUP', mint: safeOnchain.mint, market: sampleMarket, pools: [deepPool], onchain: safeOnchain});
    let available = true;
    const analyze = async () => {
      if (!available) throw new Error('Pool request timed out');
      return report;
    };
    const file = join(dir, 'state.json');
    const watch = new AutonomousWatchdog(analyze, file);
    watch.removeToken('BONK');
    const first = await watch.runScanOnce();
    available = false;
    assert.deepEqual((await watch.runScanOnce()).snapshots, first.snapshots);
    const restarted = new AutonomousWatchdog(analyze, file);
    available = true;
    assert.deepEqual((await restarted.runScanOnce()).newAlerts, []);
    assert.deepEqual(restarted.getStatus().previousSnapshots, first.snapshots);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
