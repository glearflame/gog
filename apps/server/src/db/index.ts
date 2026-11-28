import { config } from '../config.js';
import { MemoryDatabase } from './memory.js';
import { PostgresDatabase } from './postgres.js';
import { lookup as dnsLookup, setDefaultResultOrder } from 'node:dns';
import { promisify } from 'node:util';
import type { Database } from './types.js';

setDefaultResultOrder('ipv4first');

const lookup = promisify(dnsLookup);

async function resolveDatabaseHost(url: string): Promise<{ hostaddr: string; port: number }> {
  const parsed = new URL(url);
  try {
    const { address } = await lookup(parsed.hostname, { family: 4 });
    if (address) {
      return { hostaddr: address, port: parsed.port ? Number(parsed.port) : 5432 };
    }
  } catch {
    /* se falhar o lookup, usa o hostname original */
  }
  return { hostaddr: parsed.hostname, port: parsed.port ? Number(parsed.port) : 5432 };
}

export async function createDatabase(): Promise<Database> {
  if (!config.databaseUrl) return new MemoryDatabase();

  const { hostaddr, port } = await resolveDatabaseHost(config.databaseUrl);
  const database = new PostgresDatabase({ hostaddr, port });
  try {
    await database.migrate();
  } catch (error) {
    console.error('Falha ao executar migrate (continuando sem schema):', error);
  }
  return database;
}

export * from './types.js';
