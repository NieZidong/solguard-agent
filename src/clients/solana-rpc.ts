import type { AgentConfig, HolderAccount, OnchainTokenSecurity } from '../types.js';

const SPL_TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export class SolanaRpcClient {
  constructor(private readonly config: AgentConfig) {}

  private async rpcCall<T>(method: string, params: unknown[]): Promise<T> {
    const res = await fetch(this.config.solanaRpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw new Error(`Solana RPC HTTP ${res.status}`);
    }
    const json = (await res.json()) as { result?: T; error?: { message?: string } };
    if (json.error) {
      throw new Error(`Solana RPC error: ${json.error.message || JSON.stringify(json.error)}`);
    }
    return json.result as T;
  }

  async getTokenSecurity(mint: string): Promise<OnchainTokenSecurity> {
    try {
      const accountInfo = await this.rpcCall<{
        value: {
          owner: string;
          data?: {
            program?: string;
            parsed?: {
              type?: string;
              info?: {
                decimals?: number;
                supply?: string;
                mintAuthority?: string | null;
                freezeAuthority?: string | null;
                extensions?: Array<{ extension?: string }>;
              };
            };
          };
        } | null;
      }>('getAccountInfo', [mint, { encoding: 'jsonParsed' }]);

      const val = accountInfo?.value;
      if (!val || val.data?.parsed?.type !== 'mint' || !val.data.parsed.info || !Number.isInteger(val.data.parsed.info.decimals) || ![SPL_TOKEN_PROGRAM, TOKEN_2022_PROGRAM].includes(val.owner)) {
        return {
          mint,
          network: this.config.solanaNetwork,
          tokenProgram: 'unknown',
          decimals: 0,
          supplyUi: 0,
          mintAuthority: null,
          freezeAuthority: null,
          isToken2022: false,
          extensions: [],
          topHolders: [],
          top1HolderPct: 0,
          top5HoldersPct: 0,
          top10HoldersPct: 0,
          recentTxCount: 0,
          rpcVerified: false,
          rpcError: 'Mint account not found or not a parsed SPL token mint on this network.',
        };
      }

      const info = val.data.parsed.info;
      const decimals = Number(info.decimals ?? 0);
      const rawSupply = Number(info.supply ?? 0);
      const supplyUi = decimals > 0 ? rawSupply / 10 ** decimals : rawSupply;
      const isToken2022 = val.owner === TOKEN_2022_PROGRAM;
      const tokenProgram =
        val.owner === SPL_TOKEN_PROGRAM
          ? 'spl-token'
          : isToken2022
            ? 'token-2022'
            : 'unknown';
      const extensions = Array.isArray(info.extensions)
        ? info.extensions.map((e) => e.extension || '').filter(Boolean)
        : [];

      const [largestRes, sigsRes] = await Promise.all([
        this.rpcCall<{
          value: Array<{ address: string; uiAmount: number | null; uiAmountString?: string }>;
        }>('getTokenLargestAccounts', [mint]).catch(() => ({ value: [] })),
        this.rpcCall<Array<{ signature: string }>>('getSignaturesForAddress', [mint, { limit: 20 }]).catch(
          () => []
        ),
      ]);

      const topHolders: HolderAccount[] = (largestRes.value || []).slice(0, 10).map((acc) => {
        const uiAmount = Number(acc.uiAmount ?? acc.uiAmountString ?? 0);
        const pctOfSupply = supplyUi > 0 ? (uiAmount / supplyUi) * 100 : 0;
        return {
          address: acc.address,
          uiAmount,
          pctOfSupply: Number(pctOfSupply.toFixed(2)),
        };
      });

      const sumPct = (n: number) =>
        Number(
          topHolders
            .slice(0, n)
            .reduce((acc, h) => acc + h.pctOfSupply, 0)
            .toFixed(2)
        );

      return {
        mint,
        network: this.config.solanaNetwork,
        tokenProgram,
        decimals,
        supplyUi,
        mintAuthority: info.mintAuthority ?? null,
        freezeAuthority: info.freezeAuthority ?? null,
        isToken2022,
        extensions,
        topHolders,
        top1HolderPct: sumPct(1),
        top5HoldersPct: sumPct(5),
        top10HoldersPct: sumPct(10),
        recentTxCount: Array.isArray(sigsRes) ? sigsRes.length : 0,
        rpcVerified: true,
      };
    } catch (err) {
      return {
        mint,
        network: this.config.solanaNetwork,
        tokenProgram: 'unknown',
        decimals: 0,
        supplyUi: 0,
        mintAuthority: null,
        freezeAuthority: null,
        isToken2022: false,
        extensions: [],
        topHolders: [],
        top1HolderPct: 0,
        top5HoldersPct: 0,
        top10HoldersPct: 0,
        recentTxCount: 0,
        rpcVerified: false,
        rpcError: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async getWalletOverview(address: string): Promise<{
    address: string;
    solBalance: number;
    tokenCount: number;
    tokens: Array<{ mint: string; uiAmount: number; decimals: number }>;
  }> {
    const [balRes, tokRes] = await Promise.all([
      this.rpcCall<{ value: number }>('getBalance', [address]),
      this.rpcCall<{
        value: Array<{
          account: {
            data: {
              parsed?: {
                info?: {
                  mint?: string;
                  tokenAmount?: { uiAmount?: number; decimals?: number };
                };
              };
            };
          };
        }>;
      }>('getTokenAccountsByOwner', [
        address,
        { programId: SPL_TOKEN_PROGRAM },
        { encoding: 'jsonParsed' },
      ]),
    ]);

    const tokens = (tokRes.value || [])
      .map((item) => {
        const info = item.account?.data?.parsed?.info;
        return {
          mint: info?.mint || '',
          uiAmount: Number(info?.tokenAmount?.uiAmount ?? 0),
          decimals: Number(info?.tokenAmount?.decimals ?? 0),
        };
      })
      .filter((t) => t.mint && t.uiAmount > 0);

    return {
      address,
      solBalance: Number(((balRes.value || 0) / 1e9).toFixed(6)),
      tokenCount: tokens.length,
      tokens: tokens.slice(0, 25),
    };
  }
}
