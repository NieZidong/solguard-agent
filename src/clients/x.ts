type XPost = { id: string; text: string; created_at: string; author_id: string };
type XUser = { id: string; username: string };
type Discussion = {
  status: 'ok' | 'unavailable' | 'not_configured';
  searchUrl: string;
  fetchedAt?: string;
  posts?: { text: string; url: string; username?: string; createdAt: string }[];
};

const cache = new Map<string, { expiresAt: number; result: Promise<Discussion> }>();
const CACHE_MS = 5 * 60_000;

export function searchRecentPosts(mint: string, ticker: string, bearerToken?: string): Promise<Discussion> {
  const query = ticker ? `("${mint}" OR ($${ticker} Solana))` : `"${mint}"`;
  const searchUrl = 'https://x.com/search?' + new URLSearchParams({ q: query, f: 'live' });
  if (!bearerToken) return Promise.resolve({ status: 'not_configured', searchUrl });

  const now = Date.now();
  const cached = cache.get(query);
  if (cached && cached.expiresAt > now) return cached.result;

  const params = new URLSearchParams({
    query: query + ' -is:retweet',
    max_results: '10',
    sort_order: 'recency',
    'tweet.fields': 'created_at,author_id',
    expansions: 'author_id',
    'user.fields': 'username',
  });
  const result = fetch('https://api.x.com/2/tweets/search/recent?' + params, {
    headers: { Authorization: `Bearer ${bearerToken}` },
    signal: AbortSignal.timeout(8_000),
  }).then(async (response): Promise<Discussion> => {
    if (!response.ok) return { status: 'unavailable', searchUrl };
    const payload = await response.json() as { data?: XPost[]; includes?: { users?: XUser[] }; errors?: unknown[] };
    if (!payload.data && payload.errors?.length) return { status: 'unavailable', searchUrl };
    const usernames = new Map(payload.includes?.users?.map(user => [user.id, user.username]));
    const posts = (payload.data ?? []).filter(post => /^\d+$/.test(post.id)).map(post => ({
      text: post.text,
      url: `https://x.com/i/web/status/${post.id}`,
      username: usernames.get(post.author_id),
      createdAt: post.created_at,
    }));
    return { status: 'ok', searchUrl, fetchedAt: new Date().toISOString(), posts };
  }).catch((): Discussion => ({ status: 'unavailable', searchUrl }));

  if (cache.size >= 100) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(query, { expiresAt: now + CACHE_MS, result });
  return result;
}
