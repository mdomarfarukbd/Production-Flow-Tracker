import fs from 'node:fs';
import path from 'node:path';
import { UploadTransaction } from '../types';

export class UploadTransactionStore {
  private readonly filePath: string;
  private readonly bakPath: string;

  constructor(dataDir: string) {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    this.filePath = path.join(dataDir, 'upload-transactions.json');
    this.bakPath = path.join(dataDir, 'upload-transactions.json.bak');
  }

  getAll(): UploadTransaction[] {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      }
    } catch (err) {
      console.error('Error reading upload-transactions.json, trying backup:', err);
      if (fs.existsSync(this.bakPath)) {
        try {
          const bakRaw = fs.readFileSync(this.bakPath, 'utf-8');
          const parsedBak = JSON.parse(bakRaw);
          return Array.isArray(parsedBak) ? parsedBak : [];
        } catch {}
      }
    }
    return [];
  }

  private writeAtomic(transactions: UploadTransaction[]): void {
    if (fs.existsSync(this.filePath)) {
      try {
        fs.copyFileSync(this.filePath, this.bakPath);
      } catch {}
    }
    const tempFile = `${this.filePath}.tmp.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
    fs.writeFileSync(tempFile, JSON.stringify(transactions, null, 2), 'utf-8');
    fs.renameSync(tempFile, this.filePath);
  }

  add(transaction: UploadTransaction): UploadTransaction[] {
    const current = this.getAll();
    const next = [transaction, ...current];
    this.writeAtomic(next);
    return next;
  }

  replaceAll(transactions: UploadTransaction[]): UploadTransaction[] {
    this.writeAtomic(transactions);
    return transactions;
  }

  clear(): UploadTransaction[] {
    this.writeAtomic([]);
    return [];
  }
}
