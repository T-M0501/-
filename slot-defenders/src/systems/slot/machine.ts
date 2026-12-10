// めぐり釜の内部状態：小役とボーナスの抽選（重複当選）、モード（通常・高確・超高確）、
// ステージ、前兆、天井（安全弁）、ボーナス中の回転数。Phaserに依存しない。
import type { Rng } from '../rng';
import type { BonusType } from './slot';

export type Mode = 'normal' | 'high' | 'super';
export const MODES: readonly Mode[] = ['normal', 'high', 'super'];

export interface LotteryConfig {
  denominator: number;
  /** 小役の当選の重み（denominator分の）。normal は通常時（モードで変わらない）、bonusGame はボーナス中 */
  smallRoles: { normal: Record<string, number>; bonusGame: Record<string, number> };
  /** モードと小役ごとの、同時にボーナスが当たる確率 [BIG, REG]。none は小役なし */
  bonusChance: Record<Mode, Record<string, [number, number]>>;
  /** レア役を引いたときのモード昇格の確率 */
  modeUp: Record<Mode, Record<string, Partial<Record<Mode, number>>>>;
  /** レア役以外の回転ごとの転落 */
  modeDown: Partial<Record<Mode, { to: Mode; chance: number }>>;
  /**
   * 決まった回転数で下のモードへ戻る（あれば modeDown の代わりに使う）。
   * 階層を移っても数は続く（スロットの状態は階層と関係なく持ち越す）
   */
  modeGames?: Partial<Record<Mode, { to: Mode; games: number }>>;
  /** ボーナス後のモード（重み） */
  afterBonusMode: Partial<Record<Mode, number>>;
  /** true なら、ボーナスの前のモードと残り回転を保つ（afterBonusMode はそれより上がるときだけ使う） */
  keepModeThroughBonus?: boolean;
  ceilingSpins: number;
  ceilingBonus: BonusType;
  notice: {
    /** 当たった回に即告知する確率。残りは前兆を経て告知 */
    immediateChance: number;
    preludeSpins: [number, number];
    /** レア役でハズレたときに、ガセの前兆に入る確率 */
    fakePreludeChance: Record<Mode, number>;
  };
  stageWeights: Record<Mode, Record<string, number>>;
}

export interface BonusDef {
  spins: number;
  coinMult: number;
}

export type MachineEvent =
  | { type: 'flag'; bonus: BonusType; withRole: string | null }
  | { type: 'mode'; from: Mode; to: Mode }
  | { type: 'stage'; stage: string }
  | { type: 'preludeStart' }
  | { type: 'preludeFail' }
  | { type: 'notice'; ceiling: boolean }
  | { type: 'bonusStart'; bonus: BonusType }
  | { type: 'bonusEnd'; bonus: BonusType };

export interface SpinPlan {
  /** この回転で当たっている小役（なければ null） */
  small: string | null;
  /** リール制御が揃えにいく役のID（小役が優先。なければ持ち越し中のボーナス） */
  target: string | null;
  events: MachineEvent[];
}

/** 前兆中のステージ */
export const PRELUDE_STAGE = 'prelude';

export function weightedPick(rng: Rng, weights: Record<string, number>): string {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let x = rng.next() * total;
  for (const [k, w] of entries) {
    x -= w;
    if (x < 0) return k;
  }
  return entries[entries.length - 1][0];
}

/** レア役の重みだけを mult 倍にした表（ハズレが減る） */
export function scaleRare(table: Record<string, number>, rare: ReadonlySet<string>, mult: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, w] of Object.entries(table)) out[id] = rare.has(id) ? Math.round(w * mult) : w;
  return out;
}

/** 小役の抽選。重みの合計が denominator に満たない分はハズレ（null） */
export function drawSmall(rng: Rng, table: Record<string, number>, denominator: number): string | null {
  let x = Math.floor(rng.next() * denominator);
  for (const [k, w] of Object.entries(table)) {
    x -= w;
    if (x < 0) return k;
  }
  return null;
}

/** 保存しておく内部状態（モード、持ち越しのボーナス、告知、前兆、天井までの回転、ボーナスの残り） */
export interface MachineState {
  mode: Mode;
  stage: string;
  carried: BonusType | null;
  noticed: boolean;
  preludeLeft: number;
  preludeReal: boolean;
  pendingNotice: boolean;
  gamesSinceBonus: number;
  bonusGame: { type: BonusType; spinsLeft: number } | null;
  /** 今のモードの残り回転（modeGames）。古いセーブには無い */
  modeLeft?: number;
}

export class SlotMachine {
  mode: Mode = 'normal';
  stage: string;
  /** 当たっていて、まだ揃っていないボーナス（持ち越し） */
  carried: BonusType | null = null;
  /** 当たりを告知したか（オートはこの後だけボーナス図柄を狙う） */
  noticed = false;
  /** 前兆の残り回転。0なら前兆なし */
  preludeLeft = 0;
  private preludeReal = false;
  private pendingNotice = false;
  /** この回の終わりに告知する（即告知の回） */
  get noticePending(): boolean {
    return this.pendingNotice;
  }
  /** 最後のボーナスからの回転数（天井用。ボーナス中は数えない） */
  gamesSinceBonus = 0;
  bonusGame: { type: BonusType; spinsLeft: number } | null = null;
  /** 今のモードの残り回転（modeGames を使うとき） */
  modeLeft = 0;

  constructor(
    private readonly cfg: LotteryConfig,
    private readonly bonusDefs: Record<BonusType, BonusDef>,
    private readonly rareRoles: ReadonlySet<string>,
    /** 役ID（big / reg）→ ボーナスの種類 */
    private readonly bonusRoleId: Record<BonusType, string>,
  ) {
    this.stage = Object.keys(cfg.stageWeights.normal)[0];
  }

  /** セーブ用に、今の内部状態を取り出す */
  snapshot(): MachineState {
    return {
      mode: this.mode,
      stage: this.stage,
      carried: this.carried,
      noticed: this.noticed,
      preludeLeft: this.preludeLeft,
      preludeReal: this.preludeReal,
      pendingNotice: this.pendingNotice,
      gamesSinceBonus: this.gamesSinceBonus,
      bonusGame: this.bonusGame ? { ...this.bonusGame } : null,
      modeLeft: this.modeLeft,
    };
  }

  /** セーブから内部状態を戻す */
  restore(s: MachineState): void {
    this.mode = s.mode;
    this.stage = s.stage;
    this.carried = s.carried;
    this.noticed = s.noticed;
    this.preludeLeft = s.preludeLeft;
    this.preludeReal = s.preludeReal;
    this.pendingNotice = s.pendingNotice;
    this.gamesSinceBonus = s.gamesSinceBonus;
    this.bonusGame = s.bonusGame ? { ...s.bonusGame } : null;
    this.modeLeft = s.modeLeft ?? this.cfg.modeGames?.[this.mode]?.games ?? 0;
  }

  /** モードを変え、決まった回転数を数え直す */
  private enterMode(m: Mode): void {
    this.mode = m;
    this.modeLeft = this.cfg.modeGames?.[m]?.games ?? 0;
  }

  get inBonus(): boolean {
    return this.bonusGame !== null;
  }

  /** rareMult：レア役の確率を何倍にするか（倍掛け）。増えた分はハズレから取る */
  beginSpin(rng: Rng, rareMult = 1): SpinPlan {
    const cfg = this.cfg;
    const events: MachineEvent[] = [];
    if (this.bonusGame) {
      const small = drawSmall(rng, cfg.smallRoles.bonusGame, cfg.denominator);
      return { small, target: small, events };
    }

    this.gamesSinceBonus++;
    const table = rareMult === 1 ? cfg.smallRoles.normal : scaleRare(cfg.smallRoles.normal, this.rareRoles, rareMult);
    const small = drawSmall(rng, table, cfg.denominator);
    const rare = small !== null && this.rareRoles.has(small);

    // ボーナスの抽選（小役との重複当選を含む）。持ち越し中は抽選しない
    if (this.carried === null) {
      if (this.gamesSinceBonus >= cfg.ceilingSpins) {
        this.carried = cfg.ceilingBonus;
        this.noticed = true;
        this.preludeLeft = 0;
        events.push({ type: 'flag', bonus: this.carried, withRole: small });
        events.push({ type: 'notice', ceiling: true });
      } else {
        const [pBig, pReg] = cfg.bonusChance[this.mode][small ?? 'none'] ?? [0, 0];
        const x = rng.next();
        const won: BonusType | null = x < pBig ? 'big' : x < pBig + pReg ? 'reg' : null;
        if (won) {
          this.carried = won;
          events.push({ type: 'flag', bonus: won, withRole: small });
          if (rng.chance(cfg.notice.immediateChance)) {
            this.pendingNotice = true;
            this.preludeLeft = 0;
          } else {
            // ガセの前兆の途中でも、本物の前兆に切り替える
            const [a, b] = cfg.notice.preludeSpins;
            if (this.preludeLeft === 0) events.push({ type: 'preludeStart' });
            this.preludeLeft = rng.int(a, b);
            this.preludeReal = true;
          }
        }
      }
    }

    // モードの昇格（レア役）と転落（それ以外）
    const before = this.mode;
    if (rare) {
      const ups = cfg.modeUp[this.mode][small] ?? {};
      const x = rng.next();
      let acc = 0;
      // 上のモードから順に判定する
      for (const m of [...MODES].reverse()) {
        const p = ups[m] ?? 0;
        acc += p;
        if (p > 0 && x < acc) {
          this.enterMode(m);
          break;
        }
      }
    }
    if (this.mode === before) {
      const fixed = cfg.modeGames?.[this.mode];
      if (fixed) {
        // 決まった回転数を使い切ったら、下のモードへ
        this.modeLeft--;
        if (this.modeLeft <= 0) this.enterMode(fixed.to);
      } else if (!rare) {
        const down = cfg.modeDown[this.mode];
        if (down && rng.chance(down.chance)) this.mode = down.to;
      }
    }
    if (this.mode !== before) events.push({ type: 'mode', from: before, to: this.mode });

    // レア役でハズレたとき、ときどきガセの前兆
    if (rare && this.carried === null && this.preludeLeft === 0 && rng.chance(cfg.notice.fakePreludeChance[this.mode])) {
      const [a, b] = cfg.notice.preludeSpins;
      this.preludeLeft = rng.int(a, b);
      this.preludeReal = false;
      events.push({ type: 'preludeStart' });
    }

    // ステージ：前兆中は前兆ステージ。それ以外はレア役やモードの変化で選び直す（モードを匂わせる）
    if (this.preludeLeft > 0) this.setStage(PRELUDE_STAGE, events);
    else if (rare || this.mode !== before) this.setStage(weightedPick(rng, cfg.stageWeights[this.mode]), events);

    const target = small ?? (this.carried ? this.bonusRoleId[this.carried] : null);
    return { small, target, events };
  }

  /** リールが全部止まった後。揃ったボーナスを渡す */
  endSpin(rng: Rng, aligned: BonusType | null): MachineEvent[] {
    const events: MachineEvent[] = [];
    if (this.bonusGame) {
      this.bonusGame.spinsLeft--;
      if (this.bonusGame.spinsLeft <= 0) {
        const type = this.bonusGame.type;
        this.bonusGame = null;
        const drawn = weightedPick(rng, this.cfg.afterBonusMode) as Mode;
        const order: Mode[] = ['normal', 'high', 'super'];
        if (!this.cfg.keepModeThroughBonus || order.indexOf(drawn) > order.indexOf(this.mode)) this.enterMode(drawn);
        events.push({ type: 'bonusEnd', bonus: type });
        this.setStage(weightedPick(rng, this.cfg.stageWeights[this.mode]), events);
      }
      return events;
    }

    if (aligned && aligned === this.carried) {
      this.bonusGame = { type: aligned, spinsLeft: this.bonusDefs[aligned].spins };
      this.carried = null;
      this.noticed = false;
      this.pendingNotice = false;
      this.preludeLeft = 0;
      this.gamesSinceBonus = 0;
      events.push({ type: 'bonusStart', bonus: aligned });
      this.setStage(aligned, events);
      return events;
    }

    if (this.pendingNotice) {
      this.pendingNotice = false;
      this.noticed = true;
      events.push({ type: 'notice', ceiling: false });
    }
    if (this.preludeLeft > 0) {
      this.preludeLeft--;
      if (this.preludeLeft === 0) {
        if (this.preludeReal && this.carried) {
          this.noticed = true;
          events.push({ type: 'notice', ceiling: false });
        } else {
          events.push({ type: 'preludeFail' });
          this.setStage(weightedPick(rng, this.cfg.stageWeights[this.mode]), events);
        }
      }
    }
    return events;
  }

  private setStage(stage: string, events: MachineEvent[]): void {
    if (stage === this.stage) return;
    this.stage = stage;
    events.push({ type: 'stage', stage });
  }
}
