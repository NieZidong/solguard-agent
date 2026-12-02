import type { AgentConfig, DexPoolInfo, OhlcvCandle, TokenMarketData } from '../types.js';

const KNOWN_SOLANA_MINTS: Record<string, string> = {
  SOL: 'So11111111111111111111111111111111111111112',
  WSOL: 'So11111111111111111111111111111111111111112',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  WIF: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
  RAY: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
  PYTH: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
  ORCA: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE',
};

export function isLikelySolanaAddress(value: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.trim());
}

export class CoinGeckoClient {
  private readonly cgBaseUrl: string;
  private readonly onchainBaseUrl: string;
  private readonly headers: Record<string, string>;

  constructor(private readonly config: AgentConfig) {
    const isPro = config.coingeckoApiTier === 'pro' && Boolean(config.coingeckoApiKey);
    this.cgBaseUrl = isPro
      ? 'https://pro-api.coingecko.com/api/v3'
      : 'https://api.coingecko.com/api/v3';
    this.onchainBaseUrl = isPro
      ? 'https://pro-api.coingecko.com/api/v3/onchain'
      : 'https://api.geckoterminal.com/api/v2';

    this.headers = { Accept: 'application/json' };
    if (config.coingeckoApiKey) {
      this.headers[isPro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = config.coingeckoApiKey;
    }
  }

  private async fetchJson<T>(url: string): Promise<T> {
    const res = await fetch(url, {
      headers: this.headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`CoinGecko HTTP ${res.status}: ${body.slice(0, 200)}`);
    }
    return (await res.json()) as T;
  }

  async resolveSolanaMint(queryOrMint: string): Promise<string> {
    const trimmed = queryOrMint.trim();
    if (isLikelySolanaAddress(trimmed)) {
      return trimmed;
    }

    const upper = trimmed.toUpperCase();
    if (KNOWN_SOLANA_MINTS[upper]) {
      return KNOWN_SOLANA_MINTS[upper];
    }

    // Try CoinGecko search -> fetch coin detail to get Solana platform contract
    try {
      const searchData = await this.fetchJson<{ coins?: Array<{ id: string; symbol: string }> }>(
        `${this.cgBaseUrl}/search?query=${encodeURIComponent(trimmed)}`
      );
      const candidates = (searchData.coins || []).slice(0, 5);
      for (const c of candidates) {
        const coin = await this.fetchJson<{ platforms?: Record<string, string> }>(
          `${this.cgBaseUrl}/coins/${encodeURIComponent(c.id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`
        );
        const solMint = coin.platforms?.solana;
        if (solMint && isLikelySolanaAddress(solMint)) {
          return solMint;
        }
      }
    } catch {
      // Fallback to GeckoTerminal pool search on Solana
    }

    const gtSearch = await this.fetchJson<{
      data?: Array<{
        relationships?: { base_token?: { data?: { id?: string } } };
      }>;
    }>(`${this.onchainBaseUrl}/search/pools?query=${encodeURIComponent(trimmed)}&network=solana`);

    const firstId = gtSearch.data?.[0]?.relationships?.base_token?.data?.id;
    if (firstId && firstId.startsWith('solana_')) {
      return firstId.replace('solana_', '');
    }

    throw new Error(`Could not resolve "${queryOrMint}" to a Solana token mint address.`);
  }

  async getCoinMarketByMint(mint: string): Promise<TokenMarketData | null> {
    // Special case: Wrapped SOL maps to CoinGecko's "solana" coin
    const url =
      mint === KNOWN_SOLANA_MINTS.SOL
        ? `${this.cgBaseUrl}/coins/solana?localization=false&tickers=false&community_data=false&developer_data=false`
        : `${this.cgBaseUrl}/coins/solana/contract/${encodeURIComponent(mint)}`;

    try {
      const d = await this.fetchJson<any>(url);
      const md = d.market_data || {};
      return {
        id: d.id || mint,
        symbol: (d.symbol || '').toUpperCase(),
        name: d.name || mint,
        mint,
        priceUsd: md.current_price?.usd ?? null,
        marketCapUsd: md.market_cap?.usd ?? null,
        fdvUsd: md.fully_diluted_valuation?.usd ?? null,
        volume24hUsd: md.total_volume?.usd ?? null,
        priceChange24hPct: md.price_change_percentage_24h ?? null,
        priceChange7dPct: md.price_change_percentage_7d ?? null,
        priceChange30dPct: md.price_change_percentage_30d ?? null,
        athUsd: md.ath?.usd ?? null,
        athChangePct: md.ath_change_percentage?.usd ?? null,
        categories: Array.isArray(d.categories) ? d.categories.filter(Boolean) : [],
        homepage: d.links?.homepage?.[0] || null,
        imageUrl: d.image?.small || null,
        source: 'coingecko',
      };
    } catch {
      // Fallback to GeckoTerminal token endpoint for long-tail / new pump.fun / DEX tokens
      try {
        const gt = await this.fetchJson<any>(
          `${this.onchainBaseUrl}/networks/solana/tokens/${encodeURIComponent(mint)}`
        );
        const attr = gt.data?.attributes || {};
        return {
          id: mint,
          symbol: (attr.symbol || 'UNKNOWN').toUpperCase(),
          name: attr.name || mint,
          mint,
          priceUsd: attr.price_usd ? Number(attr.price_usd) : null,
          marketCapUsd: attr.market_cap_usd ? Number(attr.market_cap_usd) : null,
          fdvUsd: attr.fdv_usd ? Number(attr.fdv_usd) : null,
          volume24hUsd: attr.volume_usd?.h24 ? Number(attr.volume_usd.h24) : null,
          priceChange24hPct: null,
          priceChange7dPct: null,
          priceChange30dPct: null,
          athUsd: null,
          athChangePct: null,
          categories: ['Solana Onchain'],
          homepage: null,
          imageUrl: attr.image_url || null,
          source: 'geckoterminal_fallback',
        };
      } catch {
        return null;
      }
    }
  }

  async getSolanaPools(mint: string): Promise<DexPoolInfo[]> {
    const res = await this.fetchJson<any>(
      `${this.onchainBaseUrl}/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=1`
    );
    if (!Array.isArray(res.data)) throw new Error('Pool data unavailable.');
    const items = res.data;
    return items.slice(0, 10).map((item: any) => {
      const a = item.attributes || {};
      const rel = item.relationships || {};
      const dexId = rel.dex?.data?.id || 'unknown';
      const baseId = rel.base_token?.data?.id?.replace('solana_', '');
      const isBase = baseId === mint;
      if (!isBase && rel.quote_token?.data?.id !== 'solana_' + mint) throw new Error('Pool token mismatch.');
      if (a.reserve_in_usd == null || !Number.isFinite(Number(a.reserve_in_usd))) throw new Error('Pool liquidity unavailable.');
      const price = isBase ? a.base_token_price_usd : a.quote_token_price_usd;
      const quoteName = (a.name || '').split('/')[1]?.trim() || 'SOL/USDC';
      const h24Tx = a.transactions?.h24 || {};

      return {
        poolAddress: a.address || item.id?.replace('solana_', '') || '',
        name: a.name || 'Solana Pool',
        dex: dexId,
        baseTokenMint: baseId,
        quoteTokenSymbol: quoteName,
        priceUsd: price != null ? Number(price) : null,
        liquidityUsd: a.reserve_in_usd ? Number(a.reserve_in_usd) : 0,
        volume24hUsd: a.volume_usd?.h24 ? Number(a.volume_usd.h24) : 0,
        priceChange5mPct: isBase && a.price_change_percentage?.m5 != null ? Number(a.price_change_percentage.m5) : null,
        priceChange1hPct: isBase && a.price_change_percentage?.h1 != null ? Number(a.price_change_percentage.h1) : null,
        priceChange6hPct: isBase && a.price_change_percentage?.h6 != null ? Number(a.price_change_percentage.h6) : null,
        priceChange24hPct: isBase && a.price_change_percentage?.h24 != null ? Number(a.price_change_percentage.h24) : null,
        txns24hBuys: Number((isBase ? h24Tx.buys : h24Tx.sells) || 0),
        txns24hSells: Number((isBase ? h24Tx.sells : h24Tx.buys) || 0),
        poolCreatedAt: a.pool_created_at || null,
      };
    });
  }

  async getPoolOhlcv(poolAddress: string, timeframe: 'minute' | 'hour' | 'day' = 'hour', limit = 24, side: 'base' | 'quote' = 'base'): Promise<OhlcvCandle[]> {
    if (!poolAddress) return [];
    const res = await this.fetchJson<any>(
      `${this.onchainBaseUrl}/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/${timeframe}?aggregate=1&token=${side}&limit=${limit}`
    );
    const list = res.data?.attributes?.ohlcv_list || [];
    return list.map((row: number[]) => ({
      timestamp: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volumeUsd: Number(row[5]),
    }));
  }

  async getTrendingSolanaPools(): Promise<DexPoolInfo[]> {
    const res = await this.fetchJson<any>(`${this.onchainBaseUrl}/networks/solana/trending_pools?page=1`);
    if (!Array.isArray(res.data)) throw new Error('Pool data unavailable.');
    const items = res.data;
    return items.slice(0, 10).map((item: any) => {
      const a = item.attributes || {};
      const rel = item.relationships || {};
      const h24Tx = a.transactions?.h24 || {};
      return {
        poolAddress: a.address || '',
        name: a.name || 'Solana Pool',
        dex: rel.dex?.data?.id || 'unknown',
        baseTokenMint: rel.base_token?.data?.id?.replace('solana_', '') || '',
        quoteTokenSymbol: (a.name || '').split('/')[1]?.trim() || '',
        priceUsd: a.base_token_price_usd ? Number(a.base_token_price_usd) : null,
        liquidityUsd: a.reserve_in_usd ? Number(a.reserve_in_usd) : 0,
        volume24hUsd: a.volume_usd?.h24 ? Number(a.volume_usd.h24) : 0,
        priceChange5mPct: a.price_change_percentage?.m5 != null ? Number(a.price_change_percentage.m5) : null,
        priceChange1hPct: a.price_change_percentage?.h1 != null ? Number(a.price_change_percentage.h1) : null,
        priceChange6hPct: a.price_change_percentage?.h6 != null ? Number(a.price_change_percentage.h6) : null,
        priceChange24hPct: a.price_change_percentage?.h24 != null ? Number(a.price_change_percentage.h24) : null,
        txns24hBuys: Number(h24Tx.buys || 0),
        txns24hSells: Number(h24Tx.sells || 0),
        poolCreatedAt: a.pool_created_at || null,
      };
    });
  }
}
