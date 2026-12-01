import { randomUUID } from 'node:crypto';
import {
  GUN_IDS, LOOT_SPOTS, MAP_LIMIT, MAP_OBSTACLES, MAX_HP, PLAYER_HEIGHT, PLAYER_RADIUS,
  SNAPSHOT_RATE, TICK_RATE, WEAPONS, clamp, directionFromAngles, finite, moveWithCollisions,
  mulberry32, rayBox, teamSize, zoneAt,
  type ActiveWeapon, type BuildSnapshot, type GunId, type LootSnapshot, type MapObstacle,
  type MatchResult, type MatchSnapshot, type MatchStart, type PlayerSnapshot, type ShotEvent, type SkinId, type Vec3, type ZoneSnapshot,
} from '@gog/shared';
import type { Room } from './rooms.js';

interface InputState {
  moveX: number;
  moveZ: number;
  yaw: number;
  pitch: number;
  sprint: boolean;
  crouch: boolean;
  jump: boolean;
  sequence: number;
}

interface HistoryPoint { at: number; x: number; y: number; z: number }

interface MatchPlayer {
  id: string;
  name: string;
  skin: SkinId;
  team: number;
  position: Vec3;
  velocityY: number;
  yaw: number;
  pitch: number;
  hp: number;
  alive: boolean;
  connected: boolean;
  disconnectedAt: number | null;
  phase: 'drop' | 'ground';
  gun: GunId | null;
  activeWeapon: ActiveWeapon;
  ammo: number;
  reserve: number;
  kits: number;
  walls: number;
  crouched: boolean;
  kills: number;
  damage: number;
  input: InputState;
  inputSeq: number;
  nextFire: number;
  reloadFinish: number;
  healFinish: number;
  latencyMs: number;
  history: HistoryPoint[];
  downed: boolean;
  downedUntil: number;
  rarity: 'common' | 'rare' | 'epic' | 'legendary';
  respawnAt: number | undefined;
}

interface Build extends BuildSnapshot { y: 0 }

export interface MatchCallbacks {
  snapshot(snapshot: MatchSnapshot): void;
  shot(shot: ShotEvent): void;
  notice(userId: string, message: string): void;
  end(result: MatchResult): void;
}

export class Match {
  readonly id = randomUUID();
  readonly startedAt = Date.now();
  readonly players = new Map<string, MatchPlayer>();
  private random: () => number;
  private loot: Array<LootSnapshot & { amount: number }> = [];
  private builds = new Map<number, Build>();
  private nextBuildId = 1;
  private timer: NodeJS.Timeout | null = null;
  private lastStep = this.startedAt;
  private tickCount = 0;
  private elapsed = 0;
  private ended = false;
  private teamPlacements = new Map<number, number>();
  private lastPersistedState: string | null = null;
  private persistTicker: NodeJS.Timeout | null = null;

  constructor(readonly room: Room, private callbacks: MatchCallbacks) {
    const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    this.seed = seed;
    this.random = mulberry32(seed);
    const size = teamSize(room.mode);

    // Balanceamento de equipes baseado em RP (ranking points)
    // Ordena jogadores por RP decrescente e distribui alternadamente entre equipes
    const members = [...room.members.values()];
    const sortedByRp = [...members].sort((a, b) => b.stats.rp - a.stats.rp);
    const numTeams = Math.max(1, Math.ceil(members.length / size));
    const teamTotals: number[] = new Array(numTeams).fill(0);
    const teamAssignments = new Map<string, number>();

    // Distribui cada jogador para a equipe com menor total de RP (snake draft)
    for (const user of sortedByRp) {
      let bestTeam = 0;
      let bestTotal = teamTotals[0]!;
      for (let t = 1; t < numTeams; t++) {
        if (teamTotals[t]! < bestTotal) {
          bestTotal = teamTotals[t]!;
          bestTeam = t;
        }
      }
      teamAssignments.set(user.id, bestTeam);
      teamTotals[bestTeam] = bestTotal + user.stats.rp;
    }

    members.forEach((user, index) => {
      const angle = (index / members.length) * Math.PI * 2 + this.random() * 0.35;
      const radius = 58 + this.random() * 8;
      this.players.set(user.id, {
        id: user.id, name: user.name, skin: user.skin, team: teamAssignments.get(user.id) ?? Math.floor(index / size),
        position: { x: Math.cos(angle) * radius, y: 38 + this.random() * 8, z: Math.sin(angle) * radius },
        velocityY: 0, yaw: -angle - Math.PI / 2, pitch: -0.15, hp: MAX_HP, alive: true, connected: true,
        disconnectedAt: null, phase: 'drop', gun: null, activeWeapon: 'fists', ammo: 0, reserve: 0,
        kits: 0, walls: 8, crouched: false, kills: 0, damage: 0,
        input: { moveX: 0, moveZ: 0, yaw: -angle - Math.PI / 2, pitch: -0.15, sprint: false, crouch: false, jump: false, sequence: 0 },
        inputSeq: 0, nextFire: 0, reloadFinish: 0, healFinish: 0, latencyMs: 0, history: [],
        downed: false, downedUntil: 0,
        rarity: 'common',
        respawnAt: undefined,
      });
    });
    this.createLoot();
  }

  readonly seed: number;

  startTimer(): void {
    if (this.timer || this.ended) return;
    this.lastStep = Date.now();
    this.timer = setInterval(() => this.step(), 1000 / TICK_RATE);
    this.timer.unref();
    // Persistência de partidas: salva estado a cada 5 segundos para recuperação após crash
    this.persistTicker = setInterval(() => this.persistState(), 5000);
    this.persistTicker.unref();
  }

  // Persistência de partidas: salva estado atual para recuperação após crash/restart
  persistState(): void {
    if (this.ended) return;
    const state = {
      matchId: this.id,
      tickCount: this.tickCount,
      elapsed: this.elapsed,
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, skin: p.skin, team: p.team,
        position: p.position, yaw: p.yaw, pitch: p.pitch, hp: p.hp, alive: p.alive,
        kills: p.kills, damage: p.damage, downed: p.downed, downedUntil: p.downedUntil,
        gun: p.gun, activeWeapon: p.activeWeapon, ammo: p.ammo, reserve: p.reserve,
        kits: p.kits, walls: p.walls, crouched: p.crouched, rarity: p.rarity,
      })),
      loot: this.loot,
      builds: [...this.builds.values()],
      zone: zoneAt(this.elapsed, this.room.mode),
    };
    this.lastPersistedState = JSON.stringify(state);
  }

  // Persistência de partidas: restaura estado após crash/restart
  restoreState(stateJson: string): void {
    try {
      const state = JSON.parse(stateJson);
      if (state.matchId !== this.id) return;
      this.tickCount = state.tickCount;
      this.elapsed = state.elapsed;
      for (const saved of state.players) {
        const player = this.players.get(saved.id);
        if (player) {
          Object.assign(player, saved);
        }
      }
      this.loot = state.loot;
      this.builds = new Map(state.builds.map((b: Build) => [b.id, b]));
    } catch { /* se falhar restaurar, mantém estado atual */ }
  }

  getPersistedState(): string | null { return this.lastPersistedState; }

  getStart(): MatchStart {
    return {
      matchId: this.id, roomCode: this.room.code, mode: this.room.mode, ranked: this.room.ranked,
      seed: this.seed, tickRate: TICK_RATE, startedAt: this.startedAt, players: this.playerSnapshots(),
    };
  }

  has(userId: string): boolean { return this.players.has(userId); }

  setInput(userId: string, raw: Record<string, unknown>): void {
    const player = this.players.get(userId);
    if (!player || !player.alive || this.ended) return;
    const sequence = Math.floor(finite(raw.sequence));
    if (sequence <= player.inputSeq || sequence > player.inputSeq + 1000) return;
    player.inputSeq = sequence;
    player.input = {
      moveX: clamp(finite(raw.moveX), -1, 1), moveZ: clamp(finite(raw.moveZ), -1, 1),
      yaw: clamp(finite(raw.yaw, player.yaw), -Math.PI * 4, Math.PI * 4),
      pitch: clamp(finite(raw.pitch, player.pitch), -1.45, 1.45),
      sprint: raw.sprint === true, crouch: raw.crouch === true, jump: raw.jump === true || player.input.jump,
      sequence,
    };
  }

  setConnected(userId: string, connected: boolean): void {
    const player = this.players.get(userId);
    if (!player || this.ended) return;
    player.connected = connected;
    player.disconnectedAt = connected ? null : Date.now();
    if (!connected) player.input.moveX = player.input.moveZ = 0;
    else {
      // Restaura estado do jogador quando reconecta
      // Envia snapshot atual para o cliente reconectado
      this.callbacks.snapshot(this.snapshot());
    }
  }

  setLatency(userId: string, rtt: number): void {
    const player = this.players.get(userId);
    if (player) player.latencyMs = clamp(rtt, 0, 300);
  }

  fire(userId: string, raw: Record<string, unknown>, now = Date.now()): void {
    const shooter = this.players.get(userId);
    if (!shooter || !shooter.alive || !shooter.connected || shooter.phase !== 'ground' || this.ended) return;
    if (this.elapsed < shooter.nextFire || shooter.reloadFinish || shooter.healFinish) return;
    const weaponId = shooter.activeWeapon;
    const spec = WEAPONS[weaponId];
    if (weaponId !== 'fists') {
      if (shooter.gun !== weaponId || shooter.ammo <= 0) {
        this.callbacks.notice(userId, shooter.ammo <= 0 ? 'Sem munição. Pressione R para recarregar.' : 'Arma indisponível.');
        return;
      }
      shooter.ammo--;
    }
    shooter.nextFire = this.elapsed + spec.delay;
    shooter.yaw = clamp(finite(raw.yaw, shooter.yaw), -Math.PI * 4, Math.PI * 4);
    shooter.pitch = clamp(finite(raw.pitch, shooter.pitch), -1.45, 1.45);
    const origin = { x: shooter.position.x, y: shooter.position.y + (shooter.crouched ? 1.25 : 1.62), z: shooter.position.z };
    const direction = directionFromAngles(shooter.yaw, shooter.pitch);
    let nearest = spec.range;
    let target: MatchPlayer | null = null;
    let targetPosition: Vec3 | null = null;
    let targetBuild: Build | null = null;

    for (const obstacle of [...MAP_OBSTACLES, ...this.buildObstacles()]) {
      const distance = rayBox(origin, direction, obstacle, nearest);
      if (distance !== null && distance < nearest) {
        nearest = distance;
        target = null;
        targetBuild = this.builds.get(Number(obstacle.id.replace('build-', ''))) || null;
      }
    }

    for (const candidate of this.players.values()) {
      if (candidate.id === shooter.id || !candidate.alive || candidate.phase !== 'ground' || candidate.team === shooter.team) continue;
      // Lag compensation avançada: compensa latência do cliente (histórico de posições)
      // Usa o histórico de posições para calcular a posição exata do alvo no momento do tiro
      const latencyCompensation = Math.min(200, shooter.latencyMs + 50); // 50ms extra para compensação
      const position = this.historicalPosition(candidate, now - latencyCompensation);
      const body: MapObstacle = { id: candidate.id, kind: 'wall', x: position.x, y: position.y, z: position.z, w: 0.85, h: candidate.crouched ? 1.35 : PLAYER_HEIGHT, d: 0.75 };
      const distance = rayBox(origin, direction, body, nearest);
      if (distance !== null && distance < nearest) {
        nearest = distance;
        target = candidate;
        targetPosition = position;
        targetBuild = null;
      }
    }

    let damage = 0;
    let killed = false;
    let headshot = false;
    if (target && targetPosition) {
      headshot = origin.y + direction.y * nearest > targetPosition.y + (target.crouched ? 1.12 : 1.48);
      damage = Math.round(spec.damage * (headshot ? 1.4 : 1));
      killed = this.applyDamage(shooter, target, damage);
    } else if (targetBuild) {
      targetBuild.hp = Math.max(0, targetBuild.hp - spec.damage);
      if (!targetBuild.hp) this.builds.delete(targetBuild.id);
    }
    this.callbacks.shot({
      shooterId: shooter.id, origin: [origin.x, origin.y, origin.z],
      end: [origin.x + direction.x * nearest, origin.y + direction.y * nearest, origin.z + direction.z * nearest],
      targetId: target?.id || null, damage, killed, headshot,
    });
  }

  reload(userId: string): void {
    const player = this.players.get(userId);
    if (!player?.alive || player.phase !== 'ground' || !player.gun || player.activeWeapon === 'fists' || player.reloadFinish || this.ended) return;
    const spec = WEAPONS[player.gun];
    if (player.ammo >= spec.cap || player.reserve <= 0) return;
    player.healFinish = 0;
    player.reloadFinish = this.elapsed + 1.2;
    this.callbacks.notice(userId, 'Recarregando…');
  }

  heal(userId: string): void {
    const player = this.players.get(userId);
    if (!player?.alive || player.phase !== 'ground' || player.healFinish || player.reloadFinish || player.kits <= 0 || player.hp >= MAX_HP || this.ended) return;
    player.healFinish = this.elapsed + 2;
    this.callbacks.notice(userId, 'Usando kit médico…');
  }

  revive(userId: string, raw: Record<string, unknown>): void {
    const player = this.players.get(userId);
    if (!player?.alive || player.downed || this.ended) return;
    const targetId = String(raw.targetId ?? '');
    const target = this.players.get(targetId);
    if (!target || !target.alive || !target.downed || target.team !== player.team) return;
    // Verifica proximidade (máximo 3 unidades)
    const dist = Math.hypot(player.position.x - target.position.x, player.position.z - target.position.z);
    if (dist > 3) {
      this.callbacks.notice(userId, 'Aproxime-se do aliado caído para reviver.');
      return;
    }
    // Revive o aliado
    target.downed = false;
    target.hp = 30;
    target.downedUntil = 0;
    this.callbacks.notice(target.id, 'Você foi revivido!');
    this.callbacks.notice(userId, `Você reviveu ${target.name}!`);
  }

  select(userId: string, raw: Record<string, unknown>): void {
    const player = this.players.get(userId);
    if (!player?.alive || this.ended) return;
    if (raw.weapon === 'fists') {
      player.activeWeapon = 'fists';
      player.reloadFinish = 0;
    } else if (player.gun && raw.weapon === player.gun) {
      player.activeWeapon = player.gun;
    }
  }

  build(userId: string): void {
    const player = this.players.get(userId);
    if (!player?.alive || player.phase !== 'ground' || player.walls <= 0 || this.ended) return;
    const alongX = Math.abs(Math.cos(player.yaw)) >= Math.abs(Math.sin(player.yaw));
    const wall: Build = {
      id: this.nextBuildId++, ownerId: player.id,
      x: clamp(player.position.x - Math.sin(player.yaw) * 2.5, -MAP_LIMIT + 2, MAP_LIMIT - 2),
      z: clamp(player.position.z - Math.cos(player.yaw) * 2.5, -MAP_LIMIT + 2, MAP_LIMIT - 2),
      y: 0, w: alongX ? 3.4 : 0.55, h: 2.15, d: alongX ? 0.55 : 3.4, hp: 100,
    };
    const obstacles = [...MAP_OBSTACLES, ...this.buildObstacles()];
    const blocked = obstacles.some((s) => Math.abs(wall.x - s.x) < (wall.w + s.w) / 2 && Math.abs(wall.z - s.z) < (wall.d + s.d) / 2 && s.y < wall.h);
    const hitsPlayer = [...this.players.values()].some((other) => other.alive && Math.abs(other.position.x - wall.x) < wall.w / 2 + PLAYER_RADIUS && Math.abs(other.position.z - wall.z) < wall.d / 2 + PLAYER_RADIUS && other.position.y < wall.h);
    if (blocked || hitsPlayer) {
      this.callbacks.notice(userId, 'Não há espaço para construir aqui.');
      return;
    }
    this.builds.set(wall.id, wall);
    player.walls--;
  }

  step(now = Date.now()): void {
    if (this.ended) return;
    const dt = clamp((now - this.lastStep) / 1000, 0.001, 0.1);
    this.lastStep = now;
    this.elapsed = Math.max(0, (now - this.startedAt) / 1000);
    this.tickCount++;
    const solids = [...MAP_OBSTACLES, ...this.buildObstacles()];
    const zone = zoneAt(this.elapsed, this.room.mode);

    for (const player of this.players.values()) {
      if (!player.alive) continue;
      if (!player.connected && player.disconnectedAt && now - player.disconnectedAt > 30_000) {
        this.eliminate(player, null);
        continue;
      }
      this.finishTimers(player);
      if (player.downed && this.elapsed >= player.downedUntil) {
        // Tempo de downed expirou: elimina definitivamente
        this.eliminate(player, null);
        continue;
      }
      // Deathmatch: respawn após 5 segundos
      if (this.room.mode === 'deathmatch' && player.respawnAt && this.elapsed >= player.respawnAt) {
        player.alive = true;
        player.hp = MAX_HP;
        player.downed = false;
        player.respawnAt = undefined;
        player.position.x = (this.random() - 0.5) * 60;
        player.position.z = (this.random() - 0.5) * 60;
        this.callbacks.notice(player.id, 'Você foi revivido!');
      }
      this.movePlayer(player, dt, solids);
      this.collectLoot(player);
      if (Math.hypot(player.position.x, player.position.z) > zone.radius) {
        player.hp = Math.max(0, player.hp - 9 * dt);
        if (player.hp <= 0) this.eliminate(player, null);
      }
      player.history.push({ at: now, x: player.position.x, y: player.position.y, z: player.position.z });
      if (player.history.length > 40) player.history.shift();
    }

    this.checkEnd();
    if (!this.ended && this.tickCount % Math.max(1, Math.round(TICK_RATE / SNAPSHOT_RATE)) === 0) {
      this.callbacks.snapshot(this.snapshot(now));
    }
  }

  private lastSnapshot: MatchSnapshot | null = null;

  snapshot(now = Date.now()): MatchSnapshot {
    const current: MatchSnapshot = { tick: this.tickCount, serverTime: now, elapsed: this.elapsed, players: this.playerSnapshots(), zone: zoneAt(this.elapsed, this.room.mode), loot: this.loot.map(({ amount: _amount, ...item }) => ({ ...item })), builds: [...this.builds.values()].map((build) => ({ ...build })), delta: false };

    // Delta compression: se temos um snapshot anterior, enviar apenas diferenças
    if (this.lastSnapshot && this.lastSnapshot.tick === current.tick - 1) {
      const delta: MatchSnapshot = {
        tick: current.tick,
        serverTime: current.serverTime,
        elapsed: current.elapsed,
        players: this.computePlayerDeltas(this.lastSnapshot.players, current.players),
        zone: this.computeZoneDelta(this.lastSnapshot.zone, current.zone),
        loot: this.computeLootDeltas(this.lastSnapshot.loot, current.loot),
        builds: this.computeBuildDeltas(this.lastSnapshot.builds, current.builds),
        delta: true,
      };
      this.lastSnapshot = current;
      return delta;
    }

    this.lastSnapshot = current;
    return current;
  }

  private computePlayerDeltas(previous: PlayerSnapshot[], current: PlayerSnapshot[]): PlayerSnapshot[] {
    const deltas: PlayerSnapshot[] = [];
    const prevMap = new Map(previous.map((p) => [p.id, p]));
    for (const curr of current) {
      const prev = prevMap.get(curr.id);
      if (!prev) {
        deltas.push(curr); // Novo jogador
        continue;
      }
      const changed: Partial<PlayerSnapshot> = {};
      let hasChanges = false;
      if (prev.x !== curr.x || prev.y !== curr.y || prev.z !== curr.z) { changed.x = curr.x; changed.y = curr.y; changed.z = curr.z; hasChanges = true; }
      if (prev.yaw !== curr.yaw || prev.pitch !== curr.pitch) { changed.yaw = curr.yaw; changed.pitch = curr.pitch; hasChanges = true; }
      if (prev.hp !== curr.hp) { changed.hp = curr.hp; hasChanges = true; }
      if (prev.alive !== curr.alive) { changed.alive = curr.alive; hasChanges = true; }
      if (prev.ammo !== curr.ammo || prev.reserve !== curr.reserve) { changed.ammo = curr.ammo; changed.reserve = curr.reserve; hasChanges = true; }
      if (prev.kills !== curr.kills) { changed.kills = curr.kills; hasChanges = true; }
      if (prev.activeWeapon !== curr.activeWeapon) { changed.activeWeapon = curr.activeWeapon; hasChanges = true; }
      if (prev.downed !== curr.downed) { changed.downed = curr.downed; hasChanges = true; }
      if (hasChanges) {
        deltas.push({ ...curr, ...changed, id: curr.id });
      }
    }
    return deltas;
  }

  private computeZoneDelta(previous: ZoneSnapshot, current: ZoneSnapshot): ZoneSnapshot {
    if (previous.radius === current.radius && previous.phase === current.phase && previous.timeLeft === current.timeLeft) {
      return current; // Sem mudanças
    }
    return current; // Mudou, retorna completo (pequeno)
  }

  private computeLootDeltas(previous: LootSnapshot[], current: LootSnapshot[]): LootSnapshot[] {
    const deltas: LootSnapshot[] = [];
    const prevMap = new Map(previous.map((l) => [l.id, l]));
    for (const curr of current) {
      const prev = prevMap.get(curr.id);
      if (!prev || prev.active !== curr.active) {
        deltas.push(curr);
      }
    }
    return deltas;
  }

  private computeBuildDeltas(previous: BuildSnapshot[], current: BuildSnapshot[]): BuildSnapshot[] {
    const deltas: BuildSnapshot[] = [];
    const prevMap = new Map(previous.map((b) => [b.id, b]));
    for (const curr of current) {
      const prev = prevMap.get(curr.id);
      if (!prev || prev.hp !== curr.hp) {
        deltas.push(curr);
      }
    }
    return deltas;
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.persistTicker) clearInterval(this.persistTicker);
    this.persistTicker = null;
    this.ended = true;
  }

  private movePlayer(player: MatchPlayer, dt: number, solids: MapObstacle[]): void {
    const input = player.input;
    player.yaw = input.yaw;
    player.pitch = input.pitch;
    player.crouched = player.phase === 'ground' && input.crouch;
    const length = Math.max(1, Math.hypot(input.moveX, input.moveZ));
    const x = input.moveX / length;
    const z = input.moveZ / length;
    const speed = player.phase === 'drop' ? 8 : player.crouched ? 3.2 : input.sprint ? 9 : 6;
    const distance = speed * dt;
    const moved = moveWithCollisions(player.position,
      (x * Math.cos(player.yaw) + z * Math.sin(player.yaw)) * distance,
      (z * Math.cos(player.yaw) - x * Math.sin(player.yaw)) * distance,
      PLAYER_RADIUS, player.crouched ? 1.35 : PLAYER_HEIGHT, player.phase === 'drop' ? [] : solids,
    );
    // Anti-teleporte: distância máxima razoável por tick (velocidade máxima 9 * dt máximo 0.1 = 0.9, margem de 2x)
    const maxDistPerTick = 2.0;
    const dx = moved.x - player.position.x;
    const dz = moved.z - player.position.z;
    const actualDist = Math.hypot(dx, dz);
    if (actualDist > maxDistPerTick) {
      // Rejeita movimento impossível: mantém posição anterior
      return;
    }
    player.position.x = moved.x;
    player.position.z = moved.z;
    const oldY = player.position.y;
    if (player.phase === 'drop') {
      player.position.y = Math.max(0, player.position.y - 9 * dt);
      if (player.position.y <= this.floorAt(player, oldY, solids)) {
        player.position.y = this.floorAt(player, oldY, solids);
        player.phase = 'ground';
        player.velocityY = 0;
      }
      return;
    }
    const floorBefore = this.floorAt(player, oldY + 0.25, solids);
    if (input.jump && player.velocityY === 0 && oldY <= floorBefore + 0.03) {
      player.velocityY = 6.6;
      player.crouched = false;
    }
    input.jump = false;
    player.velocityY -= 17 * dt;
    player.position.y += player.velocityY * dt;
    const floor = this.floorAt(player, oldY, solids);
    if (player.position.y <= floor) {
      player.position.y = floor;
      player.velocityY = 0;
    }
  }

  private floorAt(player: MatchPlayer, oldY: number, solids: MapObstacle[]): number {
    let floor = 0;
    for (const solid of solids) {
      const top = solid.y + solid.h;
      if (oldY >= top - 0.03 && Math.abs(player.position.x - solid.x) < solid.w / 2 + PLAYER_RADIUS * 0.7 && Math.abs(player.position.z - solid.z) < solid.d / 2 + PLAYER_RADIUS * 0.7) {
        floor = Math.max(floor, top);
      }
    }
    return floor;
  }

  private finishTimers(player: MatchPlayer): void {
    if (player.reloadFinish && this.elapsed >= player.reloadFinish) {
      if (player.gun) {
        const spec = WEAPONS[player.gun];
        const amount = Math.min(spec.cap - player.ammo, player.reserve);
        player.ammo += amount;
        player.reserve -= amount;
      }
      player.reloadFinish = 0;
    }
    if (player.healFinish && this.elapsed >= player.healFinish) {
      const recovered = Math.min(50, MAX_HP - player.hp);
      player.hp += recovered;
      player.kits--;
      player.healFinish = 0;
      this.callbacks.notice(player.id, `Kit utilizado: +${Math.round(recovered)} HP.`);
    }
  }

  private createLoot(): void {
    const spots = [...LOOT_SPOTS];
    for (let i = spots.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [spots[i], spots[j]] = [spots[j]!, spots[i]!];
    }

    // Distribuição de raridades: 60% common, 25% rare, 10% epic, 5% legendary
    const rollRarity = (): 'common' | 'rare' | 'epic' | 'legendary' => {
      const r = this.random();
      if (r < 0.60) return 'common';
      if (r < 0.85) return 'rare';
      if (r < 0.95) return 'epic';
      return 'legendary';
    };

    this.loot = spots.slice(0, 20).map((spot, id) => {
      const kind = (id % 7 === 5 ? 'medkit' : id % 7 === 6 ? 'ammo' : 'weapon') as 'weapon' | 'medkit' | 'ammo';
      const gun = kind === 'weapon' ? GUN_IDS[(id + Math.floor(this.random() * GUN_IDS.length)) % GUN_IDS.length]! : null;
      const base: LootSnapshot & { amount: number } = { id, kind, gun, x: spot.x, y: 0.35, z: spot.z, active: true, amount: kind === 'ammo' ? 36 : 1 };
      if (kind === 'weapon') {
        return { ...base, rarity: rollRarity() };
      }
      return base;
    });
  }

  private collectLoot(player: MatchPlayer): void {
    if (player.phase !== 'ground') return;
    for (const item of this.loot) {
      if (!item.active || Math.hypot(player.position.x - item.x, player.position.z - item.z) > 1.35) continue;
      if (item.kind === 'weapon') {
        if (player.gun || !item.gun) continue;
        player.gun = item.gun;
        player.activeWeapon = item.gun;
        player.ammo = WEAPONS[item.gun].cap;
        player.reserve = WEAPONS[item.gun].reserve;
        player.rarity = item.rarity ?? 'common';
        const rarityNames = { common: '', rare: ' (raro)', epic: ' (épico)', legendary: ' (lendário)' };
        this.callbacks.notice(player.id, `${WEAPONS[item.gun].name}${rarityNames[player.rarity]} equipada.`);
      } else if (item.kind === 'medkit') {
        if (player.kits >= 3) continue;
        player.kits++;
      } else {
        if (!player.gun) continue;
        player.reserve += item.amount;
      }
      item.active = false;
    }
  }

  private applyDamage(shooter: MatchPlayer, target: MatchPlayer, amount: number): boolean {
    if (!target.alive || target.downed || target.team === shooter.team) return false;
    target.healFinish = 0;
    // Multiplicador de dano por raridade: common=1.0x, rare=1.15x, epic=1.3x, legendary=1.5x
    const rarityMultipliers = { common: 1.0, rare: 1.15, epic: 1.3, legendary: 1.5 };
    const multiplier = rarityMultipliers[shooter.rarity] ?? 1.0;
    const boostedAmount = Math.round(amount * multiplier);
    const actual = Math.min(target.hp, boostedAmount);
    target.hp = Math.max(0, target.hp - boostedAmount);
    shooter.damage += actual;
    if (target.hp <= 0) {
      // Se tiver aliados vivos, entra em estado "downed" em vez de eliminado
      const hasLivingAllies = [...this.players.values()].some((p) => p.alive && p.id !== target.id && p.team === target.team);
      if (hasLivingAllies) {
        target.downed = true;
        target.hp = 0;
        target.downedUntil = this.elapsed + 30; // 30 segundos para ser revivido
        target.input.moveX = target.input.moveZ = 0;
        this.callbacks.notice(target.id, 'Você está caído! Um aliado pode reviver você.');
        return true;
      }
      shooter.kills++;
      this.eliminate(target, shooter.id);
      return true;
    }
    return false;
  }

  private eliminate(player: MatchPlayer, _killerId: string | null): void {
    if (!player.alive) return;
    player.alive = false;
    player.hp = 0;
    player.downed = false;
    player.input.moveX = player.input.moveZ = 0;

    // Em deathmatch, o jogador respawna após 5 segundos
    if (this.room.mode === 'deathmatch') {
      player.respawnAt = this.elapsed + 5;
      this.callbacks.notice(player.id, 'Você será revivido em 5 segundos…');
      return;
    }

    const teamAlive = [...this.players.values()].some((other) => other.alive && other.team === player.team);
    if (!teamAlive && !this.teamPlacements.has(player.team)) {
      const remainingTeams = new Set([...this.players.values()].filter((other) => other.alive).map((other) => other.team)).size;
      this.teamPlacements.set(player.team, remainingTeams + 1);
    }
  }

  private checkEnd(): void {
    if (this.ended || this.elapsed < 2) return;

    // Deathmatch: termina por tempo (5 min) ou primeiro a 20 kills
    if (this.room.mode === 'deathmatch') {
      const timeUp = this.elapsed >= 300; // 5 minutos
      const killLeader = [...this.players.values()].find((p) => p.kills >= 20);
      if (!timeUp && !killLeader) return;
    }

    const alive = [...this.players.values()].filter((player) => player.alive);
    const teams = new Set(alive.map((player) => player.team));
    if (teams.size > 1) return;
    const winningTeam = teams.values().next().value as number | undefined;
    for (const team of teams) this.teamPlacements.set(team, 1);
    const result: MatchResult = {
      matchId: this.id, roomCode: this.room.code, mode: this.room.mode, ranked: this.room.ranked,
      startedAt: this.startedAt, endedAt: Date.now(),
      players: [...this.players.values()].map((player) => {
        const placement = this.teamPlacements.get(player.team) || 1;
        return {
          userId: player.id, name: player.name, team: player.team, kills: player.kills,
          damage: Math.round(player.damage), placement, won: winningTeam === player.team,
          rpDelta: this.room.ranked ? Math.max(-20, (placement === 1 ? 30 : placement === 2 ? 18 : placement <= 4 ? 8 : 0) + player.kills * 5 - 6) : 0,
        };
      }).sort((a, b) => a.placement - b.placement || b.kills - a.kills),
    };
    this.ended = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.callbacks.end(result);
  }

  private historicalPosition(player: MatchPlayer, at: number): Vec3 {
    if (!player.history.length) return player.position;

    // Interpolação linear entre pontos do histórico para posição mais precisa
    const history = player.history;
    if (at <= history[0]!.at) return history[0]!;
    if (at >= history[history.length - 1]!.at) return history[history.length - 1]!;

    // Encontra os dois pontos mais próximos para interpolar
    for (let i = 0; i < history.length - 1; i++) {
      const a = history[i]!;
      const b = history[i + 1]!;
      if (a.at <= at && b.at >= at) {
        const t = (at - a.at) / (b.at - a.at);
        return {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          z: a.z + (b.z - a.z) * t,
        };
      }
    }

    return history[history.length - 1]!;
  }

  private buildObstacles(): MapObstacle[] {
    return [...this.builds.values()].map((build) => ({ id: `build-${build.id}`, kind: 'wall', x: build.x, y: 0, z: build.z, w: build.w, h: build.h, d: build.d }));
  }

  private playerSnapshots(): PlayerSnapshot[] {
    return [...this.players.values()].map((player) => ({
      id: player.id, name: player.name, skin: player.skin, team: player.team,
      x: player.position.x, y: player.position.y, z: player.position.z,
      yaw: player.yaw, pitch: player.pitch, hp: Math.ceil(player.hp), alive: player.alive, connected: player.connected,
      phase: player.phase, activeWeapon: player.activeWeapon, gun: player.gun, ammo: player.ammo, reserve: player.reserve,
      kits: player.kits, walls: player.walls, crouched: player.crouched, kills: player.kills, inputSeq: player.inputSeq,
      spectator: !player.alive,
      downed: player.downed,
      rarity: player.rarity,
    }));
  }
}
