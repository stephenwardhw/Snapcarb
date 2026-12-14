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

export function extractClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  let raw = '';
  if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
    raw = forwarded.split(',')[0].trim();
  } else if (Array.isArray(forwarded) && forwarded.length > 0) {
    raw = forwarded[0].trim();
  } else {
    raw = req.ip || req.socket?.remoteAddress || '127.0.0.1';
  }
  if (raw.startsWith('::ffff:')) {
    return raw.slice(7);
  }
  return raw;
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
    mode: 'off',
    allowedCidrs: [...DEFAULT_LOCAL_VPN_CIDRS],
  };

  try {
    const rows = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, 'network_policy'))
      .limit(1);
    if (rows.length > 0) {
      const parsed = JSON.parse(rows[0].valueJson) as Partial<NetworkPolicy>;
      if (parsed.mode === 'off' || parsed.mode === 'admin_only' || parsed.mode === 'all_routes') {
        dbPolicy.mode = parsed.mode;
      }
      if (Array.isArray(parsed.allowedCidrs) && parsed.allowedCidrs.length > 0) {
        dbPolicy.allowedCidrs = parsed.allowedCidrs;
      }
    }
  } catch (err) {
    logPm2('WARN', 'NETWORK', 'Could not read network_policy from DB; using env/defaults', {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  if (envRestrict === 'true') {
    dbPolicy.mode = dbPolicy.mode === 'off' ? 'all_routes' : dbPolicy.mode;
  }
  if (envCidrs.length > 0 && dbPolicy.allowedCidrs.length === 0) {
    dbPolicy.allowedCidrs = envCidrs;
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

  // Only enforce on API routes so UI can render a clear access-restricted message if needed
  if (!req.path.startsWith('/api/')) {
    next();
    return;
  }

  try {
    const policy = await getEffectiveNetworkPolicy();
    if (policy.mode === 'off') {
      next();
      return;
    }

    const isAdminRoute = req.path.startsWith('/api/admin');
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
      next();
      return;
    }

    await recordAuditEvent({
      level: 'SECURITY',
      category: 'NETWORK',
      ipAddress: clientIp,
      message: `Blocked ${req.method} ${req.path} from external IP ${clientIp} (policy: ${policy.mode})`,
    });

    res.status(403).json({
      error: 'Access restricted to local network and authorized VPN ranges.',
      code: 'NETWORK_RESTRICTED',
      clientIp,
    });
  } catch (err) {
    logPm2('WARN', 'NETWORK', 'Network guard check error; failing open to avoid outage', {
      error: err instanceof Error ? err.message : String(err),
    });
    next();
  }
};
