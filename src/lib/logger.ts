import { db } from '../db/index.ts';
import { auditLogs } from '../db/schema.ts';

export type LogLevel = 'INFO' | 'WARN' | 'SECURITY';
export type LogCategory = 'SERVER' | 'AUTH' | 'MEAL' | 'LOG' | 'GOAL' | 'ADMIN' | 'NETWORK' | 'HTTP';

export function logPm2(
  level: LogLevel,
  category: LogCategory,
  message: string,
  meta?: Record<string, unknown>
) {
  const ts = new Date().toISOString();
  const metaSuffix = meta && Object.keys(meta).length > 0 ? ` | ${JSON.stringify(meta)}` : '';
  const line = `[PM2][${ts}][${level}][${category}] ${message}${metaSuffix}`;
  if (level === 'SECURITY' || level === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export async function recordAuditEvent(params: {
  level: LogLevel;
  category: LogCategory;
  actorEmail?: string;
  ipAddress?: string;
  message: string;
  meta?: Record<string, unknown>;
}) {
  logPm2(params.level, params.category, params.message, {
    actor: params.actorEmail || 'system',
    ip: params.ipAddress || 'unknown',
    ...(params.meta || {}),
  });

  try {
    await db.insert(auditLogs).values({
      level: params.level,
      category: params.category,
      actorEmail: params.actorEmail || 'anonymous',
      ipAddress: params.ipAddress || '',
      message: params.message,
    });
  } catch (err) {
    console.error('[PM2][ERROR][AUDIT] Failed to persist audit log:', err);
  }
}
