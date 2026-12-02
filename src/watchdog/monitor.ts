import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DueDiligenceReport, WatchdogAlert, WatchdogSnapshot } from '../types.js';

export type AnalyzeFn = (token: string) => Promise<DueDiligenceReport>;

export function detectSnapshotAnomalies(
  prev: WatchdogSnapshot | undefined,
  curr: WatchdogSnapshot,
  sourceUrl: string
): WatchdogAlert[] {
  const alerts: WatchdogAlert[] = [];
  const makeId = (suffix: string) => `${curr.mint.slice(0, 6)}-${Date.now()}-${suffix}`;

  if (!prev) {
    if (curr.riskTier === 'HIGH' || curr.riskTier === 'CRITICAL') {
      alerts.push({
        id: makeId('init-risk'),
        timestamp: curr.timestamp,
        severity: curr.riskTier === 'CRITICAL' ? 'critical' : 'warning',
        token: curr.symbol,
        mint: curr.mint,
        title: `Initial scan flagged ${curr.riskTier} risk (${curr.safetyScore}/100)`,
        detail: `Liquidity: $${curr.totalLiquidityUsd.toLocaleString()}, MintAuth: ${curr.mintAuthority ? 'ACTIVE' : 'None'}, FreezeAuth: ${curr.freezeAuthority ? 'ACTIVE' : 'None'}.`,
        sourceUrl,
      });
    }
    return alerts;
  }

  // 1. Liquidity drop >= 15%
  if (prev.totalLiquidityUsd > 0 && curr.totalLiquidityUsd <= prev.totalLiquidityUsd * 0.85) {
    const dropPct = (((prev.totalLiquidityUsd - curr.totalLiquidityUsd) / prev.totalLiquidityUsd) * 100).toFixed(1);
    alerts.push({
      id: makeId('liq-drop'),
      timestamp: curr.timestamp,
      severity: Number(dropPct) >= 35 ? 'critical' : 'warning',
      token: curr.symbol,
      mint: curr.mint,
      title: `DEX liquidity dropped ${dropPct}%`,
      detail: `Liquidity fell from $${prev.totalLiquidityUsd.toLocaleString()} to $${curr.totalLiquidityUsd.toLocaleString()}.`,
      sourceUrl,
    });
  }

  // 2. Safety score drop >= 10 points
  if (curr.safetyScore <= prev.safetyScore - 10) {
    alerts.push({
      id: makeId('score-drop'),
      timestamp: curr.timestamp,
      severity: curr.safetyScore < 40 ? 'critical' : 'warning',
      token: curr.symbol,
      mint: curr.mint,
      title: `Safety score dropped ${prev.safetyScore} -> ${curr.safetyScore}`,
      detail: `Risk tier is now ${curr.riskTier}.`,
      sourceUrl,
    });
  }

  // 3. Authority state change
  if (prev.mintAuthority !== curr.mintAuthority && curr.mintAuthority) {
    alerts.push({
      id: makeId('mint-auth'),
      timestamp: curr.timestamp,
      severity: 'critical',
      token: curr.symbol,
      mint: curr.mint,
      title: 'Mint Authority activated / changed',
      detail: `New mintAuthority: ${curr.mintAuthority}`,
      sourceUrl,
    });
  }
  if (prev.freezeAuthority !== curr.freezeAuthority && curr.freezeAuthority) {
    alerts.push({
      id: makeId('freeze-auth'),
      timestamp: curr.timestamp,
      severity: 'critical',
      token: curr.symbol,
      mint: curr.mint,
      title: 'Freeze Authority activated / changed',
      detail: `New freezeAuthority: ${curr.freezeAuthority}`,
      sourceUrl,
    });
  }

  // 4. Price swing >= 8%
  if (prev.priceUsd && curr.priceUsd && prev.priceUsd > 0) {
    const movePct = ((curr.priceUsd - prev.priceUsd) / prev.priceUsd) * 100;
    if (Math.abs(movePct) >= 8) {
      alerts.push({
        id: makeId('price-swing'),
        timestamp: curr.timestamp,
        severity: Math.abs(movePct) >= 20 ? 'critical' : 'warning',
        token: curr.symbol,
        mint: curr.mint,
        title: `Sharp price move (${movePct > 0 ? '+' : ''}${movePct.toFixed(2)}%)`,
        detail: `Price moved from $${prev.priceUsd} to $${curr.priceUsd}.`,
        sourceUrl,
      });
    }
  }

  return alerts;
}

export class AutonomousWatchdog {
  private readonly watchlist = new Set<string>(['JUP', 'BONK']);
  private readonly snapshots = new Map<string, WatchdogSnapshot>();
  private readonly alerts: WatchdogAlert[] = [];
  private timer: NodeJS.Timeout | null = null;
  private scanning = false;
  private lastScanAt: string | null = null;
  private intervalMs = 120_000;

  private readonly previous = new Map<string, WatchdogSnapshot>();

  constructor(private readonly analyzeToken: AnalyzeFn, private readonly statePath?: string) {
    if (!statePath || !existsSync(statePath)) return;
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as ReturnType<AutonomousWatchdog['getStatus']>;
    this.watchlist.clear();
    for (const token of state.watchlist) this.watchlist.add(token);
    for (const snap of state.snapshots) this.snapshots.set(snap.mint, snap);
    for (const snap of state.previousSnapshots) this.previous.set(snap.mint, snap);
    this.alerts.push(...state.alerts);
    this.lastScanAt = state.lastScanAt;
  }

  private save(): void {
    if (!this.statePath) return;
    mkdirSync(dirname(this.statePath), { recursive: true });
    writeFileSync(this.statePath + '.tmp', JSON.stringify(this.getStatus()));
    renameSync(this.statePath + '.tmp', this.statePath);
  }

  addToken(token: string): string[] {
    const clean = token.trim();
    if (clean) this.watchlist.add(clean);
    this.save();
    return Array.from(this.watchlist);
  }

  removeToken(token: string): string[] {
    this.watchlist.delete(token.trim());
    this.save();
    return Array.from(this.watchlist);
  }

  start(intervalMs = 120_000): void {
    this.intervalMs = Math.max(15_000, intervalMs);
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      void this.runScanOnce();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runScanOnce(): Promise<{
    scannedAt: string;
    snapshots: WatchdogSnapshot[];
    newAlerts: WatchdogAlert[];
  }> {
    if (this.scanning) {
      return {
        scannedAt: this.lastScanAt || new Date().toISOString(),
        snapshots: Array.from(this.snapshots.values()),
        newAlerts: [],
      };
    }

    this.scanning = true;
    const newAlerts: WatchdogAlert[] = [];
    const scannedAt = new Date().toISOString();

    try {
      for (const token of this.watchlist) {
        try {
          const report = await this.analyzeToken(token);
          if (!report.onchain.rpcVerified) throw new Error('RPC unavailable. Previous snapshot retained.');
          const snap: WatchdogSnapshot = {
            token,
            mint: report.mint,
            symbol: report.market?.symbol || token.toUpperCase(),
            timestamp: scannedAt,
            priceUsd: report.market?.priceUsd ?? report.topPools[0]?.priceUsd ?? null,
            totalLiquidityUsd: report.totalLiquidityUsd,
            safetyScore: report.safetyScore,
            riskTier: report.riskTier,
            mintAuthority: report.onchain.mintAuthority,
            freezeAuthority: report.onchain.freezeAuthority,
          };

          const prev = this.snapshots.get(report.mint);
          const sourceUrl = report.provenance.geckoTerminalPoolUrl || report.provenance.solscanMintUrl;
          const detected = detectSnapshotAnomalies(prev, snap, sourceUrl);
          if (detected.length > 0) {
            newAlerts.push(...detected);
            this.alerts.unshift(...detected);
            if (this.alerts.length > 100) this.alerts.length = 100;
          }
          if (prev) this.previous.set(report.mint, prev);
          this.snapshots.set(report.mint, snap);
        } catch (err) {
          if (this.alerts.length >= 100) this.alerts.pop();
          this.alerts.unshift({
            id: `err-${Date.now()}`,
            timestamp: scannedAt,
            severity: 'info',
            token,
            mint: token,
            title: `Scan skipped for ${token}`,
            detail: err instanceof Error ? err.message : String(err),
            sourceUrl: 'https://solscan.io',
          });
        }
      }
      this.lastScanAt = scannedAt;
      this.save();
    } finally {
      this.scanning = false;
    }

    return {
      scannedAt,
      snapshots: Array.from(this.snapshots.values()),
      newAlerts,
    };
  }

  getStatus() {
    return {
      previousSnapshots: Array.from(this.previous.values()),
      running: Boolean(this.timer),
      scanning: this.scanning,
      intervalMs: this.intervalMs,
      lastScanAt: this.lastScanAt,
      watchlist: Array.from(this.watchlist),
      snapshots: Array.from(this.snapshots.values()),
      alerts: this.alerts.slice(0, 30),
    };
  }
}
