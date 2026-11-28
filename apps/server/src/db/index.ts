import { config } from '../config.js';
import { MemoryDatabase } from './memory.js';
import { PostgresDatabase } from './postgres.js';
import { lookup as dnsLookup, setDefaultResultOrder } from 'node:dns';
import { promisify } from 'node:util';
import type { Database } from './types.js';

// Força resolução IPv4 primeiro em todo o processo (evita ENETUNREACH em redes sem IPv6)
setDefaultResultOrder('ipv4first');

const lookup = promisify(dnsLookup);

/**
 * Resolve o hostname para IPv4, evitando ENETUNREACH em redes sem IPv6.
 * Retorna { host, port } com o IP resolvido.
 */
async function resolveDatabaseHost(url: string): Promise<{ host: string; port: number }> {
  const parsed = new URL(url);
  try {
    const { address } = await lookup(parsed.hostname, { family: 4 });
    if (address) {
      return { host: address, port: parsed.port ? Number(parsed.port) : 5432 };
    }
  } catch {
    /* se falhar o lookup, usa o hostname original */
  }
  return { host: parsed.hostname, port: parsed.port ? Number(parsed.port) : 5432 };
}

export async function createDatabase(): Promise<Database> {
  if (!config.databaseUrl) return new MemoryDatabase();

  const { host, port } = await resolveDatabaseHost(config.databaseUrl);
  const database = new PostgresDatabase({ host, port, production: config.production, sslRejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' });
  try {
    await database.migrate();
  } catch (error) {
    console.error('Falha ao executar migrate (continuando sem schema):', error);
  }
  return database;
}

export * from './types.js';
