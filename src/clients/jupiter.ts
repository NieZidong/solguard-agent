export interface JupiterQuoteSummary {
  source: 'jupiter_api' | 'pool_estimate';
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  priceImpactPct: number;
  slippageBps: number;
  routeLabels: string[];
  jupiterSwapUrl: string;
}

export async function fetchJupiterQuote(params: {
  inputMint: string;
  outputMint: string;
  amountLamportsOrBase: number;
  slippageBps: number;
  fallbackOutAmount?: string;
  fallbackImpactPct?: number;
  fallbackDex?: string;
}): Promise<JupiterQuoteSummary> {
  const { inputMint, outputMint, amountLamportsOrBase, slippageBps } = params;
  const jupiterSwapUrl = `https://jup.ag/swap/${inputMint}-${outputMint}`;

  try {
    const url =
      `https://api.jup.ag/swap/v1/quote` +
      `?inputMint=${encodeURIComponent(inputMint)}` +
      `&outputMint=${encodeURIComponent(outputMint)}` +
      `&amount=${Math.max(1, Math.floor(amountLamportsOrBase))}` +
      `&slippageBps=${slippageBps}`;

    const res = await fetch(url, {
      headers: { Accept: 'application/json', ...(process.env.JUPITER_API_KEY ? { 'x-api-key': process.env.JUPITER_API_KEY } : {}) },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`Jupiter HTTP ${res.status}`);
    const q = (await res.json()) as any;
    if (q.inputMint !== inputMint || q.outputMint !== outputMint || String(q.inAmount) !== String(amountLamportsOrBase) ||
        !/^\d+$/.test(q.outAmount) || BigInt(q.outAmount) <= 0n) throw new Error('Invalid Jupiter quote.');
    const routeLabels = Array.isArray(q.routePlan)
      ? q.routePlan.map((r: any) => r.swapInfo?.label).filter(Boolean)
      : [];

    return {
      source: 'jupiter_api',
      inputMint,
      outputMint,
      inAmount: String(q.inAmount ?? amountLamportsOrBase),
      outAmount: String(q.outAmount ?? '0'),
      priceImpactPct: Number(q.priceImpactPct ?? 0) * 100,
      slippageBps,
      routeLabels: routeLabels.length > 0 ? routeLabels : ['Jupiter Aggregator'],
      jupiterSwapUrl,
    };
  } catch {
    return {
      source: 'pool_estimate',
      inputMint,
      outputMint,
      inAmount: String(Math.floor(amountLamportsOrBase)),
      outAmount: params.fallbackOutAmount || 'estimated',
      priceImpactPct: params.fallbackImpactPct ?? 0,
      slippageBps,
      routeLabels: [params.fallbackDex || 'Solana DEX Pool'],
      jupiterSwapUrl,
    };
  }
}
