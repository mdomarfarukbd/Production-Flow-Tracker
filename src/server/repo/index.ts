import { JsonReceivesRepository } from './jsonReceivesRepo';
import { SqliteReceivesRepository } from './sqliteReceivesRepo';
import { ReceivesRepository } from './types';

export type StorageDriver = 'json' | 'sqlite';

export function createReceivesRepository(
  dataDir: string,
  requestedDriver?: string
): { repo: ReceivesRepository; driver: StorageDriver } {
  const driverEnv = (requestedDriver ?? process.env.STORAGE_DRIVER ?? 'json').trim().toLowerCase();

  if (driverEnv === 'sqlite') {
    try {
      const repo = new SqliteReceivesRepository(dataDir);
      return { repo, driver: 'sqlite' };
    } catch (err) {
      console.warn('SQLite storage driver unavailable, falling back cleanly to JSON repository:', err);
    }
  }

  return {
    repo: new JsonReceivesRepository(dataDir),
    driver: 'json',
  };
}
