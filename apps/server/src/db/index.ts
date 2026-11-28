import { config } from '../config.js';
import { MemoryDatabase } from './memory.js';
import { PostgresDatabase } from './postgres.js';
import { lookup as dnsLookup, setDefaultResultOrder } from 'node:dns';
import { promisify } from 'node:util';
import type { Database } from './types.js';

// Força IPv4 primeiro em todo o processo antes de qualquer conexão
setDefaultResultOrder('ipv4first');

const lookup = promisify(dnsLookup);

/**
 * Resolve o hostname para IPv4, evitando ENETUNREACH em redes sem IPv6.
 * Substitui o hostname pela URL com o endereço IP resolvido.
 */
async function resolveDatabaseUrl(url: string): Promise<string> {
  try {
    const parsed = new URL(url);
    const { address } = await lookup(parsed.hostname, { family: 4 });
    if (address) {
      parsed.hostname = address;
      return parsed.toString();
    }
  } catch {
    /* se falhar o lookup, usa a URL original */
  }
  return url;
}

export async function createDatabase(): Promise<Database> {
  if (!config.databaseUrl) return new MemoryDatabase();

  const resolvedUrl = await resolveDatabaseUrl(config.databaseUrl);
  const database = new PostgresDatabase(resolvedUrl);
  try {
    await database.migrate();
  } catch (error) {
    console.error('Falha ao executar migrate (continuando sem schema):', error);
  }
  return database;
}

export * from './types.js';
