/**
 * Canvas rendering: generated pixel sprites + the animated battle stage.
 *
 * Sprites are 8x8 mirrored patterns derived from an FNV-1a hash of the
 * creature's sprite seed, colored by elemental type - no image uploads.
 */

import type { BattleConfig, BattleEvent, Side, TurnRecord } from '../../shared/types';
import { TYPE_COLORS } from '../../shared/constants';
import { fnv1a32 } from '../../shared/fnv';

// ---------------------------------------------------------------------------
// Sprite generation
// ---------------------------------------------------------------------------

function shade(hex: string, factor: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * factor)));
  const r = ch((n >> 16) & 255), g = ch((n >> 8) & 255), b = ch(n & 255);
  return `rgb(${r},${g},${b})`;
}

/** Deterministic 8x8 mirrored pixel sprite for a seed string. */
export function makeSprite(seed: string, typeId: number, scale = 8): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 8 * scale;
  const ctx = canvas.getContext('2d')!;
  const base = TYPE_COLORS[typeId] ?? TYPE_COLORS[0];
  const colors = [shade(base, 1), shade(base, 0.65), shade(base, 1.45)];

  let h = fnv1a32(seed);
  const nextBits = () => {
    h = (Math.imul(h, 0x01000193) ^ 0x9e3779b9) >>> 0;
    return h;
  };

  for (let y = 0; y < 8; y++) {
    const bits = nextBits();
    for (let x = 0; x < 4; x++) {
      const cell = (bits >>> (x * 4)) & 0xf;
      if (cell < 7) continue; // ~44% fill
      ctx.fillStyle = colors[cell % 3];
      ctx.fillRect(x * scale, y * scale, scale, scale);
      ctx.fillRect((7 - x) * scale, y * scale, scale, scale); // mirror
    }
  }
  return canvas;
}

// ---------------------------------------------------------------------------
// Battle stage
// ---------------------------------------------------------------------------

interface FighterView {
  name: string;
  level: number;
  sprite: HTMLCanvasElement;
  hp: number; // displayed hp (animated)
  maxHp: number;
  offsetX: number;
  offsetY: number;
  flash: number; // 0..1 white flash
  alpha: number;
}

interface Fx {
  kind: 'pulse' | 'heal' | 'cloud' | 'spark';
  side: Side;
  t: number; // 0..1 progress
}

const EVENT_MS = 550;

export class BattleStage {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private fighters: Record<Side, FighterView>;
  private fx: Fx[] = [];
  private queue: Array<{ event: BattleEvent; label: string }> = [];
  private busyUntil = 0;
  private raf = 0;
  private banner = '';
  onLog: (html: string) => void = () => {};

  constructor(config: BattleConfig, maxHpA: number, maxHpB: number) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'battle-canvas';
    this.canvas.width = 640;
    this.canvas.height = 320;
    this.ctx = this.canvas.getContext('2d')!;
    const a = config.creature_a;
    const b = config.creature_b;
    this.fighters = {
      A: {
        name: a.nickname, level: a.level,
        sprite: makeSprite(a.sprite_ref || a.creature_id, a.type_id, 10),
        hp: maxHpA, maxHp: maxHpA, offsetX: 0, offsetY: 0, flash: 0, alpha: 1,
      },
      B: {
        name: b.nickname, level: b.level,
        sprite: makeSprite(b.sprite_ref || b.creature_id, b.type_id, 10),
        hp: maxHpB, maxHp: maxHpB, offsetX: 0, offsetY: 0, flash: 0, alpha: 1,
      },
    };
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
  }

  /** Queue a resolved turn's events for sequential animation. */
  playTurn(turn: TurnRecord, moveNames: Record<string, string>): void {
    this.onLog(`<span class="turn-head">— Turn ${turn.turn_number} —</span>`);
    for (const event of turn.events) {
      this.queue.push({ event, label: this.describe(event, moveNames) });
    }
  }

  /** Resolves once every queued event has been animated. */
  whenIdle(): Promise<void> {
    return new Promise((resolve) => {
      const check = () => {
        if (this.queue.length === 0 && performance.now() >= this.busyUntil) resolve();
        else setTimeout(check, 60);
      };
      check();
    });
  }

  private name(side: Side): string {
    return this.fighters[side].name;
  }

  private describe(e: BattleEvent, moveNames: Record<string, string>): string {
    const mv = (id?: string) => (id ? moveNames[id] ?? id : '');
    switch (e.type) {
      case 'MOVE_USED': return `${this.name(e.side)} used <b>${mv(e.move_id)}</b>`;
      case 'MOVE_MISSED': return `${this.name(e.side)}'s ${mv(e.move_id)} missed!`;
      case 'DAMAGE_DEALT': return `<span class="dmg">${this.name(e.target!)} took ${e.amount} damage</span>`;
      case 'HEAL_APPLIED': return `<span class="heal">${this.name(e.side)} recovered ${e.amount} HP</span>`;
      case 'BUFF_APPLIED': return `${this.name(e.side)}'s ${e.stat} rose!`;
      case 'DEBUFF_APPLIED': return `${this.name(e.target!)}'s ${e.stat} fell!`;
      case 'CREATURE_FAINTED': return `<b>${this.name(e.side)} fainted!</b>`;
      case 'BATTLE_ENDED':
        return e.winner ? `<b>${this.name(e.winner)} wins the battle!</b>` : '<b>The battle ends in a draw.</b>';
    }
  }

  private startEvent(item: { event: BattleEvent; label: string }): void {
    const e = item.event;
    this.onLog(item.label);
    const f = (s: Side) => this.fighters[s];
    switch (e.type) {
      case 'MOVE_USED':
        f(e.side).offsetX = e.side === 'A' ? 18 : -18; // lunge toward opponent
        break;
      case 'DAMAGE_DEALT': {
        const t = f(e.target!);
        t.flash = 1;
        t.offsetX = e.target === 'A' ? -12 : 12;
        t.hp = Math.max(0, t.hp - (e.amount ?? 0));
        this.fx.push({ kind: 'spark', side: e.target!, t: 0 });
        break;
      }
      case 'HEAL_APPLIED':
        f(e.side).hp = Math.min(f(e.side).maxHp, f(e.side).hp + (e.amount ?? 0));
        this.fx.push({ kind: 'heal', side: e.side, t: 0 });
        break;
      case 'BUFF_APPLIED':
        this.fx.push({ kind: 'pulse', side: e.side, t: 0 });
        break;
      case 'DEBUFF_APPLIED':
        this.fx.push({ kind: 'cloud', side: e.target ?? e.side, t: 0 });
        break;
      case 'CREATURE_FAINTED':
        f(e.side).alpha = 0.999; // triggers fade in loop
        break;
      case 'BATTLE_ENDED':
        this.banner = e.winner ? `${this.name(e.winner)} WINS!` : 'DRAW';
        break;
    }
    this.busyUntil = performance.now() + EVENT_MS;
  }

  private loop(now: number): void {
    // advance queue
    if (this.queue.length > 0 && now >= this.busyUntil) {
      this.startEvent(this.queue.shift()!);
    }
    // decay animations
    for (const side of ['A', 'B'] as Side[]) {
      const f = this.fighters[side];
      f.offsetX *= 0.86;
      f.flash *= 0.88;
      if (f.alpha < 1 && f.alpha > 0.05) f.alpha *= 0.92;
    }
    this.fx = this.fx.filter((fx) => (fx.t += 0.03) < 1);
    this.draw();
    this.raf = requestAnimationFrame(this.loop);
  }

  private draw(): void {
    const { ctx, canvas } = this;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // platforms
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.ellipse(150, 265, 95, 22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(490, 150, 95, 22, 0, 0, Math.PI * 2);
    ctx.fill();

    this.drawFighter('A', 150 - 40, 265 - 88);
    this.drawFighter('B', 490 - 40, 150 - 88);
    this.drawHpPanel('B', 24, 24); // opponent panel top-left
    this.drawHpPanel('A', 640 - 24 - 220, 320 - 24 - 52); // yours bottom-right

    for (const fx of this.fx) this.drawFx(fx);

    if (this.banner) {
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(0, 130, canvas.width, 60);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 26px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText(this.banner, canvas.width / 2, 168);
      ctx.textAlign = 'left';
    }
  }

  private fighterPos(side: Side): { x: number; y: number } {
    return side === 'A' ? { x: 150 - 40, y: 265 - 88 } : { x: 490 - 40, y: 150 - 88 };
  }

  private drawFighter(side: Side, x: number, y: number): void {
    const f = this.fighters[side];
    if (f.alpha <= 0.05) return;
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = f.alpha;
    ctx.translate(x + f.offsetX, y + f.offsetY);
    ctx.drawImage(f.sprite, 0, 0);
    if (f.flash > 0.05) {
      ctx.globalAlpha = f.flash * f.alpha;
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, f.sprite.width, f.sprite.height);
    }
    ctx.restore();
  }

  private drawHpPanel(side: Side, x: number, y: number): void {
    const f = this.fighters[side];
    const { ctx } = this;
    ctx.fillStyle = 'rgba(10,12,20,0.75)';
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.beginPath();
    ctx.roundRect(x, y, 220, 52, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#e6e9f2';
    ctx.font = 'bold 13px system-ui';
    ctx.fillText(f.name, x + 10, y + 18);
    ctx.fillStyle = '#8b93ab';
    ctx.font = '11px system-ui';
    ctx.textAlign = 'right';
    ctx.fillText(`Lv ${f.level}`, x + 210, y + 18);
    ctx.textAlign = 'left';

    const frac = Math.max(0, f.hp / f.maxHp);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x + 10, y + 26, 200, 8);
    ctx.fillStyle = frac > 0.5 ? '#5fbf6a' : frac > 0.2 ? '#e2c94f' : '#e2554f';
    ctx.fillRect(x + 10, y + 26, Math.round(200 * frac), 8);
    ctx.fillStyle = '#8b93ab';
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillText(`${f.hp}/${f.maxHp}`, x + 10, y + 46);
  }

  private drawFx(fx: Fx): void {
    const { ctx } = this;
    const pos = this.fighterPos(fx.side);
    const cx = pos.x + 40, cy = pos.y + 40;
    ctx.save();
    ctx.globalAlpha = 1 - fx.t;
    switch (fx.kind) {
      case 'spark':
        ctx.strokeStyle = '#ffd75e';
        ctx.lineWidth = 2;
        for (let i = 0; i < 6; i++) {
          const angle = (Math.PI * 2 * i) / 6 + fx.t * 2;
          const r1 = 20 + fx.t * 30, r2 = r1 + 12;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
          ctx.lineTo(cx + Math.cos(angle) * r2, cy + Math.sin(angle) * r2);
          ctx.stroke();
        }
        break;
      case 'pulse':
        ctx.strokeStyle = '#6ea8fe';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, 20 + fx.t * 40, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case 'heal':
        ctx.fillStyle = '#5fbf6a';
        for (let i = 0; i < 5; i++) {
          const px = cx - 30 + i * 15;
          const py = cy + 30 - fx.t * 70 - (i % 2) * 12;
          ctx.fillRect(px, py, 4, 12);
          ctx.fillRect(px - 4, py + 4, 12, 4);
        }
        break;
      case 'cloud':
        ctx.fillStyle = 'rgba(160,110,220,0.7)';
        for (let i = 0; i < 4; i++) {
          ctx.beginPath();
          ctx.arc(cx - 24 + i * 16, cy + 20 - fx.t * 20, 10 + (i % 2) * 5, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
    }
    ctx.restore();
  }
}
