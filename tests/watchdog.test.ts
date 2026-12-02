import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { detectSnapshotAnomalies } from '../src/watchdog/monitor.js';
import type { WatchdogSnapshot } from '../src/types.js';

const baseSnap: WatchdogSnapshot = {
  token: 'JUP',
  mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  symbol: 'JUP',
  timestamp: '2026-12-02T09:00:00Z',
  priceUsd: 0.25,
  totalLiquidityUsd: 2_000_000,
  safetyScore: 85,
  riskTier: 'LOW',
  mintAuthority: null,
  freezeAuthority: null,
};

describe('Autonomous Watchdog Anomaly Detection', () => {
  it('flags liquidity drops >= 15%, score drops, and authority activation', () => {
    const degraded: WatchdogSnapshot = {
      ...baseSnap,
      timestamp: '2026-12-02T09:05:00Z',
      priceUsd: 0.19,
      totalLiquidityUsd: 1_100_000,
      safetyScore: 50,
      riskTier: 'HIGH',
      freezeAuthority: 'AttackerAuth111',
    };

    const alerts = detectSnapshotAnomalies(
      baseSnap,
      degraded,
      'https://solscan.io/token/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
    );

    assert.ok(alerts.some((a) => a.title.includes('liquidity dropped')));
    assert.ok(alerts.some((a) => a.title.includes('Safety score dropped')));
    assert.ok(alerts.some((a) => a.title.includes('Freeze Authority')));
    assert.ok(alerts.some((a) => a.title.includes('Sharp price move')));
  });

  it('produces zero alerts when telemetry is stable', () => {
    const stable: WatchdogSnapshot = {
      ...baseSnap,
      timestamp: '2026-12-02T09:05:00Z',
      priceUsd: 0.252,
      totalLiquidityUsd: 1_980_000,
    };
    const alerts = detectSnapshotAnomalies(baseSnap, stable, 'https://solscan.io');
    assert.equal(alerts.length, 0);
  });
});
