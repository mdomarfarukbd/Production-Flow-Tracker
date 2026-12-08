import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  hashPassword,
  initAndMigrateUsers,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  revokeSessionToken,
} from '../../server/auth';
import { AuditLogger } from '../../server/auditLog';
import { BackupService } from '../../server/backupService';

describe('Server Auth, Password Migration & Session Tokens', () => {
  let tmpDir: string;
  let usersFile: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tpl-auth-test-'));
    usersFile = path.join(tmpDir, 'users.json');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('seeds hashed users without forcing password reset loop on login', () => {
    const users = initAndMigrateUsers(usersFile);
    expect(users).toHaveLength(4);
    const admin = users.find(u => u.username === 'admin')!;
    expect(admin.mustChangePassword).toBe(false);
    expect(admin.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(verifyPassword('admin123', admin.passwordHash)).toBe(true);
    expect(verifyPassword('tpl123', admin.passwordHash)).toBe(false);
  });

  it('migrates legacy plaintext users into bcrypt hashes and strips plaintext password field', () => {
    fs.writeFileSync(
      usersFile,
      JSON.stringify([
        { id: 'u1', username: 'admin', role: 'admin', fullName: 'Admin', password: 'SecretPassword!' },
        { id: 'u2', username: 'kiron', role: 'editor', fullName: 'Kiron', password: 'kironPass99' },
      ]),
      'utf-8'
    );

    const migrated = initAndMigrateUsers(usersFile);
    const diskRaw = fs.readFileSync(usersFile, 'utf-8');
    expect(diskRaw).not.toContain('SecretPassword!');
    expect(diskRaw).not.toContain('kironPass99');
    expect(verifyPassword('SecretPassword!', migrated[0].passwordHash)).toBe(true);
    expect(verifyPassword('kironPass99', migrated[1].passwordHash)).toBe(true);
    expect(migrated[0].mustChangePassword).toBe(false);
  });

  it('signs, verifies, and revokes sliding HMAC session tokens', () => {
    const token = signSessionToken({
      id: 'u1',
      username: 'admin',
      role: 'admin',
      fullName: 'System Admin',
    });

    const verified = verifySessionToken(token);
    expect(verified).not.toBeNull();
    expect(verified!.role).toBe('admin');

    // Tampered token fails
    const parts = token.split('.');
    const tampered = `${parts[0]}.${parts[1]}.tampered_sig`;
    expect(verifySessionToken(tampered)).toBeNull();

    // Revoked token fails
    revokeSessionToken(verified!.jti, verified!.maxExp);
    expect(verifySessionToken(token)).toBeNull();
  });
});

describe('AuditLogger & BackupService', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tpl-backup-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('logs and queries audit events cleanly', () => {
    const logger = new AuditLogger(tmpDir);
    logger.log({
      actor: 'admin',
      actorRole: 'admin',
      action: 'receive_create',
      entityType: 'receive',
      entityId: 'rcv-1',
      summary: 'Added batch F100',
    });
    logger.log({
      actor: 'kiron',
      actorRole: 'editor',
      action: 'delivery_status_toggle',
      entityType: 'delivery',
      entityId: 'rec-2',
      summary: 'Delivered F200',
    });

    expect(logger.query({ entityType: 'receive' })).toHaveLength(1);
    expect(logger.query({ q: 'F200' })[0].actor).toBe('kiron');
  });

  it('creates daily backup, generates zip archive, and restores cleanly from zip', async () => {
    fs.writeFileSync(path.join(tmpDir, 'records.json'), JSON.stringify([{ id: 'r1', batch: 'F100' }]));
    fs.writeFileSync(path.join(tmpDir, 'receives.json'), JSON.stringify([{ id: 'rcv1', batch: 'F100' }]));

    const backup = new BackupService(tmpDir);
    const snap = backup.runDailyBackup(true);
    expect(snap.copiedFiles).toContain('records.json');
    expect(backup.listBackups()).toHaveLength(1);

    const zipBuf = await backup.createFullZipBuffer();
    // Wipe records.json then restore from zip
    fs.writeFileSync(path.join(tmpDir, 'records.json'), '[]');
    const restored = await backup.restoreFromZipBase64(zipBuf.toString('base64'));
    expect(restored.restoredFiles).toContain('records.json');
    const parsed = JSON.parse(fs.readFileSync(path.join(tmpDir, 'records.json'), 'utf-8'));
    expect(parsed[0].batch).toBe('F100');
  });
});
