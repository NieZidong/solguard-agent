import type {
  DataProvenance,
  DexPoolInfo,
  DueDiligenceReport,
  OhlcvCandle,
  OnchainTokenSecurity,
  PriceMoveExplanation,
  RiskFinding,
  RiskTier,
  SwapDecision,
  SwapGuardInput,
  SwapGuardVerdict,
  TokenMarketData,
} from '../types.js';

function formatUsd(val: number | null | undefined): string {
  if (val == null || Number.isNaN(val)) return 'N/A';
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `$${(val / 1e3).toFixed(2)}K`;
  if (val >= 1) return `$${val.toFixed(2)}`;
  return `$${val.toPrecision(4)}`;
}

function classifyTier(score: number): RiskTier {
  if (score >= 80) return 'LOW';
  if (score >= 55) return 'MODERATE';
  if (score >= 30) return 'HIGH';
  return 'CRITICAL';
}

export function buildProvenance(params: {
  mint: string;
  network?: string;
  market: TokenMarketData | null;
  topPool?: DexPoolInfo | null;
  fetchedAt?: string;
}): DataProvenance {
  const { mint, market, topPool } = params;
  const network = params.network || 'mainnet-beta';
  const clusterParam = network === 'devnet' ? '?cluster=devnet' : '';
  return {
    solscanMintUrl: `https://solscan.io/token/${mint}${clusterParam}`,
    coingeckoUrl:
      market && market.source === 'coingecko'
        ? `https://www.coingecko.com/en/coins/${market.id}`
        : null,
    geckoTerminalPoolUrl: topPool?.poolAddress
      ? `https://www.geckoterminal.com/solana/pools/${topPool.poolAddress}`
      : null,
    solanaNetwork: network,
    coingeckoSource: market?.source || 'geckoterminal_onchain',
    fetchedAt: params.fetchedAt || new Date().toISOString(),
  };
}

export function buildDueDiligenceReport(params: {
  query: string;
  mint: string;
  market: TokenMarketData | null;
  onchain: OnchainTokenSecurity;
  pools: DexPoolInfo[];
}): DueDiligenceReport {
  const { query, mint, market, onchain, pools } = params;
  const findings: RiskFinding[] = [];
  let score = 100;

  const sortedPools = [...pools].sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  const topPool = sortedPools[0] || null;
  const totalLiquidityUsd = sortedPools.reduce((sum, p) => sum + p.liquidityUsd, 0);
  const totalVolume24h =
    market?.volume24hUsd ?? sortedPools.reduce((sum, p) => sum + p.volume24hUsd, 0);

  const now = new Date().toISOString();
  const provenance = buildProvenance({
    mint,
    network: onchain.network,
    market,
    topPool,
    fetchedAt: now,
  });

  // 1. On-chain Mint & Freeze Authority Checks
  if (!onchain.rpcVerified) {
    score -= 15;
    findings.push({
      severity: 'medium',
      category: 'onchain',
      title: 'Solana RPC verification incomplete',
      evidence: onchain.rpcError || 'Could not verify SPL mint metadata on-chain.',
      sourceUrl: provenance.solscanMintUrl,
    });
  } else {
    if (onchain.mintAuthority) {
      score -= 25;
      findings.push({
        severity: 'high',
        category: 'onchain',
        title: 'Active Mint Authority detected',
        evidence: `Authority ${onchain.mintAuthority} can mint additional supply at any time.`,
        sourceUrl: provenance.solscanMintUrl,
      });
    } else {
      findings.push({
        severity: 'info',
        category: 'onchain',
        title: 'Mint Authority renounced',
        evidence: 'Supply is fixed on-chain (mintAuthority = null).',
        sourceUrl: provenance.solscanMintUrl,
      });
    }

    if (onchain.freezeAuthority) {
      score -= 20;
      findings.push({
        severity: 'high',
        category: 'onchain',
        title: 'Active Freeze Authority detected',
        evidence: `Authority ${onchain.freezeAuthority} can freeze token accounts.`,
        sourceUrl: provenance.solscanMintUrl,
      });
    } else {
      findings.push({
        severity: 'info',
        category: 'onchain',
        title: 'Freeze Authority renounced',
        evidence: 'Token accounts cannot be arbitrarily frozen (freezeAuthority = null).',
        sourceUrl: provenance.solscanMintUrl,
      });
    }

    if (onchain.isToken2022 && onchain.extensions.length > 0) {
      const riskyExts = onchain.extensions.filter((e) =>
        /permanentDelegate|transferFee|transferHook/i.test(e)
      );
      if (riskyExts.length > 0) {
        score -= 15;
        findings.push({
          severity: 'medium',
          category: 'onchain',
          title: 'Token-2022 privileged extensions active',
          evidence: `Extensions detected: ${riskyExts.join(', ')}.`,
          sourceUrl: provenance.solscanMintUrl,
        });
      }
    }

    // 2. Holder concentration
    if (onchain.top10HoldersPct > 70) {
      score -= 20;
      findings.push({
        severity: 'high',
        category: 'concentration',
        title: 'Severe top-10 holder concentration',
        evidence: `Top 10 accounts hold ${onchain.top10HoldersPct}% of supply (top 1: ${onchain.top1HolderPct}%).`,
        sourceUrl: provenance.solscanMintUrl,
      });
    } else if (onchain.top10HoldersPct > 50) {
      score -= 10;
      findings.push({
        severity: 'medium',
        category: 'concentration',
        title: 'Elevated top-10 holder concentration',
        evidence: `Top 10 accounts hold ${onchain.top10HoldersPct}% of supply (includes DEX pools if applicable).`,
        sourceUrl: provenance.solscanMintUrl,
      });
    } else if (onchain.topHolders.length > 0) {
      findings.push({
        severity: 'info',
        category: 'concentration',
        title: 'Healthy holder distribution',
        evidence: `Top 10 accounts hold ${onchain.top10HoldersPct}% of supply.`,
        sourceUrl: provenance.solscanMintUrl,
      });
    }
  }

  // 3. Liquidity & Market Depth
  const poolSourceUrl = provenance.geckoTerminalPoolUrl || provenance.coingeckoUrl || undefined;
  if (totalLiquidityUsd < 10_000) {
    score -= 25;
    findings.push({
      severity: 'critical',
      category: 'liquidity',
      title: 'Critically thin DEX liquidity',
      evidence: `Total tracked Solana pool liquidity is ${formatUsd(totalLiquidityUsd)} across ${sortedPools.length} pool(s).`,
      sourceUrl: poolSourceUrl,
    });
  } else if (totalLiquidityUsd < 50_000) {
    score -= 15;
    findings.push({
      severity: 'medium',
      category: 'liquidity',
      title: 'Low DEX liquidity',
      evidence: `Total tracked Solana pool liquidity is ${formatUsd(totalLiquidityUsd)}. Large orders will suffer heavy slippage.`,
      sourceUrl: poolSourceUrl,
    });
  } else if (totalLiquidityUsd < 250_000) {
    score -= 5;
    findings.push({
      severity: 'low',
      category: 'liquidity',
      title: 'Moderate DEX liquidity',
      evidence: `Total tracked Solana pool liquidity is ${formatUsd(totalLiquidityUsd)}.`,
      sourceUrl: poolSourceUrl,
    });
  } else {
    findings.push({
      severity: 'info',
      category: 'liquidity',
      title: 'Deep DEX liquidity',
      evidence: `Total tracked Solana pool liquidity is ${formatUsd(totalLiquidityUsd)} across ${sortedPools.length} pool(s).`,
      sourceUrl: poolSourceUrl,
    });
  }

  // 4. FDV / Liquidity Ratio
  if (market?.fdvUsd && totalLiquidityUsd > 0) {
    const fdvLiqRatio = market.fdvUsd / totalLiquidityUsd;
    if (fdvLiqRatio > 150) {
      score -= 15;
      findings.push({
        severity: 'high',
        category: 'market',
        title: 'Extreme FDV-to-Liquidity mismatch',
        evidence: `FDV (${formatUsd(market.fdvUsd)}) is ${fdvLiqRatio.toFixed(0)}x total DEX liquidity (${formatUsd(totalLiquidityUsd)}).`,
        sourceUrl: provenance.coingeckoUrl || poolSourceUrl,
      });
    } else if (fdvLiqRatio > 50) {
      score -= 8;
      findings.push({
        severity: 'medium',
        category: 'market',
        title: 'High FDV-to-Liquidity ratio',
        evidence: `FDV (${formatUsd(market.fdvUsd)}) is ${fdvLiqRatio.toFixed(0)}x total DEX liquidity.`,
        sourceUrl: provenance.coingeckoUrl || poolSourceUrl,
      });
    }
  }

  // 5. Orderflow / Buy-Sell imbalance on top pool
  if (topPool && topPool.txns24hBuys + topPool.txns24hSells > 20) {
    const totalTx = topPool.txns24hBuys + topPool.txns24hSells;
    const sellPct = (topPool.txns24hSells / totalTx) * 100;
    if (sellPct > 72) {
      score -= 8;
      findings.push({
        severity: 'medium',
        category: 'orderflow',
        title: 'Heavy 24h sell-side orderflow',
        evidence: `Top pool (${topPool.name}) recorded ${topPool.txns24hSells} sells vs ${topPool.txns24hBuys} buys (${sellPct.toFixed(1)}% sells).`,
        sourceUrl: provenance.geckoTerminalPoolUrl || undefined,
      });
    }
  }

  const clampedScore = Math.max(0, Math.min(100, Math.round(score)));
  const riskTier = classifyTier(clampedScore);
  const symbol = market?.symbol || (topPool?.baseTokenMint === mint ? topPool.name.split('/')[0]?.trim() : topPool?.quoteTokenSymbol) || mint.slice(0, 6);

  const executiveMemo = [
    `${symbol} (${mint}) scored ${clampedScore}/100 (${riskTier} RISK).`,
    `Price: ${formatUsd(market?.priceUsd ?? topPool?.priceUsd)}, 24h Vol: ${formatUsd(totalVolume24h)}, Tracked Solana Liquidity: ${formatUsd(totalLiquidityUsd)}.`,
    onchain.rpcVerified
      ? `On-chain: MintAuth=${onchain.mintAuthority ? 'ACTIVE' : 'None'}, FreezeAuth=${onchain.freezeAuthority ? 'ACTIVE' : 'None'}, Top10=${onchain.topHolders.length > 0 ? `${onchain.top10HoldersPct}%` : 'N/A'}.`
      : `On-chain RPC check failed: ${onchain.rpcError || 'unavailable'}.`,
  ].join(' ');

  return {
    timestamp: now,
    query,
    mint,
    safetyScore: clampedScore,
    riskTier,
    market,
    onchain,
    topPools: sortedPools.slice(0, 5),
    totalLiquidityUsd: Number(totalLiquidityUsd.toFixed(2)),
    findings,
    provenance,
    executiveMemo,
  };
}

export function buildPriceMoveExplanation(params: {
  mint: string;
  market: TokenMarketData | null;
  pools: DexPoolInfo[];
  candles: OhlcvCandle[];
  network?: string;
}): PriceMoveExplanation {
  const { mint, market, pools, candles, network } = params;
  const sortedPools = [...pools].sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  const topPool = sortedPools[0] || null;
  const totalLiquidityUsd = sortedPools.reduce((s, p) => s + p.liquidityUsd, 0);
  const volume24hUsd = market?.volume24hUsd ?? sortedPools.reduce((s, p) => s + p.volume24hUsd, 0);
  const priceUsd = market?.priceUsd ?? topPool?.priceUsd ?? null;
  const priceChange1hPct = topPool?.priceChange1hPct ?? null;
  const priceChange24hPct = market?.priceChange24hPct ?? topPool?.priceChange24hPct ?? null;

  const totalBuys = sortedPools.reduce((s, p) => s + p.txns24hBuys, 0);
  const totalSells = sortedPools.reduce((s, p) => s + p.txns24hSells, 0);
  const buySellRatio24h = totalSells > 0 ? Number((totalBuys / totalSells).toFixed(2)) : null;

  let volatilityPct24h: number | null = null;
  if (candles.length > 0) {
    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);
    const maxH = Math.max(...highs);
    const minL = Math.min(...lows);
    if (minL > 0) {
      volatilityPct24h = Number((((maxH - minL) / minL) * 100).toFixed(2));
    }
  }

  const drivers: string[] = [];
  if (priceChange24hPct != null) {
    const dir = priceChange24hPct >= 0 ? 'up' : 'down';
    drivers.push(`24h price moved ${dir} ${Math.abs(priceChange24hPct).toFixed(2)}% (${formatUsd(priceUsd)}).`);
  }
  if (totalLiquidityUsd > 0) {
    const poolVolumeUsd = sortedPools.reduce((sum, pool) => sum + pool.volume24hUsd, 0);
    const volToLiq = poolVolumeUsd / totalLiquidityUsd;
    if (volToLiq > 3) {
      drivers.push(
        `High turnover (${volToLiq.toFixed(1)}x Vol/Liquidity): ${formatUsd(poolVolumeUsd)} tracked pool volume against ${formatUsd(totalLiquidityUsd)} liquidity amplifies price swings.`
      );
    } else if (totalLiquidityUsd < 50_000) {
      drivers.push(`Thin liquidity (${formatUsd(totalLiquidityUsd)}) makes price sensitive to modest swaps.`);
    } else {
      drivers.push(`Liquidity depth is ${formatUsd(totalLiquidityUsd)} with ${formatUsd(volume24hUsd)} 24h volume.`);
    }
  }
  if (buySellRatio24h != null) {
    if (buySellRatio24h > 1.25) {
      drivers.push(`More buy transactions (${totalBuys} buys vs ${totalSells} sells, ratio ${buySellRatio24h}x).`);
    } else if (buySellRatio24h < 0.8) {
      drivers.push(`More sell transactions (${totalBuys} buys vs ${totalSells} sells, ratio ${buySellRatio24h}x).`);
    } else {
      drivers.push(`Balanced two-way orderflow (${totalBuys} buys vs ${totalSells} sells).`);
    }
  }
  if (volatilityPct24h != null) {
    drivers.push(`24h intraday high-low range spanned ${volatilityPct24h}%.`);
  }

  const now = new Date().toISOString();
  const symbol = market?.symbol || (topPool?.baseTokenMint === mint ? topPool.name.split('/')[0]?.trim() : topPool?.quoteTokenSymbol) || mint.slice(0, 6);
  const summary = drivers.join(' ');

  return {
    timestamp: now,
    mint,
    symbol,
    priceUsd,
    priceChange1hPct,
    priceChange24hPct,
    volume24hUsd: Number(volume24hUsd.toFixed(2)),
    totalLiquidityUsd: Number(totalLiquidityUsd.toFixed(2)),
    txns24hBuys: totalBuys,
    txns24hSells: totalSells,
    buySellRatio24h,
    volatilityPct24h,
    drivers,
    summary,
    candles,
    provenance: buildProvenance({ mint, network, market, topPool, fetchedAt: now }),
  };
}

export function evaluatePreSwapGuard(
  input: SwapGuardInput,
  outputReport: DueDiligenceReport
): SwapGuardVerdict {
  const maxSlippageBps = input.maxSlippageBps ?? 100; // default 1%
  const bestPool = outputReport.topPools[0] || null;
  const reasons: string[] = [];
  const recommendations: string[] = [];

  let estimatedPriceImpactBps: number | null = null;
  if (bestPool && bestPool.liquidityUsd > 0) {
    const impactRatio = input.amountUsd / bestPool.liquidityUsd;
    estimatedPriceImpactBps = Math.round(impactRatio * 10_000);
  }

  let decision: SwapDecision = 'ALLOW';

  if (outputReport.safetyScore < 35) {
    decision = 'BLOCK';
    reasons.push(`Output token safety score is ${outputReport.safetyScore}/100 (${outputReport.riskTier}).`);
  } else if (outputReport.safetyScore < 65) {
    decision = 'WARN';
    reasons.push(`Output token has moderate/high risk (${outputReport.safetyScore}/100).`);
  }

  if (!outputReport.onchain.rpcVerified) {
    decision = 'BLOCK';
    reasons.push('Mint and freeze authorities could not be verified.');
  }

  if (outputReport.onchain.freezeAuthority) {
    decision = 'BLOCK';
    reasons.push(`Freeze authority (${outputReport.onchain.freezeAuthority}) is active.`);
  }

  if (outputReport.onchain.mintAuthority) {
    if (decision === 'ALLOW') decision = 'WARN';
    reasons.push(`Mint authority (${outputReport.onchain.mintAuthority}) is active.`);
  }

  if (!bestPool || bestPool.liquidityUsd < 5_000) {
    decision = 'BLOCK';
    reasons.push('No Solana DEX pool with >= $5,000 liquidity found.');
  } else if (estimatedPriceImpactBps != null && estimatedPriceImpactBps > maxSlippageBps * 2) {
    decision = 'BLOCK';
    reasons.push(
      `Estimated price impact (${estimatedPriceImpactBps} bps) exceeds 2x max slippage (${maxSlippageBps} bps).`
    );
    const safeChunk = Math.max(10, Math.floor((bestPool.liquidityUsd * maxSlippageBps) / 10_000));
    recommendations.push(`Split trade into chunks <= $${safeChunk} or use TWAP/limit orders.`);
  } else if (estimatedPriceImpactBps != null && estimatedPriceImpactBps > maxSlippageBps) {
    if (decision === 'ALLOW') decision = 'WARN';
    reasons.push(
      `Estimated price impact (${estimatedPriceImpactBps} bps) exceeds max slippage (${maxSlippageBps} bps).`
    );
    recommendations.push('Reduce trade size or route via Jupiter aggregated liquidity.');
  }

  if (decision === 'ALLOW') {
    reasons.push(
      `All checks passed: Safety Score ${outputReport.safetyScore}/100, Pool Liquidity ${formatUsd(bestPool?.liquidityUsd)}, Est. Impact ${estimatedPriceImpactBps ?? 0} bps.`
    );
    recommendations.push('Proceed with standard slippage protection.');
  }

  return {
    timestamp: new Date().toISOString(),
    decision,
    safetyScore: outputReport.safetyScore,
    riskTier: outputReport.riskTier,
    inputMint: input.inputMint,
    outputMint: input.outputMint,
    amountUsd: input.amountUsd,
    maxSlippageBps,
    estimatedPriceImpactBps,
    bestPool,
    reasons,
    recommendations,
    provenance: outputReport.provenance,
  };
}
