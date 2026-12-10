import Phaser from 'phaser';
import battleData from '../../data/battle.json';
import bossData from '../../data/bosses.json';
import dialogueData from '../../data/dialogue.json';
import enemyData from '../../data/enemies.json';
import layout from '../../data/layout.json';
import presentationData from '../../data/presentations.json';
import slotData from '../../data/slot.json';
import symbolData from '../../data/symbols.json';
import unitData from '../../data/units.json';
import upgradeData from '../../data/upgrades.json';
import rarityData from '../../data/rarity.json';
import { rankFor, type RarityConfig } from '../systems/rarity/rarity';
import metaData from '../../data/meta.json';
import idleData from '../../data/idle.json';
import {
  Battle,
  bossTypeForFloor,
  type BattleConfig,
  type BattleEvent,
  type BossConfig,
  type BossType,
  type EnemyDef,
  type UnitDef,
} from '../systems/battle/battle';
import { type DialogueBook } from '../systems/dialogue/dialogue';
import {
  canRebirthManually,
  ceilingFor,
  combineModifiers,
  gemsFor,
  metaModifiers,
  startFloorFor,
  type MetaConfig,
  type MetaModifiers,
  type RunSummary,
} from '../systems/meta/meta';
import { createRng, type Rng } from '../systems/rng';
import { aimPress, chooseStop, fixedStop } from '../systems/slot/control';
import { pickPreview, type PreviewColor, type PreviewConfig } from '../systems/slot/preview';
import { pickEffect, situationOf, type EffectDef, type PresentationConfig } from '../systems/slot/presentation';
import { SlotMachine, type BonusDef, type LotteryConfig, type MachineEvent, type SpinPlan } from '../systems/slot/machine';
import {
  evaluate,
  gridFromStops,
  randomStops,
  type BonusType,
  type SlotConfig,
  type SpinResult,
  type SymbolDef,
} from '../systems/slot/slot';
import { buy, canBuy, computeModifiers, type Modifiers, type UpgradeDef, type UpgradeLevels } from '../systems/upgrade/upgrades';
import { BattleView, type AttackConfig } from '../ui/BattleView';
import { FieldView, type FieldFx } from '../ui/FieldView';
import { DialogueBox } from '../ui/DialogueBox';
import { UpgradePanel } from '../ui/UpgradePanel';
import { ReelView } from '../ui/ReelView';
import { getBook, getMeta, getSettings, persist, setSettings, takeCarry, takeLoadedRun } from './session';
import { clearSave } from '../save/store';
import helpData from '../../data/help.json';
import { MenuOverlay } from '../ui/MenuOverlay';
import { ResultFx } from '../ui/ResultFx';
import { sfx } from '../ui/Sfx';
import { expectedCoinsPerFloor, idleFloor, idleIncome, type IdleConfig } from '../systems/idle/idle';
import type { RunSave } from '../systems/save/save';
import { betCharge, floorCoinScale, type BetCharge, type BetLevel, type SpinCostConfig } from '../systems/slot/spinCost';
import { FONT, FONT_DISPLAY } from '../ui/font';
import { LeverSwitch, PlateButton, SpinButton, type SteamTheme } from '../ui/SteamUi';

const config = slotData as unknown as SlotConfig;
const lotteryCfg = slotData.lottery as unknown as LotteryConfig;
const bonusDefs = slotData.bonus as Record<BonusType, BonusDef>;
const spinCostCfg = slotData.spinCost as SpinCostConfig & { retryMs: number; autoMaxShare: number; autoAlwaysPrice: number };
const bets = slotData.bets as BetLevel[];
const steamTheme = layout.steamUi as SteamTheme;
const roleById = new Map(config.roles.map((r) => [r.id, r]));
const rareRoles = new Set(config.roles.filter((r) => r.rare).map((r) => r.id));
const presentationCfg = presentationData as unknown as PresentationConfig;
type PreviewLook = PreviewConfig & {
  look: Record<PreviewColor, { color: string; whistles: number }>;
  glowAlpha: number;
  frameWidth: number;
  pulseMs: number;
  whistleGapMs: number;
  pad: number;
};
const previewCfg = presentationData.preview as unknown as PreviewLook;
interface BonusFxLook {
  title: string;
  sub: string;
  color: string;
  stroke: string;
  glow: string;
  rays: string;
  flash: number[];
  shake: number[];
  titleSize: number;
  subSize: number;
  holdMs: number;
  coins: number;
  coinMs: number;
  rayCount: number;
  rayAlpha: number;
}
const bonusFx = layout.bonusFx as unknown as Record<'big' | 'reg', BonusFxLook> & { windowGlowAlpha: number; windowPulseMs: number; frameWidth: number; pad: number; depthOver: number };
const stageDefs = slotData.stages as Record<string, { name: string; image: string | null; tint: string }>;
const symbols = symbolData.symbols as SymbolDef[];
const units = unitData.units as (UnitDef & { displayHeight: number })[];
const enemies = enemyData.enemies as (EnemyDef & { displayHeight: number })[];
const unitById = new Map(units.map((u) => [u.id, u]));
const enemyById = new Map(enemies.map((e) => [e.id, e]));
const upgradeDefs = upgradeData.upgrades as (UpgradeDef & { icon: string })[];
const metaCfg = metaData as MetaConfig;
const idleCfg = idleData as IdleConfig;
const bossCfg = bossData as BossConfig;
const bossById = new Map(bossData.bosses.map((b) => [b.id, b]));
/** 図柄ID → ボスのリールを止める数（歯車など） */
const symbolById = new Map(symbols.map((x) => [x.id, x]));
const bossJamBySymbol = new Map(symbolData.symbols.map((s) => [s.id, (s as { bossJam?: number }).bossJam ?? 0]));

const rarityCfg = rarityData as RarityConfig;
const HUD_DEPTH = layout.battleView.depthHud;

export class PlayScene extends Phaser.Scene {
  private rng!: Rng;
  private reels: ReelView[] = [];
  private battle!: Battle;
  private battleView!: BattleView;
  private field!: FieldView;
  private coins = 0;
  private levels: UpgradeLevels = {};
  private modifiers: Modifiers = computeModifiers(upgradeDefs, {});
  private upgradePanel!: UpgradePanel<UpgradeDef & { icon: string }>;
  private auto = false;
  private spinning = false;
  /** 最後に回し始めた時刻（ウェイト：次に回せるまでの最短の間隔） */
  private lastSpinAt = -Infinity;
  /** ウェイト中にレバーを叩いたとき、ウェイト明けに回す予約 */
  private spinQueued: Phaser.Time.TimerEvent | null = null;
  private autoTimer: Phaser.Time.TimerEvent | null = null;
  private stopTimers: Phaser.Time.TimerEvent[] = [];
  private coinText!: Phaser.GameObjects.Text;
  private floorText!: Phaser.GameObjects.Text;
  private unitText!: Phaser.GameObjects.Text;
  private baseBar!: Phaser.GameObjects.Rectangle;
  private baseText!: Phaser.GameObjects.Text;
  private resultText!: Phaser.GameObjects.Text;
  private bannerText!: Phaser.GameObjects.Text;
  private spinBtn!: SpinButton;
  private autoSw!: LeverSwitch;
  /** 窓の位置（画面座標）。[リール][行] */
  private cellRects: Phaser.Geom.Rectangle[][] = [];
  /** レバーの時点の予告（リール窓の光） */
  private previewGlow: Phaser.GameObjects.Graphics | null = null;
  /** ボーナス中、リール窓のまわりを光らせ続ける */
  private bonusGlow: Phaser.GameObjects.Graphics | null = null;
  /** リールごとの、止まったときに縁を光らせる行（レア役の決まった止まり方） */
  private rareGlow: ({ rows: number[]; symbol: string } | null)[] = [];
  private dialogue!: DialogueBox;
  private book!: DialogueBook;
  private spinCount = 0;
  /** この回転で、自分の指でリールを止めたか（目押し） */
  private manualStop = false;
  /** 戦場にいるボスのID → 種類（倒したときの台詞に使う） */
  private bossIds = new Map<number, BossType>();
  private retryButton!: Phaser.GameObjects.Container;
  /** めぐり釜の内部状態（抽選・モード・ステージ・ボーナス） */
  private machine!: SlotMachine;
  /** この回転の抽選結果 */
  private plan: SpinPlan | null = null;
  /** この回転で止める位置が決まったリール（まだなら null） */
  private decided: (number | null)[] = [];
  private bg!: Phaser.GameObjects.Image;
  private slotInfoText!: Phaser.GameObjects.Text;
  private noticeLamp!: Phaser.GameObjects.Arc;
  private lastReplay = false;
  /** この階層で払って回した回数（値段が上がっていく） */
  private paidSpins = 0;
  /** 選んでいる賭け方（bets の番号。0 が等倍） */
  private bet = 0;
  /** 前の回の賭け方（再始動の次の回は、これを引き継ぐ） */
  private lastBet = 0;
  private betSw!: LeverSwitch;
  /** 開発・確認用：?fx=thunder,cutin のように、回すたびに順に出す演出 */
  private forcedEffects: string[] = [];
  private forcedRoles: string[] = [];
  private forcedPreviews: string[] = [];
  /** 結晶で買った永久強化の効果（転生しても残る） */
  private meta!: MetaModifiers;
  /** この周で到達した最高の階層と、倒したボスの数（転生のときの結晶の計算に使う） */
  private runMaxFloor = 1;
  private runStartFloor = 1;
  private midKills = 0;
  private bigKills = 0;
  /** 転生に向かっている（時計の巻き戻し中） */
  private rebirthing = false;
  private menu!: MenuOverlay;
  private fx!: ResultFx;
  /** メニューを開いて一時停止している */
  private paused = false;
  /** 転生ボタンを1回押した時刻（もう一度押すと転生する） */
  /** ブラウザが裏に回った時刻（戻ったときに放置の収入を出す） */
  private hiddenAt: number | null = null;

  constructor() {
    super('Play');
  }

  create(): void {
    // TODO(仕様未定): セーブを作るときに、シードの扱い（毎回変えるか、保存するか）を決める
    this.rng = createRng(Date.now() >>> 0);
    // 転生してきたときは、朝に持ち越した金貨と永久強化を受け取る
    const metaState = getMeta(this.registry);
    this.meta = metaModifiers(metaCfg, metaState.levels);
    this.coins = slotData.startCoins + takeCarry(this.registry);
    this.levels = {};
    // 起動したときに読んだセーブの、周の途中の状態（開発用の ?floor= があるときは使わない）
    const params0 = new URLSearchParams(location.search);
    const loaded = takeLoadedRun(this.registry);
    const resume = loaded && !params0.get('floor') ? loaded : null;
    if (resume) {
      this.coins = resume.run.coins;
      this.levels = { ...resume.run.levels };
    }
    this.modifiers = this.currentModifiers();
    // シーンを始め直したときに前の周の状態が残らないよう、ここで戻す
    this.auto = false;
    this.spinning = false;
    this.autoTimer = null;
    this.stopTimers = [];
    this.manualStop = false;
    this.decided = [];
    this.rebirthing = false;
    this.midKills = 0;
    this.bigKills = 0;
    this.reels = [];
    this.cellRects = [];
    this.spinCount = 0;
    this.bossIds = new Map();

    const H = layout.gameHeight;
    // 背景はスロット台の列だけに敷く（右は戦場のカメラが写す）
    const bg = this.add.image(layout.machine.columnWidth / 2, H / 2, 'bg');
    this.bg = bg;
    this.fitBg();
    this.machine = new SlotMachine(
      { ...lotteryCfg, ceilingSpins: ceilingFor(metaCfg, lotteryCfg.ceilingSpins, this.meta) },
      bonusDefs,
      rareRoles,
      { big: 'big', reg: 'reg' },
    );
    // セーブから再開したときは、モード・告知・天井までの回転・ボーナスの残りも戻す
    if (resume?.run.slot) this.machine.restore(resume.run.slot);
    this.plan = null;
    this.lastReplay = false;
    this.paidSpins = 0;
    this.bet = 0;
    this.lastBet = 0;

    this.createMachineAndReels();
    this.createHud();
    // 横向きの戦場（専用のカメラで写す。メインのカメラの背景は戦場の下だけに切る）
    this.field = new FieldView(this, layout.field, battleData.field, FONT_DISPLAY, HUD_DEPTH, steamTheme);
    this.applyStage(this.machine.stage);
    if (this.machine.noticed) this.setLamp(true);
    this.createButtons();

    // 開発・確認用：URLに ?floor=5 のように付けると、その階層から始める
    const devFloor = Math.floor(Number(new URLSearchParams(location.search).get('floor')) || 0);
    const metaFloor = startFloorFor(metaState, this.meta, (f) => bossTypeForFloor(bossCfg, f) !== null);
    const startFloor = resume ? resume.run.floor : Math.max(1, devFloor || metaFloor);
    this.runMaxFloor = resume ? resume.run.runMaxFloor : startFloor;
    this.runStartFloor = resume ? resume.run.runStartFloor : startFloor;
    if (resume) {
      this.midKills = resume.run.midKills;
      this.bigKills = resume.run.bigKills;
    }
    // 開発・確認用：?flag=big / ?flag=reg で、ボーナスが当たって告知された状態から始める
    const params = new URLSearchParams(location.search);
    const flag = params.get('flag');
    // 開発・確認用：?fx=thunder,cutin（回すたびに順に演出）、?wall=1（防壁を積んだ状態で始める）
    this.forcedEffects = (params.get('fx') ?? '').split(',').filter((x) => x);
    // 開発・確認用：?role=suika,cherry_weak（回すたびに順にその小役が当たったことにする）
    this.forcedRoles = (params.get('role') ?? '').split(',').filter((x) => roleById.has(x));
    // 開発・確認用：?preview=blue,green,red,gold で、回すたびに順にその予告を出す
    this.forcedPreviews = (params.get('preview') ?? '').split(',').filter((x) => x in previewCfg.look);
    if (flag === 'big' || flag === 'reg') {
      this.machine.carried = flag;
      this.machine.noticed = true;
      this.setLamp(true);
    }
    this.battle = new Battle(battleData as BattleConfig, units, enemies, this.rng, startFloor, bossCfg);
    this.battle.setModifiers(this.modifiers);
    // 毎階層の準備：数回まわしてユニットをそろえてから、敵が来る（強化で回数が増える）
    this.battle.enablePrep(battleData.prep.spins + this.modifiers.prepSpinsBonus);
    this.battle.setMaxTier(this.maxRank);
    if (resume?.run.farming) this.battle.resumeFarming();
    if (params.get('wall')) this.battle.addJunk(battleData.junkWall.junkPerWall);
    this.battleView = new BattleView(this, {
      displayHeight: (side, kind) =>
        kind === 'wall'
          ? layout.battleView.wallDisplayHeight
          : (side === 'ally'
          ? unitById.get(kind)?.displayHeight
          : (enemyById.get(kind)?.displayHeight ?? bossById.get(kind)?.displayHeight)) ?? 80,
      tierScaleStep: layout.battleView.tierScaleStep,
      fontFamily: FONT,
      reelSymbols: symbols.map((x) => x.id),
      bossBarWidth: layout.battleView.bossBarWidth,
      bossReelSize: layout.battleView.bossReelSize,
      wallBarWidth: layout.battleView.wallBarWidth,
      wallSpan: layout.battleView.wallSpan,
      motion: layout.battleView.motion,
      attack: layout.battleView.attack as unknown as AttackConfig,
      rankColor: (rank) => Number(rarityCfg.colors[rank] ?? '0xffffff'),
      topRank: rarityCfg.names.length - 1,
      faceRight: (side, kind) =>
        ((side === 'ally' ? unitById.get(kind) : (enemyById.get(kind) ?? bossById.get(kind))) as { faceRight?: boolean } | undefined)
          ?.faceRight,
    }, this.field);
    // 攻撃の音は、構えのあと打つ瞬間に鳴らす
    this.battleView.onStrike = (style, side) => {
      if (side === 'enemy') sfx.play(style === 'boss' ? 'cannon' : 'enemyHit');
      else sfx.play(style === 'zap' ? 'zap' : style === 'cannon' ? 'cannon' : style === 'gun' ? 'shot' : 'melee');
    };
    this.field.lookAtBase(1500);

    const dl = layout.dialogue;
    this.dialogue = new DialogueBox(this, {
      ...dl,
      ...dialogueData.box,
      fontFamily: FONT,
      depth: HUD_DEPTH + 30,
      speakers: dialogueData.speakers,
    });
    this.book = getBook(this.registry);
    this.createRetryButton();
    this.createMenu();
    this.fx = new ResultFx(this, layout.resultFx, FONT_DISPLAY, HUD_DEPTH + 2, battleData.junkWall.junkPerWall);
    this.fx.setJunk(this.battle.junk);
    // 音：最初のタップで鳴らせるようにし、BGM を始める
    sfx.setVolume(getSettings(this.registry));
    sfx.unlockOn();
    const bonusNow = this.machine.bonusGame?.type ?? null;
    sfx.setBgmMode(bonusNow === 'big' ? 'big' : bonusNow ? 'bonus' : 'normal');
    sfx.startBgm();
    if (bonusNow) this.setBonusGlow(bonusNow);

    this.upgradePanel = new UpgradePanel(
      this,
      upgradeDefs,
      layout.upgradePanel,
      FONT,
      HUD_DEPTH + 20,
      (def) => this.buyUpgrade(def),
      () => this.setPanelOpen(false),
    );

    // シーンを始め直しても、毎フレームの処理が二重にならないよう、終わるときに外す
    this.events.on(Phaser.Scenes.Events.UPDATE, this.tick, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.events.off(Phaser.Scenes.Events.UPDATE, this.tick, this));

    this.say(metaState.rebirths > 0 ? 'rebirthStart' : 'start');
    this.setupSaving();
    // 前に閉じてから今までの、放置の収入
    // 開発・確認用：?away=3600 で、その秒数だけ離れていたことにする
    const away = Number(params.get('away'));
    const awayMs = (resume ? Date.now() - resume.savedAt : 0) + (away > 0 ? away * 1000 : 0);
    if (awayMs > 0) this.time.delayedCall(idleCfg.startBannerDelayMs, () => this.grantIdle(awayMs));
  }

  // ---------- 保存と放置 ----------

  /** 周の途中の状態（セーブ用） */
  private runSave(): RunSave {
    const b = this.battle;
    return {
      floor: b.floor,
      farming: b.farming,
      coins: this.coins,
      levels: { ...this.levels },
      runMaxFloor: this.runMaxFloor,
      runStartFloor: this.runStartFloor,
      midKills: this.midKills,
      bigKills: this.bigKills,
      slot: this.machine.snapshot(),
    };
  }

  private save(): void {
    // 転生に向かっている間は、零時質店のほうで保存する
    if (this.rebirthing) return;
    void persist(this.registry, this.runSave());
  }

  /** 決まった間隔と、ブラウザが裏に回ったとき・閉じるときに保存する */
  private setupSaving(): void {
    this.hiddenAt = null;
    this.time.addEvent({ delay: idleCfg.autosaveMs, loop: true, callback: () => this.save() });
    const onHidden = () => {
      this.hiddenAt = Date.now();
      this.save();
    };
    const onVisible = () => {
      if (this.hiddenAt === null) return;
      const away = Date.now() - this.hiddenAt;
      this.hiddenAt = null;
      this.grantIdle(away);
    };
    const onPageHide = () => this.save();
    this.game.events.on(Phaser.Core.Events.HIDDEN, onHidden);
    this.game.events.on(Phaser.Core.Events.VISIBLE, onVisible);
    window.addEventListener('pagehide', onPageHide);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.game.events.off(Phaser.Core.Events.HIDDEN, onHidden);
      this.game.events.off(Phaser.Core.Events.VISIBLE, onVisible);
      window.removeEventListener('pagehide', onPageHide);
    });
  }

  /** 離れていた時間ぶんの放置の収入（最後にクリアした階層を周回したものとして計算） */
  private grantIdle(awayMs: number): void {
    const b = this.battle;
    const perFloor = expectedCoinsPerFloor(battleData as BattleConfig, enemies, idleFloor(b.floor, b.farming));
    const r = idleIncome(idleCfg, perFloor, awayMs, this.meta.idleHoursBonus);
    if (r.coins <= 0) return;
    this.coins += r.coins;
    const h = Math.floor(r.seconds / 3600);
    const m = Math.floor((r.seconds % 3600) / 60);
    const time = h > 0 ? `${h}時間${m}分` : `${m}分`;
    this.showBanner(`留守のあいだの稼ぎ\n+${r.coins} 金貨（${time}）`, '#f5c96a');
    if (this.book.hasUnseen('idleReturnFirst')) this.say('idleReturnFirst');
    else this.say('idleReturn');
    if (r.capped) this.say('idleCapped');
    this.save();
  }

  private tick(_t: number, dt: number): void {
    this.menu.update(this.time.now);
    if (this.paused) return;
    // タブの切り替え直後などに、一度に大きく進みすぎないようにする
    const step = Math.min(dt, 100);
    for (const r of this.reels) r.update(step);
    // 転生に向かっている間は、戦場を止める
    const events = this.rebirthing ? [] : this.battle.step(step);
    this.handleBattleEvents(events);
    this.playBattleSounds(events);
    this.battleView.sync(this.battle.fighters, step);
    this.battleView.playEvents(events);
    this.field.update(this.frontX());
    this.updateHud();
    this.upgradePanel.refresh(this.levels, this.coins);
    this.dialogue.update(step);
    if (this.book.hasUnseen('canUpgrade') && upgradeDefs.some((d) => canBuy(d, this.levels, this.coins))) {
      this.say('canUpgrade');
    }
    const b = this.battle;
    if (b.state === 'fighting' && b.baseHp < b.maxBaseHp * 0.25) this.say('baseLow');
  }

  /** 出せるユニットの最高ランク（永久強化「試作の許可」で上がる） */
  private get maxRank(): number {
    return Math.min(rarityCfg.names.length - 1, rarityCfg.baseMaxRank + this.meta.maxRankBonus);
  }

  /** その周の金貨の強化と、永久強化を合わせた効果 */
  private currentModifiers(): Modifiers {
    return combineModifiers(computeModifiers(upgradeDefs, this.levels), this.meta, units.map((u) => u.id));
  }

  /** きっかけに合う台詞を出す（チュートリアルは一度だけ） */
  private say(trigger: string): void {
    this.dialogue.push(this.book.take(trigger));
  }

  // ---------- スロット ----------

  private createMachineAndReels(): void {
    const m = layout.machine;
    const machine = this.add.image(m.x, m.y, 'machine').setOrigin(0.5, 0).setScale(m.scale);
    // 画面を戦場に広く使うため、台はリールの枠と計器だけを見せる（レバーや台座は切る）
    const [cx, cy, cw, ch] = m.crop;
    machine.setCrop(cx, cy, cw, ch);
    const toX = (px: number) => m.x + (px - machine.width / 2) * m.scale;
    const toY = (py: number) => m.y + py * m.scale;

    const rows = m.cellsY.map(([t, b]) => ({ top: toY(t), bottom: toY(b) }));
    const stops = randomStops(config.reels, this.rng);

    m.cellsX.forEach(([l, r], reelIndex) => {
      const left = toX(l);
      const right = toX(r);
      const cellW = right - left;
      const cellH = rows[0].bottom - rows[0].top;
      const size = Math.min(cellW, cellH) * m.symbolFill;
      const reel = new ReelView(
        this,
        config.reels[reelIndex],
        { left, right, rows, symbolSize: size },
        slotData.timing,
        stops[reelIndex],
      );
      this.reels.push(reel);
      this.cellRects.push(rows.map((row) => new Phaser.Geom.Rectangle(left, row.top, cellW, row.bottom - row.top)));

      // 列をタップするとそのリールを止める（目押し）
      // 指で押しやすいよう、押せる範囲は図柄の枠より少し広くする
      const pad = m.zonePad;
      const zone = this.add
        .zone(left - pad, rows[0].top - pad, cellW + 2 * pad, rows[2].bottom - rows[0].top + 2 * pad)
        .setOrigin(0, 0)
        .setInteractive();
      zone.on('pointerdown', () => {
        if (!reel.isSpinning) return;
        this.manualStop = true;
        this.stopReel(reelIndex, reel.pressIndex, 'slip');
      });
    });

  }

  private createButtons(): void {
    const b = layout.buttons;
    const t = steamTheme;
    // オート：ランプ付きのレバー（上がってランプが点いていれば ON）
    this.autoSw = new LeverSwitch(this, t, { x: b.autoX, y: b.y, w: b.width, h: b.height, label: 'オート', font: FONT_DISPLAY, fontSize: b.fontSize, depth: HUD_DEPTH }, () =>
      this.toggleAuto(),
    );
    // スピン：歯車の縁の丸いボタンと、下に値段の札
    this.spinBtn = new SpinButton(
      this,
      t,
      {
        x: b.spinX,
        y: b.spinY,
        radius: b.spinRadius,
        teeth: b.spinTeeth,
        tagY: b.spinTagY,
        tagWidth: b.spinTagWidth,
        tagHeight: b.spinTagHeight,
        font: FONT_DISPLAY,
        fontSize: b.spinFontSize,
        tagFontSize: b.spinTagFontSize,
        depth: HUD_DEPTH,
      },
      () => this.onSpinButton(),
    );
    // 賭け方（レバーが上なら倍掛け）
    this.betSw = new LeverSwitch(this, t, { x: b.betX, y: b.betY, w: b.betWidth, h: b.betHeight, label: '', font: FONT_DISPLAY, fontSize: b.betFontSize, depth: HUD_DEPTH }, () =>
      this.cycleBet(),
    );
    new PlateButton(this, t, { x: b.upgradeX, y: b.y, w: b.upgradeWidth, h: b.height, label: '強化', font: FONT_DISPLAY, fontSize: b.fontSize, depth: HUD_DEPTH }, () => {
      this.setPanelOpen(!this.upgradePanel.isOpen);
      if (this.upgradePanel.isOpen) this.say('upgradeOpened');
    });
    this.refreshButtons();
  }

  private showResultNote(text: string): void {
    this.resultText.setText(text);
  }

  /** 次の1回に払うもの */
  private nextCharge(): BetCharge {
    return betCharge(spinCostCfg, {
      // 画面を作っている途中（戦場がまだ無い）でも呼ばれる
      floor: this.battle?.floor ?? 1,
      paidSpins: this.paidSpins,
      coins: this.coins,
      replay: this.lastReplay,
      inBonus: this.machine?.inBonus ?? false,
      allies: this.battle?.allyCount ?? 0,
      inPrep: this.battle?.inPrep ?? true,
    }, bets, this.bet, this.lastBet);
  }

  private refreshButtons(): void {
    this.autoSw.setOn(this.auto);
    const bl = bets[this.bet];
    this.betSw.setLabel(bl.name);
    this.betSw.setOn(bl.costMult > 1);
    if (this.spinning) this.spinBtn.setLabel('止める');
    else {
      const c = this.nextCharge().charge;
      this.spinBtn.setLabel(this.spinQueued ? '待機' : '回す');
      // 準備中の助けは「持っているぶん全部」を払う
      this.spinBtn.setPrice(c.free && c.cost === 0 ? '無料' : `1回 ${c.ok ? c.cost : c.price}枚`, c.ok);
    }
  }

  private cycleBet(): void {
    this.bet = (this.bet + 1) % bets.length;
    sfx.play('button');
    this.refreshButtons();
  }

  private toggleAuto(): void {
    this.auto = !this.auto;
    if (this.auto && !this.spinning) this.spin();
    if (this.auto && this.spinning) this.scheduleAutoStops();
    if (!this.auto) {
      this.autoTimer?.remove();
      this.autoTimer = null;
      // 回転中にオートを切ったら、残りのリールは手で止める
      this.clearStopTimers();
    }
    this.refreshButtons();
  }

  /** 止まっていれば回す。回っていれば、左から順に1本止める */
  private onSpinButton(): void {
    if (!this.spinning) {
      this.spin(true);
      return;
    }
    const next = this.reels.findIndex((r, i) => r.isSpinning && this.decided[i] === null);
    if (next < 0) return;
    this.manualStop = true;
    this.stopReel(next, this.reels[next].pressIndex, 'slip');
  }

  /** manual：手で回した（釜が張りきって、演出が起きやすい） */
  private spin(manual = false): void {
    if (this.spinning || this.reels.some((r) => !r.isIdle)) return;
    // ウェイト：前の回から minGameIntervalMs たつまでは回らない（叩いておけば、明けたときに回る）
    const wait = this.lastSpinAt + slotData.timing.minGameIntervalMs - this.time.now;
    if (wait > 0) {
      if (!this.spinQueued) {
        this.spinQueued = this.time.delayedCall(wait, () => {
          this.spinQueued = null;
          this.spin(manual);
        });
      }
      this.refreshButtons();
      return;
    }
    // 1回ごとに金貨を払う（同じ階層で回すほど高くなる）
    const bc = this.nextCharge();
    const charge = bc.charge;
    // オートは、強化に回す金貨を残すため、所持の一定割合より高い回は待つ
    // （安い回（autoAlwaysPrice 以下）・準備中・味方がいないときは待たない）
    const saving =
      !manual &&
      this.auto &&
      charge.ok &&
      charge.cost > spinCostCfg.autoAlwaysPrice &&
      !this.battle.inPrep &&
      this.battle.allyCount > 0 &&
      charge.cost > this.coins * spinCostCfg.autoMaxShare;
    if (!charge.ok || saving) {
      this.showResultNote(saving ? `オートは金貨をためて待っている（1回 ${charge.price}枚）` : `金貨が足りない（1回 ${charge.price}枚）`);
      // オートは、金貨がたまるのを待って、もう一度試す
      if (this.auto) {
        this.autoTimer?.remove();
        this.autoTimer = this.time.delayedCall(spinCostCfg.retryMs, () => {
          this.autoTimer = null;
          if (this.auto) this.spin();
        });
      }
      this.refreshButtons();
      return;
    }
    if (bc.fellBack) {
      // 倍掛けを払えないときは、この回だけ等倍で回す（選んでいる賭け方はそのまま）
      this.showResultNote(`金貨が足りないので、この回は${bets[bc.bet].name}`);
    }
    this.coins -= charge.cost;
    if (charge.counts) this.paidSpins++;
    this.lastBet = bc.bet;
    this.lastSpinAt = this.time.now;
    sfx.play('lever');
    this.spinBtn.turn();
    this.autoTimer?.remove();
    this.autoTimer = null;
    this.spinning = true;
    this.spinCount++;
    this.manualStop = false;
    this.decided = this.reels.map(() => null);
    this.rareGlow = this.reels.map(() => null);
    this.plan = this.machine.beginSpin(this.rng, bets[bc.bet].rareMult);
    const forcedRole = this.forcedRoles.shift();
    if (forcedRole) this.plan = { ...this.plan, small: forcedRole, target: forcedRole };
    this.handleMachineEvents(this.plan.events);
    if (this.plan.small && rareRoles.has(this.plan.small)) this.say('firstRare');
    // 演出は、出目ではなく内部抽選の結果から選ぶ（レバーを叩いた瞬間に出る）
    const situation = situationOf(this.plan, this.machine.inBonus, rareRoles);
    const forced = this.forcedEffects.shift();
    const effect = forced
      ? (presentationCfg.effects.find((e) => e.id === forced) ?? null)
      : pickEffect(presentationCfg, situation, manual, this.rng);
    if (effect) this.playEffect(effect);
    // 予告：リール窓の光の色と汽笛の回数（青＜緑＜赤＜金）
    const forcedPreview = this.forcedPreviews.shift() as PreviewColor | undefined;
    const preview = forcedPreview ?? pickPreview(previewCfg, { plan: this.plan, inBonusGame: this.machine.inBonus, noticeNow: this.machine.noticePending }, this.rng);
    if (preview) this.showPreview(preview);
    this.say('firstSpin');
    let stopped = 0;
    this.reels.forEach((reel, i) => {
      reel.start(() => {
        // 止まった列の窓が一瞬光る
        for (const rect of this.cellRects[i]) this.fx.stopFlash(rect);
        sfx.play('reelStop', i * 2);
        // レア役の決まった止まり方：その図柄の縁を光らせる
        const glow = this.rareGlow[i];
        if (glow) {
          const rf = layout.resultFx.rareFrame;
          const color = Number((rf.colors as Record<string, string>)[glow.symbol] ?? '0xffe27a');
          for (const row of glow.rows) this.fx.rareFrame(this.cellRects[i][row], color, rf.pulses, rf.ms);
          sfx.play('tenpai', i * 2);
        }
        stopped++;
        if (stopped === this.reels.length) this.onAllStopped();
      });
    });
    if (this.auto) this.scheduleAutoStops();
    this.refreshButtons();
  }

  /** 予告を出す：リール窓の裏から色の光がにじみ、縁が光る。汽笛を色の強さの回数だけ鳴らす */
  private showPreview(color: PreviewColor): void {
    this.hidePreview(true);
    const look = previewCfg.look[color];
    const c = Number(look.color);
    const all = this.cellRects.flat();
    const left = Math.min(...all.map((r) => r.x)) - previewCfg.pad;
    const top = Math.min(...all.map((r) => r.y)) - previewCfg.pad;
    const right = Math.max(...all.map((r) => r.right)) + previewCfg.pad;
    const bottom = Math.max(...all.map((r) => r.bottom)) + previewCfg.pad;
    const g = this.add.graphics().setDepth(HUD_DEPTH - 2).setBlendMode(Phaser.BlendModes.ADD);
    g.fillStyle(c, previewCfg.glowAlpha).fillRect(left, top, right - left, bottom - top);
    g.lineStyle(previewCfg.frameWidth, c, 0.9).strokeRect(left, top, right - left, bottom - top);
    g.setAlpha(0);
    this.tweens.add({ targets: g, alpha: { from: 0.35, to: 1 }, duration: previewCfg.pulseMs, yoyo: true, repeat: -1 });
    this.previewGlow = g;
    for (let i = 0; i < look.whistles; i++) this.time.delayedCall(i * previewCfg.whistleGapMs, () => sfx.play('preview'));
  }

  private hidePreview(now = false): void {
    const g = this.previewGlow;
    if (!g) return;
    this.previewGlow = null;
    this.tweens.killTweensOf(g);
    if (now) {
      g.destroy();
      return;
    }
    this.tweens.add({ targets: g, alpha: 0, duration: 300, onComplete: () => g.destroy() });
  }

  /** オートのときは、決まった間隔で左から順にランダムな位置で止める */
  private scheduleAutoStops(): void {
    this.clearStopTimers();
    const t = slotData.timing;
    const presses = randomStops(config.reels, this.rng);
    this.reels.forEach((reel, i) => {
      this.stopTimers.push(
        this.time.delayedCall((t.firstAutoStopMs + i * t.autoStopGapMs) * this.modifiers.autoTimeMult, () => {
          if (!reel.isSpinning || this.decided[i] !== null) return;
          this.stopReel(i, this.autoPress(i) ?? presses[i], 'travel');
        }),
      );
    });
  }

  /** オートの押す位置。告知の後だけ、当たっているボーナスの図柄を狙う（それ以外は適当打ち） */
  private autoPress(reel: number): number | null {
    const target = this.plan?.target;
    const role = target ? roleById.get(target) : undefined;
    if (!role?.bonus || !this.machine.noticed) return null;
    return aimPress(config, reel, role.symbol);
  }

  /** 押した位置から、リール制御で止める図柄を決めて止める */
  private stopReel(reel: number, press: number, how: 'slip' | 'travel'): void {
    // 告知のあとは、手で止めても釜がボーナスの図柄を狙う（目押しができなくても揃う。slot.json の noticeAssist）
    if (slotData.noticeAssist) press = this.autoPress(reel) ?? press;
    const req = { stops: this.decided, reel, press, target: this.plan?.target ?? null };
    const fixed = fixedStop(config, req);
    const stop = chooseStop(config, req);
    const symbol = fixed ? config.roles.find((r) => r.id === req.target)?.symbol : undefined;
    this.rareGlow[reel] = fixed && symbol ? { rows: fixed.rows, symbol } : null;
    this.decided[reel] = stop;
    this.reels[reel].requestStop(stop, how);
  }

  private clearStopTimers(): void {
    for (const timer of this.stopTimers) timer.remove();
    this.stopTimers = [];
  }

  private onAllStopped(): void {
    this.clearStopTimers();
    this.hidePreview();
    this.spinning = false;
    const grid = gridFromStops(
      config.reels,
      this.reels.map((r) => r.stop),
    );
    const bonusGame = this.machine.bonusGame;
    const result = evaluate(grid, config, symbols);
    this.applyResult(result, bonusGame ? bonusDefs[bonusGame.type] : null, bonusGame?.type ?? null);
    this.handleMachineEvents(this.machine.endSpin(this.rng, result.bonus));
    this.lastReplay = result.replay;
    this.refreshButtons();
    if (this.auto) {
      // 再始動（リプレイ）が揃ったら、すぐ次を回す
      const wait = result.replay ? slotData.timing.replaySpinIntervalMs : slotData.timing.autoSpinIntervalMs * this.modifiers.autoTimeMult;
      this.autoTimer = this.time.delayedCall(wait, () => {
        if (this.auto) this.spin();
      });
    }
  }

  /** bonus：ボーナス中ならその設定（金貨の倍率と、ユニットの格上げ） */
  private applyResult(result: SpinResult, bonus: BonusDef | null, bonusType: string | null): void {
    // 深い階層ほど、スロットで入る金貨も増える（値段と同じ倍率）
    const coins = Math.round(result.coins * (bonus?.coinMult ?? 1) * floorCoinScale(spinCostCfg, this.battle.floor));
    this.coins += coins;

    // 揃った線の窓を光らせる
    for (const win of result.lineWins) {
      if (win.line >= 0) {
        config.paylines[win.line].forEach((row, reel) => this.flashCell(this.cellRects[reel][row]));
      } else {
        // 左リールだけで成立する役（歯車）は、左リールのその図柄を光らせる
        result.grid[0].forEach((id, row) => {
          if (id === win.symbol) this.flashCell(this.cellRects[0][row]);
        });
      }
    }

    // 出目で何が起きたかを、光の玉で見せる
    const cellCenter = (reel: number, row: number) => ({ x: this.cellRects[reel][row].centerX, y: this.cellRects[reel][row].centerY });
    const hud = layout.hud;
    const coinTarget = { x: hud.left + 60, y: hud.rowY + 20 };
    let orb = 0;
    for (const win of result.lineWins) {
      const role = roleById.get(win.role);
      if (role?.bonus) {
        // 音は bonusStart のジングルで鳴らす
        this.fx.showRole(`${role.name}！`, '#ffd34d');
      } else if (role && rareRoles.has(role.id)) {
        this.fx.showRole(role.name, '#bfe4ff');
        sfx.play('rare');
      }
      if (win.coins <= 0) continue;
      const from = win.line >= 0 ? cellCenter(1, config.paylines[win.line][1]) : cellCenter(0, result.grid[0].indexOf(win.symbol));
      this.fx.fly(from, coinTarget, 'coin', orb++);
    }
    if (coins > 0) sfx.play(result.lineWins.some((w) => w.coins > 0) ? 'win' : 'coin');
    const deployCells = result.grid.map((col) => col[config.deployRow]);
    deployCells.forEach((id, reel) => {
      if (symbolById.get(id)?.role === 'coin' && slotData.coinPerGearOnDeployRow > 0) this.fx.fly(cellCenter(reel, config.deployRow), coinTarget, 'coin', orb++);
    });
    if (result.junk > 0) {
      deployCells.forEach((id, reel) => {
        if (symbolById.get(id)?.role === 'junk') this.fx.fly(cellCenter(reel, config.deployRow), this.fx.junkTarget, 'junk', orb++, () => this.fx.setJunk(this.battle.junk));
      });
    }

    const deployed: string[] = [];
    const merged: string[] = [];
    let full = false;
    let missed = 0;
    for (const sp of result.spawns) {
      // ランク（レア度）は、内部抽選の役・ボーナス中か・中段にそろった数で決まる
      const rank = rankFor(
        rarityCfg,
        { role: result.bonus ?? this.plan?.small ?? null, bonusGame: bonusType, count: sp.tier, maxRank: this.maxRank, upChance: this.modifiers.rankChance },
        this.rng,
      );
      const name = unitById.get(sp.unit)?.name ?? sp.unit;
      const r = this.battle.deploy(sp.unit, rank);
      if (r.kind === 'spawned' || r.kind === 'merged') {
        sfx.play(r.fighter.tier >= rarityCfg.names.length - 1 ? 'proto' : r.kind === 'merged' ? 'merge' : 'spawn');
        const reel = deployCells.findIndex((id) => symbolById.get(id)?.unit === sp.unit);
        const color = Number(rarityCfg.colors[r.fighter.tier] ?? layout.resultFx.colors.unit);
        if (reel >= 0) this.fx.fly(cellCenter(reel, config.deployRow), layout.resultFx.unitTarget, rank >= 2 ? color : 'unit', orb++);
      }
      if (r.kind === 'spawned') {
        deployed.push(`${name}★${rank}`);
        if (rank >= 3) this.say('firstRank3');
        if (rank >= 4) this.say('firstProto');
      } else if (r.kind === 'merged') {
        merged.push(`${name}→★${r.fighter.tier}`);
      } else if (r.kind === 'missed') {
        missed++;
      } else {
        full = true;
      }
    }

    const lines: string[] = [];
    const roleNames = result.lineWins.filter((w) => !roleById.get(w.role)?.bonus).map((w) => roleById.get(w.role)?.name ?? w.role);
    if (roleNames.length > 0) lines.push(`【${[...new Set(roleNames)].join('・')}】`);
    if (deployed.length > 0) lines.push('出撃：' + deployed.join('・'));
    if (merged.length > 0) lines.push('格上げ：' + merged.join('・'));
    if (missed > 0 && deployed.length + merged.length === 0) lines.push('ユニットは鋳られず（戦闘中は出にくい）');
    if (full) lines.push('満員で、重ねられるユニットもいない');
    if (coins > 0) lines.push(`金貨 +${coins}`);
    // 中段のガラクタが溜まると、ハズレが防壁を積む
    if (result.junk > 0) {
      this.battle.addJunk(result.junk);
    }
    this.resultText.setText(lines.join('　'));

    // 目押しで中段に出した歯車で、ボスのリールを止める（オートで止めた回は効かない）
    const deployRow = result.grid.map((col) => col[config.deployRow]);
    const jam = deployRow.reduce((n, id) => n + (bossJamBySymbol.get(id) ?? 0), 0);
    if (jam > 0 && this.manualStop && this.battle.jamBoss(jam) > 0) {
      this.say('firstJam');
      sfx.play('jam');
      const boss = this.battle.boss;
      if (boss) {
        const w = this.field.toWorld(boss.x, boss.y);
        const to = this.field.toScreen(w.x, w.y - 80);
        deployCells.forEach((id, reel) => {
          if ((bossJamBySymbol.get(id) ?? 0) > 0) this.fx.fly(cellCenter(reel, config.deployRow), to, 'jam', orb++);
        });
      }
    }

    if (merged.length > 0) this.say('firstMerge');
    // 準備中なら、1回ぶん使う
    if (this.battle.inPrep) {
      const left = this.battle.usePrepSpin();
      if (left > 0) lines.push(`準備 あと ${left} 回`);
      this.resultText.setText(lines.join('　'));
    }
    if (result.spawns.length > 0) this.say('firstSpawn');
    if (result.spawns.some((x) => x.tier === 2)) this.say('firstPair');
    if (result.spawns.some((x) => x.tier >= 3)) this.say('firstTriple');
    if (deployed.length > 0 && this.maxRank < rarityCfg.names.length - 1 && this.spinCount >= 12) this.say('rankLocked');
    if (result.junk > 0) this.say('firstJunk');
    if (this.spinCount >= 3 && !this.auto) this.say('autoHint');
  }

  private flashCell(rect: Phaser.Geom.Rectangle): void {
    const g = this.add.rectangle(rect.centerX, rect.centerY, rect.width, rect.height).setStrokeStyle(5, 0xffd34d).setDepth(HUD_DEPTH);
    this.tweens.add({ targets: g, alpha: { from: 1, to: 0 }, duration: 900, repeat: 1, onComplete: () => g.destroy() });
  }

  // ---------- めぐり釜の状態（告知・ステージ・ボーナス） ----------

  private handleMachineEvents(events: readonly MachineEvent[]): void {
    for (const e of events) {
      if (e.type === 'notice') sfx.play('notice');
      if (e.type === 'bonusStart') sfx.setBgmMode(e.bonus === 'big' ? 'big' : 'bonus');
      if (e.type === 'bonusEnd') sfx.setBgmMode('normal');
      switch (e.type) {
        case 'stage':
          this.applyStage(e.stage);
          break;
        case 'preludeStart':
          this.say('preludeStart');
          break;
        case 'preludeFail':
          this.say('preludeFail');
          break;
        case 'notice':
          this.setLamp(true);
          if (e.ceiling) {
            this.showBanner('安全弁 作動！\nボーナス確定', '#ffb070');
            this.say('ceiling');
          } else {
            this.showBanner('釜が鳴った！\nボーナス確定', '#ffd34d');
          }
          this.say('notice');
          break;
        case 'bonusStart': {
          // ボーナスの始まり：ジングル、画面いっぱいの題字、光の筋、金貨の雨。ボーナス中はリール窓が光り続ける
          sfx.playJingle(e.bonus);
          this.setLamp(false);
          this.celebrateBonus(e.bonus);
          this.setBonusGlow(e.bonus);
          this.say(e.bonus === 'big' ? 'bigStart' : 'regStart');
          break;
        }
        case 'bonusEnd':
          this.setBonusGlow(null);
          this.showBanner(`${e.bonus === 'big' ? '七の刻' : '蒸気噴出'} 終了`, '#f0d9a8');
          this.say('bonusEnd');
          break;
        default:
          break;
      }
    }
  }

  /** ボーナス開幕の祝い：白い光 → 揺れ → 光の筋の上に題字が飛びこむ → 金貨が降る */
  private celebrateBonus(type: 'big' | 'reg'): void {
    const c = bonusFx[type];
    const W = layout.gameWidth;
    const H = layout.gameHeight;
    const depth = HUD_DEPTH + bonusFx.depthOver;
    const [fr, fg, fb] = c.flash;
    this.cameras.main.flash(350, fr, fg, fb);
    this.field.camera.flash(600, fr, fg, fb);
    this.cameras.main.shake(c.shake[0], c.shake[1]);
    this.field.camera.shake(c.shake[0], c.shake[1]);

    // 光の筋（回りながら広がる）
    const rays = this.add.graphics({ x: W / 2, y: H / 2 }).setDepth(depth).setBlendMode(Phaser.BlendModes.ADD);
    const R = Math.hypot(W, H) / 2;
    const step = (Math.PI * 2) / c.rayCount;
    rays.fillStyle(Number(c.rays), c.rayAlpha);
    for (let i = 0; i < c.rayCount; i++) {
      const a = i * step;
      rays.fillTriangle(0, 0, Math.cos(a) * R, Math.sin(a) * R, Math.cos(a + step * 0.45) * R, Math.sin(a + step * 0.45) * R);
    }
    rays.setScale(0.2).setAlpha(0);
    this.tweens.add({ targets: rays, scale: 1, alpha: 1, duration: 300, ease: 'Cubic.easeOut' });
    this.tweens.add({ targets: rays, angle: 40, duration: c.holdMs + 900 });
    this.tweens.add({ targets: rays, alpha: 0, delay: c.holdMs, duration: 600, onComplete: () => rays.destroy() });

    // 題字（大きく飛びこんで、少し揺れて、消える）
    const title = this.add
      .text(W / 2, H / 2 - 20, c.title, { fontFamily: FONT_DISPLAY, fontSize: `${c.titleSize}px`, color: c.color, stroke: c.stroke, strokeThickness: 16 })
      .setOrigin(0.5)
      .setDepth(depth + 1)
      .setShadow(0, 0, c.color, 24, true, true)
      .setScale(3)
      .setAlpha(0);
    const sub = this.add
      .text(W / 2, H / 2 + c.titleSize * 0.55, c.sub, { fontFamily: FONT_DISPLAY, fontSize: `${c.subSize}px`, color: '#fff4d6', stroke: '#000', strokeThickness: 8 })
      .setOrigin(0.5)
      .setDepth(depth + 1)
      .setAlpha(0);
    this.tweens.add({ targets: title, scale: 1, alpha: 1, duration: 320, ease: 'Back.easeOut' });
    this.tweens.add({ targets: title, scale: 1.06, delay: 320, duration: 160, yoyo: true, repeat: 2 });
    this.tweens.add({ targets: sub, alpha: 1, y: sub.y - 10, delay: 260, duration: 260 });
    this.tweens.add({ targets: [title, sub], alpha: 0, scale: 1.3, delay: c.holdMs, duration: 450, onComplete: () => (title.destroy(), sub.destroy()) });

    // 金貨の雨
    if (!this.textures.exists('fx_goldcoin')) {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0x8a5a10).fillCircle(12, 12, 12);
      g.fillStyle(0xffd34d).fillCircle(12, 12, 10);
      g.fillStyle(0xfff0a0).fillCircle(9, 9, 4);
      g.generateTexture('fx_goldcoin', 24, 24);
      g.destroy();
    }
    const em = this.add
      .particles(0, -20, 'fx_goldcoin', {
        x: { min: 0, max: W },
        speedY: { min: 200, max: 420 },
        speedX: { min: -60, max: 60 },
        gravityY: 600,
        scaleX: { start: 1, end: 0.2, ease: 'Sine.easeInOut' },
        scaleY: 1,
        rotate: { min: 0, max: 360 },
        lifespan: 1600,
        frequency: c.coinMs / c.coins,
        quantity: 1,
      })
      .setDepth(depth - 1);
    this.time.delayedCall(c.coinMs, () => em.stop());
    this.time.delayedCall(c.coinMs + 1800, () => em.destroy());

    // 告知ランプを激しく点滅させる
    this.noticeLamp.setVisible(true).setAlpha(1);
    this.tweens.add({ targets: this.noticeLamp, alpha: 0.1, duration: 90, yoyo: true, repeat: Math.round(c.holdMs / 180), onComplete: () => this.noticeLamp.setVisible(false) });
  }

  /** ボーナス中のリール窓の光（null で消す） */
  private setBonusGlow(type: 'big' | 'reg' | null): void {
    if (this.bonusGlow) {
      this.tweens.killTweensOf(this.bonusGlow);
      this.bonusGlow.destroy();
      this.bonusGlow = null;
    }
    if (!type) return;
    const c = Number(bonusFx[type].glow);
    const all = this.cellRects.flat();
    const pad = bonusFx.pad;
    const left = Math.min(...all.map((r) => r.x)) - pad;
    const top = Math.min(...all.map((r) => r.y)) - pad;
    const right = Math.max(...all.map((r) => r.right)) + pad;
    const bottom = Math.max(...all.map((r) => r.bottom)) + pad;
    const g = this.add.graphics().setDepth(HUD_DEPTH - 3).setBlendMode(Phaser.BlendModes.ADD);
    g.fillStyle(c, bonusFx.windowGlowAlpha).fillRect(left, top, right - left, bottom - top);
    g.lineStyle(bonusFx.frameWidth, c, 0.9).strokeRect(left, top, right - left, bottom - top);
    this.tweens.add({ targets: g, alpha: { from: 0.4, to: 1 }, duration: bonusFx.windowPulseMs, yoyo: true, repeat: -1 });
    this.bonusGlow = g;
  }

  /** 演出を見せて、戦場に事件を起こす */
  private playEffect(effect: EffectDef): void {
    this.showBanner(effect.banner, effect.color);
    if (effect.image) this.playCutin(`fx_${effect.image}`);
    const ev = effect.event;
    switch (ev.type) {
      case 'strike':
        this.battle.strikeEnemies(ev.fraction, ev.bossFraction);
        break;
      case 'reinforcement':
        this.battle.spawnReinforcement(ev.unit, ev.tier);
        break;
      case 'enemyReinforce':
        this.battle.reinforceEnemies(ev.count);
        break;
      case 'heal':
        this.battle.heal(ev.allyFraction, ev.baseFraction);
        break;
      default:
        break;
    }
    this.say(`effect_${effect.id}`);
  }

  /** カットイン：横長の絵が右から入って、左へ抜ける */
  private playCutin(key: string): void {
    if (!this.textures.exists(key)) return;
    const c = layout.cutin;
    const img = this.add.image(layout.gameWidth * 1.5, c.y, key).setDepth(HUD_DEPTH + 8).setAlpha(c.alpha);
    img.setScale(c.width / img.width);
    this.tweens.chain({
      targets: img,
      tweens: [
        { x: layout.gameWidth / 2, duration: c.durationMs * 0.25, ease: 'Cubic.easeOut' },
        { x: layout.gameWidth / 2 - 20, duration: c.durationMs * 0.5 },
        { x: -layout.gameWidth / 2, alpha: 0, duration: c.durationMs * 0.25, ease: 'Cubic.easeIn' },
      ],
      onComplete: () => img.destroy(),
    });
  }

  /** カメラで追う位置：味方の先頭と、いちばん近い敵の間（離れているときは味方の先頭を左に残す。どちらもいなければ拠点） */
  private frontX(): number | null {
    let ally = -Infinity;
    let enemy = Infinity;
    for (const f of this.battle.fighters) {
      if (f.wall) continue;
      const x = this.field.toWorld(f.x, f.y).x;
      if (f.side === 'ally') ally = Math.max(ally, x);
      else enemy = Math.min(enemy, x);
    }
    // 味方の先頭が画面の左に残る範囲で、敵のほうを見せる
    const reach = this.field.viewWidth / 2 - layout.field.follow.leadPx;
    if (enemy === Infinity) return ally === -Infinity ? null : ally;
    if (ally === -Infinity) return enemy + reach;
    return Math.min((ally + enemy) / 2, ally + reach);
  }

  /** 背景を、スロット台の列いっぱいに合わせる（はみ出した所は切る） */
  private fitBg(): void {
    const cw = layout.machine.columnWidth;
    const H = layout.gameHeight;
    const s = Math.max(cw / this.bg.width, H / this.bg.height);
    this.bg.setScale(s);
    const vw = cw / s;
    const vh = H / s;
    this.bg.setCrop((this.bg.width - vw) / 2, (this.bg.height - vh) / 2, vw, vh);
  }

  /** ステージを変える。背景の絵がまだ無いステージは、今の背景に色をかけて代わりにする */
  private applyStage(stage: string): void {
    const def = stageDefs[stage];
    if (!def) return;
    const key = def.image ? `stage_${stage}` : 'bg';
    if (this.bg.texture.key !== key && this.textures.exists(key)) {
      this.bg.setTexture(key);
      // 絵ごとに大きさが違うので、合わせ直す
      this.fitBg();
    }
    if (def.image) this.bg.clearTint();
    else this.bg.setTint(Number(def.tint));
    // 戦場の霧と光も、ステージに合わせる
    this.field.setStage((def as { field?: FieldFx }).field, stage, Number(def.tint));
  }

  private setLamp(on: boolean): void {
    this.tweens.killTweensOf(this.noticeLamp);
    this.noticeLamp.setVisible(on).setAlpha(1);
    if (on) this.tweens.add({ targets: this.noticeLamp, alpha: 0.35, duration: 420, yoyo: true, repeat: -1 });
  }

  // ---------- 強化 ----------

  /** 強化の画面を開け閉めする（画面は台詞の吹き出しの下から始まるので、重ならない） */
  private setPanelOpen(open: boolean): void {
    this.upgradePanel.setOpen(open);
  }

  private buyUpgrade(def: UpgradeDef): void {
    const r = buy(def, this.levels, this.coins);
    if (!r) return;
    sfx.play('buy');
    this.levels = r.levels;
    this.coins = r.coins;
    this.modifiers = this.currentModifiers();
    this.battle.setModifiers(this.modifiers);
    this.battle.setPrepSpins(battleData.prep.spins + this.modifiers.prepSpinsBonus);
    this.say('firstUpgrade');
  }

  // ---------- 戦闘 ----------

  /** 戦闘の音（同じ音の連打は Mixer が間引く） */
  private playBattleSounds(events: readonly BattleEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'death':
          sfx.play(this.bossIds.has(e.id) ? 'explode' : 'death');
          break;
        case 'baseHit':
          sfx.play('baseHit');
          break;
        case 'floorStart':
          sfx.play('floorStart');
          break;
        case 'prepEnd':
          sfx.play('prepEnd');
          break;
        case 'floorClear':
          sfx.play('floorClear');
          break;
        case 'defeat':
          sfx.play('defeat');
          break;
        case 'bossSpawn':
          sfx.play('bossSpawn');
          break;
        case 'bossSpinStart':
          sfx.play('bossReel');
          break;
        case 'bossSpecial':
          sfx.play('bossSpecial');
          break;
        case 'strike':
          sfx.play('strike');
          break;
        case 'heal':
          sfx.play('heal');
          break;
        case 'wallBuilt':
          sfx.play('wall');
          break;
        default:
          break;
      }
    }
  }

  private handleBattleEvents(events: readonly BattleEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'spawn':
          if (e.fighter.side === 'enemy') {
            this.say('firstEnemy');
            if (e.fighter.kind === 'raider') this.say('firstRaider');
          }
          break;
        case 'death': {
          if (e.side !== 'enemy') break;
          this.coins += e.coins;
          if (e.coins > 0) this.say('firstCoin');
          const bossType = this.bossIds.get(e.id);
          if (bossType) {
            this.bossIds.delete(e.id);
            if (bossType === 'big') this.bigKills++;
            else this.midKills++;
            this.showBanner(bossType === 'big' ? '番人 撃破！' : '定刻列車 撃破！', '#f5c96a');
            this.say(bossType === 'big' ? 'bigBossDefeat' : 'midBossDefeat');
          }
          break;
        }
        case 'baseHit':
          this.field.camera.shake(80, 0.004);
          this.say('firstBaseHit');
          break;
        case 'floorStart': {
          // 値段は階層ごとに元に戻る
          this.paidSpins = 0;
          this.refreshButtons();
          this.runMaxFloor = Math.max(this.runMaxFloor, e.floor);
          if (canRebirthManually(metaCfg, this.runMaxFloor, this.runStartFloor)) this.say('canRebirth');
          const type = bossTypeForFloor(bossCfg, e.floor);
          const farm = this.battle.farming ? '（周回）' : '';
          this.showBanner(type ? `階層 ${e.floor}\n${type === 'big' ? '大ボス' : '中ボス'}` : `階層 ${e.floor}${farm}`, type ? '#ff9a7a' : '#f0d9a8');
          if (type === 'mid') this.say('midBossStart');
          if (type === 'big') this.say('bigBossStart');
          break;
        }
        case 'prepStart':
          this.say('prepStart');
          break;
        case 'prepEnd':
          this.showBanner('敵襲！', '#ff9a7a');
          this.say('prepEnd');
          break;
        case 'floorClear':
          this.showBanner(`階層 ${e.floor} クリア`, '#f5c96a');
          if (e.floor === 1) this.say('floorClear1');
          break;
        case 'wallBuilt':
          this.say(e.repaired ? 'wallRepaired' : 'firstWall');
          break;
        case 'bossSpawn':
          this.bossIds.set(e.id, e.bossType);
          if (e.bossType === 'mid') this.say('midBossFirst');
          break;
        case 'bossSpecial':
          if (this.bossIds.get(e.id) === 'mid') this.say('bossSpecial');
          break;
        case 'defeat':
          this.battleView.clear();
          this.bossIds.clear();
          if (e.bossFailed) {
            this.showBanner(`ボスに敗北\n1つ前の階層で稼ぎ直す`, '#ff7a5c');
            this.say('bossFailed');
            this.say('bossFailedFirst');
          } else {
            // 拠点が壊れたら、塔が一日を巻き戻す（転生）
            this.showBanner(`拠点が破壊された`, '#ff7a5c');
            this.say('rebirthDefeat');
            this.beginRebirth(false);
          }
          break;
        default:
          break;
      }
    }
  }

  private showBanner(text: string, color: string): void {
    const h = layout.hud;
    this.tweens.killTweensOf(this.bannerText);
    this.bannerText.setText(text).setColor(color).setAlpha(0).setScale(0.8);
    this.tweens.add({
      targets: this.bannerText,
      alpha: 1,
      scale: 1,
      duration: 250,
      yoyo: true,
      hold: 1000,
      ease: 'Back.easeOut',
    });
    this.bannerText.y = h.bannerY;
  }

  // ---------- HUD ----------

  /** ボスに負けて周回しているときだけ出る「ボスに再挑戦」ボタン */
  private createRetryButton(): void {
    const r = layout.retryButton;
    const bg = this.add
      .rectangle(0, 0, r.width, r.height, 0x2a1a14, 0.85)
      .setStrokeStyle(2, 0xd98a61)
      .setInteractive({ useHandCursor: true });
    const text = this.add
      .text(0, 0, 'ボスに再挑戦', { fontFamily: FONT, fontSize: `${r.fontSize}px`, color: '#ffd8c0', stroke: '#000', strokeThickness: 4 })
      .setOrigin(0.5);
    bg.on('pointerdown', () => {
      if (this.battle.retryBoss()) this.battleView.clear();
    });
    this.retryButton = this.add.container(r.x, r.y, [bg, text]).setDepth(HUD_DEPTH + 5).setVisible(false);
  }

  /** ☰メニュー（一時停止・遊び方・音量・転生・データ消去・クレジット） */
  private createMenu(): void {
    this.paused = false;
    const help = helpData as { howTo: string[]; rolesTitle: string; roleNotes: Record<string, string>; credits: string[] };
    this.menu = new MenuOverlay(this, layout.menu, {
      font: FONT,
      theme: steamTheme,
      depth: HUD_DEPTH + 40,
      help: {
        howTo: help.howTo,
        rolesTitle: help.rolesTitle,
        roles: config.roles.map((r) => ({ name: r.name, coins: r.coins, note: help.roleNotes[r.id] ?? '' })),
        credits: help.credits,
      },
      getVolume: () => getSettings(this.registry),
      setVolume: (v) => {
        setSettings(this.registry, { ...getSettings(this.registry), ...v });
        sfx.setVolume(v);
        sfx.play('button');
        this.save();
      },
      rebirthState: () => {
        if (this.rebirthing) return { ok: false, label: '転生中…' };
        if (!canRebirthManually(metaCfg, this.runMaxFloor, this.runStartFloor)) {
          const why = this.runMaxFloor < metaCfg.manualMinFloor ? `階層${metaCfg.manualMinFloor}から` : 'もう1階層進むと';
          return { ok: false, label: `転生（${why}）` };
        }
        return { ok: true, label: `転生する（結晶 +${gemsFor(metaCfg, this.runSummary(true)).total}）` };
      },
      onRebirth: () => this.beginRebirth(true),
      onReset: () => {
        void clearSave().then(() => location.assign(location.pathname));
      },
      onOpenChange: (open) => {
        sfx.play('button');
        // 開いている間は、戦場もリールもタイマーも止める
        this.paused = open;
        this.time.paused = open;
        if (open) {
          this.tweens.pauseAll();
          this.save();
        } else {
          this.tweens.resumeAll();
        }
      },
    });
  }

  private runSummary(manual: boolean): RunSummary {
    return { maxFloor: this.runMaxFloor, midBosses: this.midKills, bigBosses: this.bigKills, coins: this.coins, manual };
  }

  /** 転生：時計の針を逆に回して、零時質店へ */
  private beginRebirth(manual: boolean): void {
    if (this.rebirthing) return;
    this.rebirthing = true;
    const run = this.runSummary(manual);
    // 回転とオートを止める
    this.auto = false;
    this.autoTimer?.remove();
    this.autoTimer = null;
    this.clearStopTimers();
    this.refreshButtons();
    this.setPanelOpen(false);

    const rw = layout.rewind;
    const W = layout.gameWidth;
    const H = layout.gameHeight;
    const depth = HUD_DEPTH + 40;
    this.time.delayedCall(manual ? 0 : rw.delayMs, () => {
      const shade = this.add.rectangle(0, 0, W, H, 0x000000, 1).setOrigin(0, 0).setAlpha(0).setDepth(depth);
      const face = this.add.graphics().setDepth(depth + 1).setAlpha(0);
      const R = rw.clockRadius;
      face.lineStyle(6, 0xd9a441, 1).strokeCircle(W / 2, H / 2, R);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        face.lineBetween(W / 2 + Math.sin(a) * (R - 18), H / 2 - Math.cos(a) * (R - 18), W / 2 + Math.sin(a) * (R - 4), H / 2 - Math.cos(a) * (R - 4));
      }
      const hand = this.add.rectangle(W / 2, H / 2, 8, R - 24, 0xd9a441).setOrigin(0.5, 1).setDepth(depth + 2).setAlpha(0);
      const hourHand = this.add.rectangle(W / 2, H / 2, 10, R * 0.55, 0xd9a441).setOrigin(0.5, 1).setDepth(depth + 2).setAlpha(0);
      this.tweens.add({ targets: [shade], alpha: 0.9, duration: rw.fadeMs });
      this.tweens.add({ targets: [face, hand, hourHand], alpha: 1, duration: rw.fadeMs });
      // 針が逆に回り、零時で止まる
      hand.rotation = Math.PI * 1.3;
      hourHand.rotation = Math.PI * 0.6;
      this.tweens.add({ targets: hand, rotation: -Math.PI * 6, duration: rw.spinMs, ease: 'Cubic.easeOut', delay: rw.fadeMs / 2 });
      this.tweens.add({
        targets: hourHand,
        rotation: -Math.PI * 2,
        duration: rw.spinMs,
        ease: 'Cubic.easeOut',
        delay: rw.fadeMs / 2,
        onComplete: () => {
          this.cameras.main.fadeOut(400, 0, 0, 0);
          this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => this.scene.start('Rebirth', { run }));
        },
      });
    });
  }

  private createHud(): void {
    const h = layout.hud;
    const style = { fontFamily: FONT_DISPLAY, fontSize: `${h.fontSize}px`, color: '#f5c96a', stroke: '#000', strokeThickness: 6 };
    this.coinText = this.add.text(h.left, h.rowY, '', style).setDepth(HUD_DEPTH);
    this.floorText = this.add
      .text(h.rightX, h.rowY, '', { ...style, color: '#f0d9a8' })
      .setOrigin(1, 0)
      .setDepth(HUD_DEPTH);

    // 拠点の体力
    this.add
      .rectangle(h.left, h.barY, h.barWidth, h.barHeight, 0x000000, 0.7)
      .setOrigin(0, 0)
      .setStrokeStyle(2, 0xd9a441)
      .setDepth(HUD_DEPTH);
    this.baseBar = this.add.rectangle(h.left, h.barY, h.barWidth, h.barHeight, 0xc8553d).setOrigin(0, 0).setDepth(HUD_DEPTH);
    const small = { fontFamily: FONT, fontSize: '22px', color: '#fff2d0', stroke: '#000', strokeThickness: 4 };
    this.baseText = this.add
        .text(h.left + h.barWidth / 2, h.barY + h.barHeight / 2, '', small)
      .setOrigin(0.5)
      .setDepth(HUD_DEPTH);
    this.unitText = this.add
      .text(h.rightX, h.barY + h.barHeight / 2, '', { ...small, fontSize: '24px' })
      .setOrigin(1, 0.5)
      .setDepth(HUD_DEPTH);

    // 釜の情報（ステージ名と回転数。ボーナス中は残り回転）
    const si = layout.slotInfo;
    this.slotInfoText = this.add
      .text(si.x, si.y, '', { fontFamily: FONT, fontSize: `${si.fontSize}px`, color: '#f0d9a8', stroke: '#000', strokeThickness: 4 })
      .setOrigin(0.5)
      .setDepth(HUD_DEPTH);
    // 告知ランプ（圧力計が赤く光る）
    const nl = layout.noticeLamp;
    this.noticeLamp = this.add
      .circle(nl.x, nl.y, nl.radius, Number(nl.color), 0.55)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(HUD_DEPTH - 1)
      .setVisible(false);

    this.resultText = this.add
      .text(h.resultX, h.resultY, '', {
        fontFamily: FONT,
        fontSize: `${h.resultFontSize}px`,
        color: '#fff2d0',
        stroke: '#000',
        strokeThickness: 4,
        align: 'center',
        wordWrap: { width: h.resultWidth, useAdvancedWrap: true },
      })
      .setOrigin(0.5, 0)
      .setDepth(HUD_DEPTH);

    this.bannerText = this.add
      .text(h.centerX, h.bannerY, '', {
        fontFamily: FONT_DISPLAY,
        fontSize: `${h.bannerFontSize}px`,
        color: '#f0d9a8',
        stroke: '#000',
        strokeThickness: 8,
        align: 'center',
      })
      .setOrigin(0.5)
      .setAlpha(0)
      .setDepth(HUD_DEPTH + 10);
  }

  private updateHud(): void {
    const b = this.battle;
    this.coinText.setText(`金貨 ${this.coins}`);
    // 金貨が増減したら、スピンの値段の色（足りる／足りない）も変わる
    if (!this.spinning) this.refreshButtons();
    this.floorText.setText(b.farming ? `階層 ${b.floor}（周回）` : `階層 ${b.floor}`);
    this.retryButton.setVisible(b.farming && !this.rebirthing);
    this.baseBar.width = layout.hud.barWidth * Math.max(0, b.baseHp / b.maxBaseHp);
    this.field.setBaseDamage(b.baseHp / b.maxBaseHp);
    this.baseText.setText(`拠点 ${Math.ceil(b.baseHp)} / ${b.maxBaseHp}`);
    const prep = b.inPrep ? `準備 あと${b.prepLeft}回　` : '';
    this.unitText.setText(`${prep}ユニット ${b.allyCount}/${b.maxUnits}　敵 残り${b.enemiesLeft}`);
    const m = this.machine;
    const stageName = stageDefs[m.stage]?.name ?? '';
    this.slotInfoText.setText(
      m.bonusGame
        ? `${stageName}　残り ${m.bonusGame.spinsLeft} 回転`
        : `${stageName}　${m.gamesSinceBonus} 回転${this.lastReplay ? '　再始動' : ''}`,
    );
  }
}
