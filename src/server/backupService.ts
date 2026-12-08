import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const BACKUP_ALLOWLIST_FILES = [
  'records.json',
  'receives.json',
  'upload-transactions.json',
  'settings.json',
  'users.json',
  'manpower.json',
  'audit.json',
  'custom_logo1.txt',
  'custom_logo2.txt',
];

const MAX_DAILY_BACKUPS = 30;

export interface DailyBackupInfo {
  date: string;
  files: string[];
  totalBytes: number;
}

export class BackupService {
  private readonly dataDir: string;
  private readonly backupsDir: string;
  private timer: NodeJS.Timeout | null = null;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.backupsDir = path.join(dataDir, 'backups');
    if (!fs.existsSync(this.backupsDir)) {
      fs.mkdirSync(this.backupsDir, { recursive: true });
    }
  }

  private getTodayDateStr(): string {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  runDailyBackup(forceOverwrite: boolean = false): { date: string; copiedFiles: string[] } {
    const dateStr = this.getTodayDateStr();
    const targetDir = path.join(this.backupsDir, dateStr);

    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const copiedFiles: string[] = [];
    for (const fileName of BACKUP_ALLOWLIST_FILES) {
      const src = path.join(this.dataDir, fileName);
      const dst = path.join(targetDir, fileName);
      if (fs.existsSync(src) && (forceOverwrite || !fs.existsSync(dst))) {
        try {
          fs.copyFileSync(src, dst);
          copiedFiles.push(fileName);
        } catch (err) {
          console.warn(`Failed backing up ${fileName}:`, err);
        }
      }
    }

    this.pruneOldBackups();
    return { date: dateStr, copiedFiles };
  }

  pruneOldBackups(): void {
    try {
      const entries = fs
        .readdirSync(this.backupsDir, { withFileTypes: true })
        .filter(e => e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name))
        .map(e => e.name)
        .sort();

      if (entries.length > MAX_DAILY_BACKUPS) {
        const toDelete = entries.slice(0, entries.length - MAX_DAILY_BACKUPS);
        for (const dirName of toDelete) {
          const full = path.resolve(this.backupsDir, dirName);
          if (full.startsWith(this.backupsDir + path.sep)) {
            fs.rmSync(full, { recursive: true, force: true });
          }
        }
      }
    } catch (err) {
      console.warn('Backup pruning failed:', err);
    }
  }

  startScheduler(): void {
    // Run daily snapshot immediately and check every 6 hours
    this.runDailyBackup(false);
    if (!this.timer) {
      this.timer = setInterval(() => {
        this.runDailyBackup(false);
      }, 6 * 3600 * 1000);
      this.timer.unref?.();
    }
  }

  listBackups(): DailyBackupInfo[] {
    if (!fs.existsSync(this.backupsDir)) return [];
    const dirs = fs
      .readdirSync(this.backupsDir, { withFileTypes: true })
      .filter(e => e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name))
      .map(e => e.name)
      .sort((a, b) => b.localeCompare(a));

    return dirs.map(date => {
      const dirPath = path.join(this.backupsDir, date);
      const files = fs.readdirSync(dirPath).filter(f => BACKUP_ALLOWLIST_FILES.includes(f));
      const totalBytes = files.reduce((sum, f) => {
        try {
          return sum + fs.statSync(path.join(dirPath, f)).size;
        } catch {
          return sum;
        }
      }, 0);
      return { date, files, totalBytes };
    });
  }

  async createFullZipBuffer(): Promise<Buffer> {
    const zip = new JSZip();
    for (const fileName of BACKUP_ALLOWLIST_FILES) {
      const full = path.join(this.dataDir, fileName);
      if (fs.existsSync(full)) {
        zip.file(fileName, fs.readFileSync(full));
      }
    }
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  }

  private snapshotPreRestore(): void {
    const snapDir = path.join(this.backupsDir, `pre-restore-${Date.now()}`);
    fs.mkdirSync(snapDir, { recursive: true });
    for (const fileName of BACKUP_ALLOWLIST_FILES) {
      const full = path.join(this.dataDir, fileName);
      if (fs.existsSync(full)) {
        fs.copyFileSync(full, path.join(snapDir, fileName));
      }
    }
  }

  restoreFromDate(dateStr: string): { restoredFiles: string[] } {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      throw new Error('Invalid backup date format.');
    }
    const sourceDir = path.resolve(this.backupsDir, dateStr);
    if (!sourceDir.startsWith(this.backupsDir + path.sep) || !fs.existsSync(sourceDir)) {
      throw new Error('Backup snapshot not found for requested date.');
    }

    this.snapshotPreRestore();
    const restoredFiles: string[] = [];

    for (const fileName of BACKUP_ALLOWLIST_FILES) {
      const src = path.join(sourceDir, fileName);
      if (fs.existsSync(src)) {
        const dst = path.join(this.dataDir, fileName);
        const tmp = `${dst}.tmp.${Date.now()}`;
        fs.copyFileSync(src, tmp);
        fs.renameSync(tmp, dst);
        restoredFiles.push(fileName);
      }
    }

    return { restoredFiles };
  }

  async restoreFromZipBase64(zipBase64: string): Promise<{ restoredFiles: string[] }> {
    const cleaned = zipBase64.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleaned, 'base64');
    const zip = await JSZip.loadAsync(buffer);

    const validatedFiles: { name: string; content: string }[] = [];
    for (const fileName of BACKUP_ALLOWLIST_FILES) {
      const entry = zip.file(fileName);
      if (!entry) continue;
      const content = await entry.async('string');
      if (fileName.endsWith('.json')) {
        JSON.parse(content); // throws if malformed JSON
      }
      validatedFiles.push({ name: fileName, content });
    }

    if (validatedFiles.length === 0) {
      throw new Error('No recognized TPL backup files found inside archive.');
    }

    this.snapshotPreRestore();
    const restoredFiles: string[] = [];
    for (const item of validatedFiles) {
      const dst = path.join(this.dataDir, item.name);
      const tmp = `${dst}.tmp.${Date.now()}`;
      fs.writeFileSync(tmp, item.content, 'utf-8');
      fs.renameSync(tmp, dst);
      restoredFiles.push(item.name);
    }

    return { restoredFiles };
  }
}
