import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { extractLiteralDate } from '../services/formatters';

export type AuditEntityType =
  | 'auth'
  | 'delivery'
  | 'receive'
  | 'settings'
  | 'users'
  | 'manpower'
  | 'backup';

export interface AuditEvent {
  id: string;
  timestamp: string;
  actor: string;
  actorRole: 'admin' | 'editor' | 'public';
  action: string;
  entityType: AuditEntityType;
  entityId?: string;
  summary: string;
  ip?: string;
  meta?: Record<string, unknown>;
}

const MAX_ACTIVE_AUDIT_ENTRIES = 5000;
const ARCHIVE_CHUNK_SIZE = 2500;

export class AuditLogger {
  private readonly filePath: string;
  private readonly dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    this.filePath = path.join(dataDir, 'audit.json');
  }

  readAll(): AuditEvent[] {
    try {
      if (!fs.existsSync(this.filePath)) return [];
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeAtomic(events: AuditEvent[]): void {
    const tmp = `${this.filePath}.tmp.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(events, null, 2), 'utf-8');
    fs.renameSync(tmp, this.filePath);
  }

  log(event: Omit<AuditEvent, 'id' | 'timestamp'>): AuditEvent {
    const entry: AuditEvent = {
      id: `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      ...event,
    };

    try {
      let current = this.readAll();
      current.push(entry);

      if (current.length > MAX_ACTIVE_AUDIT_ENTRIES) {
        const archived = current.slice(0, ARCHIVE_CHUNK_SIZE);
        const retained = current.slice(ARCHIVE_CHUNK_SIZE);
        const archiveFile = path.join(this.dataDir, `audit.archive.${Date.now()}.json`);
        fs.writeFileSync(archiveFile, JSON.stringify(archived, null, 2), 'utf-8');
        current = retained;
      }

      this.writeAtomic(current);
    } catch (err) {
      console.warn('Failed to write audit log:', err);
    }

    return entry;
  }

  query(filters: {
    action?: string;
    actor?: string;
    entityType?: string;
    startDate?: string;
    endDate?: string;
    q?: string;
    limit?: number;
  } = {}): AuditEvent[] {
    const all = this.readAll();
    const qLower = (filters.q || '').trim().toLowerCase();
    const actorLower = (filters.actor || '').trim().toLowerCase();
    const actionLower = (filters.action || '').trim().toLowerCase();

    const filtered = all.filter(ev => {
      if (filters.entityType && filters.entityType !== 'all' && ev.entityType !== filters.entityType) {
        return false;
      }
      if (actorLower && !ev.actor.toLowerCase().includes(actorLower)) {
        return false;
      }
      if (actionLower && !ev.action.toLowerCase().includes(actionLower)) {
        return false;
      }
      const evDate = extractLiteralDate(ev.timestamp);
      if (filters.startDate && evDate && evDate < filters.startDate) {
        return false;
      }
      if (filters.endDate && evDate && evDate > filters.endDate) {
        return false;
      }
      if (qLower) {
        const hay = `${ev.actor} ${ev.action} ${ev.entityType} ${ev.entityId || ''} ${ev.summary}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    // Return newest first
    filtered.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    const limit = filters.limit && filters.limit > 0 ? Math.min(filters.limit, 1000) : 250;
    return filtered.slice(0, limit);
  }
}
