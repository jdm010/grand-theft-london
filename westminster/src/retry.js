// Network helpers that survive flaky connections: retry failed downloads with a short backoff.
// GitHub Pages occasionally answers a file request with a temporary 5xx, which used to leave the loading screen stuck.
const wait = ms => new Promise(r => setTimeout(r, ms));
const DELAYS = [500, 1500, 3500, 6000];

export async function withRetry(task, delays = DELAYS) {
  let lastErr;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try { return await task(attempt); }
    catch (e) { lastErr = e; if (e && e.permanent) break; if (attempt < delays.length) await wait(delays[attempt]); }
  }
  throw lastErr;
}

// Plain <img> downloads (textures, skies, avatars, vehicles): retry on error, adding a query string so a cached failure is not reused.
export function loadImage(src) {
  return withRetry(attempt => new Promise((ok, bad) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => bad(new Error('image ' + src.slice(0, 48)));
    i.src = attempt === 0 || src.startsWith('data:') ? src : src + (src.includes('?') ? '&' : '?') + 'retry=' + attempt;
  }));
}
