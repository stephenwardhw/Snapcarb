import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { systemSettings } from '../db/schema.ts';
import { logPm2, recordAuditEvent } from './logger.ts';

export interface NetworkPolicy {
  mode: 'off' | 'admin_only' | 'all_routes';
  allowedCidrs: string[];
}

export const DEFAULT_LOCAL_VPN_CIDRS = [
  '127.0.0.1/32',
  '::1/128',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '100.64.0.0/10',
];

export function parseTrustProxySetting(
  raw: string | undefined
): boolean | number | string {
  const value = (raw ?? '').trim();
  if (!value) return 1; // Default: trust 1 reverse-proxy hop (e.g. Apache in front of PM2)
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

function normalizeIp(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

/**
 * Resolves the real client IP using Express's `trust proxy` evaluation (`req.ip`),
 * which walks `X-Forwarded-For` from right to left and stops at the trusted hop count.
 * This prevents clients from spoofing LAN/VPN IPs via a forged leftmost header.
 */
export function extractClientIp(req: Request): string {
  const raw = req.ip || req.socket?.remoteAddress || '127.0.0.1';
  return normalizeIp(raw);
}

export function getProxyDebugMeta(req: Request): Record<string, string> {
  const xffRaw = req.headers['x-forwarded-for'];
  const xff = Array.isArray(xffRaw)
    ? xffRaw.join(', ')
    : typeof xffRaw === 'string'
      ? xffRaw
      : '';
  const protoRaw = req.headers['x-forwarded-proto'];
  const proto = (Array.isArray(protoRaw) ? protoRaw[0] : protoRaw || req.protocol || 'http')
    .split(',')[0]
    .trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers['host'] || '')
    .split(',')[0]
    .trim();
  const socketIp = normalizeIp(req.socket?.remoteAddress || '');

  const meta: Record<string, string> = {};
  if (xff) meta.xff = xff.slice(0, 160);
  if (socketIp) meta.socketIp = socketIp.slice(0, 64);
  if (proto) meta.proto = proto.slice(0, 16);
  if (host) meta.host = host.slice(0, 120);
  return meta;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    result = (result << 8) | num;
  }
  return result >>> 0;
}

export function isValidCidrOrIp(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;
  if (trimmed === '::1' || trimmed === '::1/128') return true;
  const [ip, prefixStr] = trimmed.split('/');
  const ipInt = ipv4ToInt(ip);
  if (ipInt === null) return false;
  if (prefixStr === undefined) return true;
  if (!/^\d+$/.test(prefixStr)) return false;
  const prefix = Number(prefixStr);
  return prefix >= 0 && prefix <= 32;
}

export function ipMatchesCidr(ip: string, cidr: string): boolean {
  const normalizedIp = ip.startsWith('::ffff:') ? ip.slice(7) : ip.trim();
  const normalizedCidr = cidr.trim();

  if (normalizedCidr === '::1' || normalizedCidr === '::1/128') {
    return normalizedIp === '::1' || normalizedIp === '127.0.0.1';
  }
  if (normalizedIp === '::1' && (normalizedCidr === '127.0.0.1' || normalizedCidr === '127.0.0.1/32' || normalizedCidr === '127.0.0.0/8')) {
    return true;
  }

  const [networkStr, prefixStr] = normalizedCidr.split('/');
  const ipInt = ipv4ToInt(normalizedIp);
  const netInt = ipv4ToInt(networkStr);
  if (ipInt === null || netInt === null) return false;

  const prefix = prefixStr === undefined ? 32 : Number(prefixStr);
  if (Number.isNaN(prefix) || prefix < 0 || prefix > 32) return false;

  if (prefix === 0) return true;
  const mask = (~((1 << (32 - prefix)) - 1)) >>> 0;
  return (ipInt & mask) === (netInt & mask);
}

export function isIpAllowed(ip: string, allowedCidrs: string[]): boolean {
  if (!allowedCidrs || allowedCidrs.length === 0) return false;
  return allowedCidrs.some((cidr) => ipMatchesCidr(ip, cidr));
}

export function isAdminPath(rawPath: string): boolean {
  let decoded = rawPath || '/';
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw path if malformed encoding
  }
  const normalized = decoded.replace(/\/+/g, '/').toLowerCase();
  return (
    normalized === '/admin' ||
    normalized.startsWith('/admin/') ||
    normalized === '/api/admin' ||
    normalized.startsWith('/api/admin/')
  );
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderAdminBlockedHtml(clientIp: string): string {
  const safeIp = escapeHtml(clientIp || 'unknown');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>SnapCarb Admin — VPN Required</title>
    <style>
      body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #F6FAF7; color: #132A20; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 1rem; }
      .card { max-width: 440px; width: 100%; background: #fff; border: 1px solid #E2EBE4; border-radius: 24px; padding: 2rem; text-align: center; box-shadow: 0 8px 24px rgba(19,42,32,0.05); }
      .icon { width: 52px; height: 52px; border-radius: 16px; background: #FFF7ED; color: #EA580C; display: inline-flex; align-items: center; justify-content: center; font-size: 24px; margin-bottom: 1rem; }
      h1 { margin: 0 0 0.5rem; font-size: 1.4rem; }
      p { margin: 0 0 1rem; color: #476355; font-size: 0.92rem; line-height: 1.5; }
      .ip { display: inline-block; font-family: ui-monospace, monospace; font-size: 0.85rem; background: #F6FAF7; border: 1px solid #D4E2D7; border-radius: 10px; padding: 0.35rem 0.7rem; margin-bottom: 1.25rem; color: #132A20; }
      a { display: inline-block; background: #132A20; color: #fff; text-decoration: none; font-weight: 600; font-size: 0.88rem; padding: 0.7rem 1.25rem; border-radius: 12px; }
      a:hover { background: #15803D; }
    </style>
  </head>
  <body>
    <main class="card">
      <div class="icon" aria-hidden="true">&#128274;</div>
      <h1>VPN or Local Network Required</h1>
      <p>The SnapCarb Administration Console (<code>/admin</code>) is restricted to authorized local network and VPN IP ranges. The rest of SnapCarb remains available to all users.</p>
      <div class="ip">Detected IP: ${safeIp}</div>
      <div><a href="/">Return to SnapCarb</a></div>
    </main>
  </body>
</html>`;
}

export async function getEffectiveNetworkPolicy(): Promise<NetworkPolicy> {
  const envRestrict = process.env['RESTRICT_TO_LOCAL_NETWORK'];
  const envCidrsRaw = process.env['ALLOWED_CIDRS'];
  const envCidrs = envCidrsRaw
    ? envCidrsRaw
        .split(',')
        .map((c) => c.trim())
        .filter((c) => isValidCidrOrIp(c))
    : [];

  let dbPolicy: NetworkPolicy = {
    mode: 'admin_only',
    allowedCidrs: envCidrs.length > 0 ? envCidrs : [...DEFAULT_LOCAL_VPN_CIDRS],
  };
  let hasUserSavedDbPolicy = false;

  try {
    const rows = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, 'network_policy'))
      .limit(1);
    if (rows.length > 0) {
      hasUserSavedDbPolicy = Boolean(rows[0].updatedBy && rows[0].updatedBy !== 'system');
      const parsed = JSON.parse(rows[0].valueJson) as Partial<NetworkPolicy>;
      if (parsed.mode === 'off' || parsed.mode === 'admin_only' || parsed.mode === 'all_routes') {
        dbPolicy.mode = parsed.mode;
      }
      if (Array.isArray(parsed.allowedCidrs) && parsed.allowedCidrs.length > 0) {
        if (hasUserSavedDbPolicy || envCidrs.length === 0) {
          dbPolicy.allowedCidrs = parsed.allowedCidrs;
        }
      }
    }
  } catch (err) {
    logPm2('WARN', 'NETWORK', 'Could not read network_policy from DB; using env/defaults', {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  if (envRestrict === 'true') {
    dbPolicy.mode = 'all_routes';
  }

  return dbPolicy;
}

export const networkRestrictionMiddleware = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  // Always allow health checks so container liveness probes succeed
  if (req.path === '/api/health') {
    next();
    return;
  }

  const isApiPath = req.path.startsWith('/api/');
  const isAdminRoute = isAdminPath(req.path);

  // Check API routes and /admin page routes; leave all other app routes open to all users
  if (!isApiPath && !isAdminRoute) {
    next();
    return;
  }

  try {
    const policy = await getEffectiveNetworkPolicy();
    if (policy.mode === 'off') {
      next();
      return;
    }

    if (policy.mode === 'admin_only' && !isAdminRoute) {
      next();
      return;
    }

    // Allow authenticated check of network status on /api/me so users know why admin is locked
    if (policy.mode === 'admin_only' && req.path === '/api/me') {
      next();
      return;
    }

    const clientIp = extractClientIp(req);
    if (isIpAllowed(clientIp, policy.allowedCidrs)) {
      if (isAdminRoute) {
        logPm2('INFO', 'NETWORK', `Allowed admin access ${req.method} ${req.path} from ${clientIp}`, {
          policy: policy.mode,
          ip: clientIp,
        });
      }
      next();
      return;
    }

    await recordAuditEvent({
      level: 'SECURITY',
      category: 'NETWORK',
      ipAddress: clientIp,
      message: `Blocked ${req.method} ${req.path} from external IP ${clientIp} (policy: ${policy.mode})`,
    });

    if (isApiPath) {
      res.status(403).json({
        error: 'Access restricted to local network and authorized VPN ranges.',
        code: 'NETWORK_RESTRICTED',
        clientIp,
      });
    } else {
      res.status(403).type('html').send(renderAdminBlockedHtml(clientIp));
    }
  } catch (err) {
    logPm2('WARN', 'NETWORK', 'Network guard check error; failing open to avoid outage', {
      error: err instanceof Error ? err.message : String(err),
    });
    next();
  }
};
