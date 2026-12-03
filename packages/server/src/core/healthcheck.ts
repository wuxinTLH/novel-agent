import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { trustedPublicOrigin } from './trusted-origin.js';

export const HEALTHCHECK_TIMEOUT_MS = 3000;
const MAX_RESPONSE_BYTES = 1024;

/** Process/control-plane health, not tenant, provider, TLS proxy or business readiness.
 * Init (including its manual-restart state) is intentionally healthy. Recovery,
 * maintenance, audit failure and rejected requests must remain unhealthy.
 * Never load .env, persisted Init config, credentials or tenant data here.
 */
export async function checkHealth(
  env: { PORT?: string; NOVEL_TRUSTED_PUBLIC_ORIGIN?: string } = process.env,
  timeoutMs = HEALTHCHECK_TIMEOUT_MS,
): Promise<boolean> {
  const port = Number(env.PORT || 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > HEALTHCHECK_TIMEOUT_MS) return false;
  let origin: string | undefined;
  try { origin = trustedPublicOrigin(env.NOVEL_TRUSTED_PUBLIC_ORIGIN); } catch { return false; }
  return new Promise(resolve => {
    let settled = false;
    const finish = (healthy: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      req.destroy();
      resolve(healthy);
    };
    // This is a wall-clock deadline, not a socket-idle timeout: slow trickles
    // cannot keep a probe alive. Docker's 5s timeout remains the outer bound.
    const deadline = setTimeout(() => finish(false), timeoutMs);
    const req = http.get({
      hostname: '127.0.0.1', port, path: '/api/init/status', method: 'GET',
      agent: false, maxHeaderSize: 8192,
      // Trusted origin is only a Host/Origin header, NEVER a connection target.
      // node:http neither follows redirects nor honors HTTP(S)_PROXY.
      headers: { Accept: 'application/json', ...(origin ? { Host: new URL(origin).host, Origin: origin } : {}) },
    }, res => {
      if (res.statusCode !== 200 || !/^application\/json(?:\s*;|$)/i.test(res.headers['content-type'] || '')) {
        res.destroy();
        finish(false);
        return;
      }
      let bytes = 0;
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_RESPONSE_BYTES) { res.destroy(); finish(false); }
        else chunks.push(chunk);
      });
      res.on('end', () => {
        try {
          const status: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!status || typeof status !== 'object' || Array.isArray(status)) return finish(false);
          const value = status as Record<string, unknown>;
          finish(typeof value.required === 'boolean' &&
            Object.keys(value).every(key => key === 'required' || key === 'restartRequired') &&
            (value.restartRequired === undefined || (value.restartRequired === true && value.required === false)));
        } catch { finish(false); }
      });
      res.on('error', () => finish(false));
      res.on('aborted', () => finish(false));
    });
    req.on('error', () => finish(false));
  });
}

// Importable for isolated tests; production runs the compiled module without tsx.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await checkHealth() ? 0 : 1;
}
