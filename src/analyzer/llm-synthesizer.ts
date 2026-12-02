import type { AgentConfig, DueDiligenceReport } from '../types.js';

export async function synthesizeReportMemo(
  report: DueDiligenceReport,
  config: AgentConfig
): Promise<string | undefined> {
  if (config.llmProvider === 'none') return undefined;
  if (config.llmProvider !== 'ollama' && !config.llmApiKey) return undefined;

  const prompt = [
    'You are SolGuard, a concise Solana token due-diligence analyst.',
    'Summarize the following VERIFIED JSON telemetry in 3-4 bullet points.',
    'STRICT RULE: Cite ONLY numbers and facts present in the JSON. Do not invent any data.',
    JSON.stringify({
      mint: report.mint,
      safetyScore: report.safetyScore,
      riskTier: report.riskTier,
      market: report.market,
      onchain: {
        mintAuthority: report.onchain.mintAuthority,
        freezeAuthority: report.onchain.freezeAuthority,
        top10HoldersPct: report.onchain.top10HoldersPct,
        tokenProgram: report.onchain.tokenProgram,
      },
      totalLiquidityUsd: report.totalLiquidityUsd,
      findings: report.findings,
    }),
  ].join('\n\n');

  try {
    if (config.llmProvider === 'openai') {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.llmApiKey}`,
        },
        body: JSON.stringify({
          model: config.llmModel || 'gpt-4o-mini',
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.1,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const json = (await res.json()) as any;
      return json.choices?.[0]?.message?.content?.trim();
    }

    if (config.llmProvider === 'gemini') {
      const model = config.llmModel || 'gemini-2.5-flash';
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.llmApiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
          }),
          signal: AbortSignal.timeout(15000),
        }
      );
      const json = (await res.json()) as any;
      return json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    }

    if (config.llmProvider === 'ollama') {
      const res = await fetch(`${config.ollamaBaseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: config.llmModel || 'llama3.2',
          prompt,
          stream: false,
        }),
        signal: AbortSignal.timeout(20000),
      });
      const json = (await res.json()) as any;
      return json.response?.trim();
    }
  } catch {
    return undefined;
  }
  return undefined;
}
