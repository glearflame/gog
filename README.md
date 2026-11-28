# GoG Battle Royale

Oito entram. Um sobrevive. Arena voxel com servidor autoritativo, login por email/senha, ranking ranqueado e partidas online de verdade.

## Stack

- **Frontend:** React 19 + Vite + Three.js (motor voxel)
- **Backend:** Node.js + Fastify + TypeScript + WebSocket (ws)
- **Banco:** PostgreSQL (Supabase) ou memória (dev)
- **Monorepo:** workspaces `@gog/shared`, `@gog/server`, `@gog/web`

## Estrutura

```
apps/server      - Servidor Fastify (HTTP + WebSocket + auth)
apps/web         - Cliente React + Vite + Three.js
packages/shared  - Tipos e constantes compartilhadas (cliente/servidor)
```

## Variáveis de ambiente

Crie um arquivo `.env` na raiz:

```
PORT=3001
HOST=0.0.0.0
NODE_ENV=development
PUBLIC_URL=http://localhost:5173
SESSION_SECRET=sua-sequencia-aleatoria-de-ao-minimo-32-caracteres
ALLOW_DEV_AUTH=true

# Supabase (Session Pooler, porta 5432)
SUPABASE_DB_URL=postgresql://usuario:senha@host:5432/postgres
DATABASE_SSL_REJECT_UNAUTHORIZED=false
```

## Scripts

```bash
# Instalar dependências
npm install

# Build de todos os pacotes (obrigatório antes do servidor)
npm run build -w @gog/shared

# Typecheck de todos os pacotes
npm run typecheck

# Rodar servidor em dev
npm run dev -w @gog/server

# Rodar cliente em dev
npm run dev -w @gog/web

# Rodar tudo em dev (shared watch + server + web)
npm run dev

# Build de tudo (produção)
npm run build

# Executar testes
npm run test -w @gog/server

# Iniciar em produção
npm start
```

## Melhorias de segurança implementadas

1. **Rate limiting** no login e registro (10 tentativas por minuto por email/IP)
2. **Validação de força de senha** (mín. 8 caracteres, letra e número)
3. **Anti-teleporte** no servidor (rejeita movimentos impossíveis por tick)
4. **Sanitização** de nomes de sala e usuário
5. **Cabeçalhos de segurança** HTTP (CSP, X-Frame-Options, X-Content-Type-Options, etc.)
6. **Log de auditoria** para registro, login e falhas de login
7. **Sanitização** de tipos de mensagem WebSocket
8. **Validação de ranges** de inputs de jogo (movimento, mira, etc.)
9. **Conexão IPv4 forçada** para Supabase (evita ENETUNREACH em redes sem IPv6)
10. **Banco em memória** como fallback quando Supabase está indisponível

## Testes

```bash
npm run test -w @gog/server
```

## Deploy

O projeto faz build automático via `postinstall` (executado pelo `npm install` em plataformas como Render). Configure as variáveis de ambiente no dashboard da sua plataforma de hospedagem.

## Licença

Pré-alpha - desenvolvimento ativo.
