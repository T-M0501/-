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
import { type RarityConfig } from '../systems/rarity/rarity';
import { rollSummonRank, summonCost, summonGrade, type SummonConfig } from '../systems/rarity/summon';
import marchData from '../../data/march.json';
import { March, relayMoveCost, type MarchConfig } from '../systems/battle/march';
import metaData from '../../data/meta.json';
import idleData from '../../data/idle.json';
import {
  type BattleConfig,
  type BattleEvent,
  type BossDef,
  type BossType,
  type EnemyDef,
  type UnitDef,
} from '../systems/battle/battle';
import { type DialogueBook } from '../systems/dialogue/dialogue';
import {
  canRebirthManually,
  combineModifiers,
  gemsFor,
  metaModifiers,
  startFloorFor,
  type MetaConfig,
  type MetaModifiers,
  type RunSummary,
} from '../systems/meta/meta';
import { createRng, type Rng } from '../systems/rng';
import { pickEffect, situationOf, type EffectDef, type PresentationConfig } from '../systems/slot/presentation';
import { evaluate, gridFromStops, randomStops, visibleIndices, type SlotConfig, type SpinResult, type SymbolDef } from '../systems/slot/slot';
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
import { floorCoinScale, spinCharge, type SpinCharge, type SpinCostConfig } from '../systems/slot/spinCost';
import { FONT, FONT_DISPLAY } from '../ui/font';
import { LeverSwitch, PlateButton, SpinButton, type SteamTheme } from '../ui/SteamUi';

const config = slotData as unknown as SlotConfig;
const spinCostCfg = slotData.spinCost as SpinCostConfig;
const steamTheme = layout.steamUi as SteamTheme;
const presentationCfg = presentationData as unknown as PresentationConfig;
interface BonusFxLook {
  title: string;
  sub: string;
  /** 戦闘中の回転で出たときの小見出し */
  battleSub?: string;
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
type CelebrateKind = 'jackpot' | 'wild';
const bonusFx = layout.bonusFx as unknown as Record<CelebrateKind, BonusFxLook> & { windowGlowAlpha: number; windowPulseMs: number; frameWidth: number; pad: number; depthOver: number };
const stageDefs = slotData.stages as Record<string, { name: string; image: string | null; tint: string }>;
/** その階層のステージ（背景）。大ボスの階層は専用、それ以外は数階層ごとに入れかわる */
function stageForFloor(floor: number, bigBoss: boolean): string {
  if (bigBoss) return slotData.bigBossStage;
  const cycle = slotData.stageCycle;
  return cycle[Math.floor((floor - 1) / slotData.floorsPerStage) % cycle.length];
}
const symbols = symbolData.symbols as SymbolDef[];
const units = unitData.units as (UnitDef & { displayHeight: number })[];
const marchCfg = marchData as unknown as MarchConfig;
const summonCfg = rarityData.summon as unknown as SummonConfig;
/** 戦闘の速さ（march.json の speed） */
const battleSpeed = marchCfg.speed ?? 1;
/** 何 m を「1階層」として数えるか（結晶・最高到達・放置の計算は今までの階層で行う） */
const mPerFloor = marchCfg.enemies.mPerFloor;
function floorOfM(m: number): number {
  return 1 + Math.floor(Math.max(0, m) / mPerFloor);
}
const enemies = enemyData.enemies as (EnemyDef & { displayHeight: number })[];
const unitById = new Map(units.map((u) => [u.id, u]));
const enemyById = new Map(enemies.map((e) => [e.id, e]));
const upgradeDefs = upgradeData.upgrades as (UpgradeDef & { icon: string })[];
const metaCfg = metaData as MetaConfig;
const idleCfg = idleData as IdleConfig;
const bossDefs = bossData.bosses as unknown as BossDef[];
const bossById = new Map(bossData.bosses.map((b) => [b.id, b]));
/** 図柄ID → ボスのリールを止める数（歯車など） */
const symbolById = new Map(symbols.map((x) => [x.id, x]));
const bossJamBySymbol = new Map(symbolData.symbols.map((s) => [s.id, (s as { bossJam?: number }).bossJam ?? 0]));

const rarityCfg = rarityData as RarityConfig;
const HUD_DEPTH = layout.battleView.depthHud;

export class PlayScene extends Phaser.Scene {
  private rng!: Rng;
  private reels: ReelView[] = [];
  private battle!: March;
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
  /** 前の回のリールが全部止まった時刻（次の回は afterStopMs あける） */
  private lastStopAt = -Infinity;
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
  private dialogue!: DialogueBox;
  private book!: DialogueBook;
  private spinCount = 0;
  /** 戦場にいるボスのID → 種類（倒したときの台詞に使う） */
  private bossIds = new Map<number, BossType>();
  /** 開発・確認用：この回で止める位置（?jackpot= のとき） */
  private forcedStops: number[] | null = null;
  /** この回転で止める位置が決まったリール（まだなら null） */
  private decided: (number | null)[] = [];
  private bg!: Phaser.GameObjects.Image;
  /** 今のステージ（背景） */
  private stage = '';
  private slotInfoText!: Phaser.GameObjects.Text;
  private noticeLamp!: Phaser.GameObjects.Arc;
  /** 今の回転が「排出」（ユニットが出る）か「ふだん」（技が出る）か */
  private spinKind: 'summon' | 'normal' = 'normal';
  /** 回転中に「排出」を押した（止まったら排出する） */
  private summonQueued = false;
  /** 天井：★3以上が最後に出てから何回たったか */
  private sinceHigh = 0;
  private summonBtn!: PlateButton;
  private relayBtn!: PlateButton;
  /** 開発・確認用：?fx=thunder,cutin のように、回すたびに順に出す演出 */
  private forcedEffects: string[] = [];
  /** 開発・確認用：?jackpot=gun,seven のように、回すたびに順にその図柄で9マスそろえる */
  private forcedJackpots: string[] = [];
  /** 結晶で買った永久強化の効果（転生しても残る） */
  private meta!: MetaModifiers;
  /** この周を始めた位置（m） */
  private runStartM = 0;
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
    this.decided = [];
    this.summonQueued = false;
    this.spinKind = 'normal';
    this.rebirthing = false;
    this.reels = [];
    this.cellRects = [];
    this.spinCount = 0;
    this.bossIds = new Map();

    const H = layout.gameHeight;
    // 背景はスロット台の列だけに敷く（右は戦場のカメラが写す）
    const bg = this.add.image(layout.machine.columnWidth / 2, H / 2, 'bg');
    this.bg = bg;
    this.fitBg();
    this.createMachineAndReels();
    this.createHud();
    // 横向きの戦場（専用のカメラで写す。メインのカメラの背景は戦場の下だけに切る）
    this.field = new FieldView(this, layout.field, marchCfg.field, FONT_DISPLAY, HUD_DEPTH, steamTheme);
    this.createButtons();

    // 開発・確認用：URLに ?m=300 のように付けると、その距離から始める（?floor=5 は 400m）
    const params = new URLSearchParams(location.search);
    const devFloor = Math.floor(Number(params.get('floor')) || 0);
    const devM = Number(params.get('m')) || (devFloor > 0 ? (devFloor - 1) * mPerFloor : 0);
    const metaFloor = startFloorFor(metaState, this.meta, () => false);
    const startM = resume ? (resume.run.relayM ?? (resume.run.floor - 1) * mPerFloor) : Math.max(0, devM || (metaFloor - 1) * mPerFloor);
    // 深く始めるときは、最初の金貨もその値段に合わせる
    if (!resume) this.coins += Math.round(slotData.startCoins * (floorCoinScale(spinCostCfg, floorOfM(startM)) - 1));
    this.runStartM = resume ? (resume.run.runStartM ?? (resume.run.runStartFloor - 1) * mPerFloor) : startM;
    this.sinceHigh = resume?.run.sinceHigh ?? 0;
    // 開発・確認用：?fx=thunder,cutin（回すたびに順に演出）、?wall=1（防壁を積んだ状態で始める）
    this.forcedEffects = (params.get('fx') ?? '').split(',').filter((x) => x);
    // 開発・確認用：?jackpot=gun,seven（回すたびに順に、その図柄で9マスそろえる）
    this.forcedJackpots = (params.get('jackpot') ?? '').split(',').filter((x) => symbolById.has(x));
    this.battle = new March(marchCfg, units, enemies, bossDefs, this.rng, startM);
    if (resume) {
      // 前に届いた距離と倒したボスは、続きから
      this.battle.maxFront = Math.max(this.battle.maxFront, (resume.run.distanceM ?? 0) * marchCfg.pxPerMeter);
      this.battle.midKills = resume.run.midKills;
      this.battle.bigKills = resume.run.bigKills;
    }
    this.battle.setModifiers(this.modifiers);
    this.applyStage(stageForFloor(floorOfM(startM), false));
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
    this.createMenu();
    this.fx = new ResultFx(this, layout.resultFx, FONT_DISPLAY, HUD_DEPTH + 2, 0);
    // 音：最初のタップで鳴らせるようにし、BGM を始める
    sfx.setVolume(getSettings(this.registry));
    sfx.unlockOn();
    sfx.setBgmMode('battle');
    sfx.startBgm();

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
      floor: floorOfM(b.relayM),
      farming: false,
      coins: this.coins,
      levels: { ...this.levels },
      runMaxFloor: floorOfM(b.distance),
      runStartFloor: floorOfM(this.runStartM),
      midKills: b.midKills,
      bigKills: b.bigKills,
      allies: [],
      distanceM: Math.floor(b.distance),
      relayM: Math.floor(b.relayM),
      runStartM: this.runStartM,
      sinceHigh: this.sinceHigh,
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
    const perFloor = expectedCoinsPerFloor(battleData as BattleConfig, enemies, idleFloor(floorOfM(b.distance), false));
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
    const events = this.rebirthing ? [] : this.battle.step(step * battleSpeed);
    this.handleBattleEvents(events);
    // オート：金貨が入って回せるようになったら、すぐ次を回す
    if (this.auto && !this.spinning && !this.autoTimer && !this.spinQueued && this.battle.fighting) this.autoNext();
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
    if (b.fighting && b.relayHp < b.maxRelayHp * 0.25) this.say('baseLow');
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
        this.stopReel(reelIndex, reel.pressIndex, 'slip');
      });
    });

  }

  private createButtons(): void {
    const b = layout.buttons;
    const t = steamTheme;
    // オート：ランプ付きのレバー（上がってランプが点いていれば ON）。準備の回数を回せるだけ回して、出撃する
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
    // 排出：高めの値段でリールを回し、揃い方でレア度が決まるユニットを出す
    this.summonBtn = new PlateButton(this, t, { x: b.betX, y: b.betY, w: b.betWidth, h: b.betHeight, label: '排出', font: FONT_DISPLAY, fontSize: b.betFontSize, depth: HUD_DEPTH }, () =>
      this.onSummonButton(),
    );
    // 中継の釜を前線の近くへ進める
    this.relayBtn = new PlateButton(
      this,
      t,
      { x: b.betX, y: b.relayY, w: b.betWidth, h: b.betHeight, label: '釜を前へ', font: FONT_DISPLAY, fontSize: b.relayFontSize, depth: HUD_DEPTH },
      () => this.moveRelay(),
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
  private nextCharge(): SpinCharge {
    // 画面を作っている途中（戦場がまだ無い）でも呼ばれる
    const b = this.battle;
    return spinCharge(spinCostCfg, {
      floor: floorOfM(b?.distance ?? 0),
      used: 0,
      left: 1,
      coins: this.coins,
      allies: b?.allyCount ?? 0,
      battle: true,
    });
  }

  /** 排出の値段（深いほど高い） */
  private get summonPrice(): number {
    return summonCost(summonCfg, this.battle?.distance ?? 0);
  }

  /** 中継の釜を進める値段 */
  private get relayPrice(): number {
    return relayMoveCost(marchCfg, this.battle?.distance ?? 0);
  }

  private refreshButtons(): void {
    this.autoSw.setOn(this.auto);
    const b = this.battle;
    const c = this.nextCharge();
    this.spinBtn.setLabel(this.spinning ? '止める' : this.spinQueued ? '待機' : '回す');
    this.spinBtn.setPrice(`1回 ${c.price}枚`, c.ok);
    if (!this.summonBtn || !b) return;
    const full = b.allyCount >= b.maxUnits;
    this.summonBtn.setLabel(full ? '満員' : this.summonQueued ? '排出 待ち' : `排出 ${this.summonPrice}枚`);
    this.relayBtn.setLabel(b.relayTarget() === null ? '釜は前線' : `釜を前へ ${this.relayPrice}枚`);
  }

  private toggleAuto(): void {
    this.auto = !this.auto;
    if (this.auto && !this.spinning) this.autoNext();
    if (this.auto && this.spinning) this.scheduleAutoStops();
    if (!this.auto) {
      this.autoTimer?.remove();
      this.autoTimer = null;
      // 回転中にオートを切ったら、残りのリールは手で止める
      this.clearStopTimers();
    }
    this.refreshButtons();
  }

  /** 排出できるか（空きがあって、金貨が足りる） */
  private canSummon(): boolean {
    const b = this.battle;
    return b.fighting && b.allyCount < b.maxUnits && this.coins >= this.summonPrice;
  }

  /**
   * オートの次の一手：空きがあれば排出、前線から離れすぎたら釜を進める、それ以外はふだんの回転。
   * ふだんの回転は、平均すると払った分より少し多く戻る
   */
  private autoNext(): void {
    if (!this.auto || this.spinning || this.rebirthing || !this.battle.fighting) return;
    const b = this.battle;
    if (this.canSummon()) {
      this.spin('summon');
      return;
    }
    // 釜が前線から遠く、排出1回ぶんを残して払えるなら、釜を進める
    const target = b.relayTarget();
    if (target !== null && target - b.relayPos >= marchCfg.relay.autoGapPx && this.coins >= this.relayPrice + this.summonPrice) {
      this.moveRelay();
    }
    // 空きがあるのに排出に足りないときは、ふだんの回転で稼ぐ。満員なら技のために回す
    if (this.nextCharge().ok) this.spin('normal');
  }

  /** 中継の釜を前線の近くへ */
  private moveRelay(): void {
    const b = this.battle;
    if (!b.fighting) return;
    if (b.relayTarget() === null) {
      this.showResultNote('釜はもう前線のそばにある');
      return;
    }
    const price = this.relayPrice;
    if (this.coins < price) {
      this.showResultNote(`金貨が足りない（釜を前へ ${price}枚）`);
      return;
    }
    if (!b.moveRelay()) return;
    this.coins -= price;
    sfx.play('wall');
    this.say('firstRelay');
    this.refreshButtons();
  }

  /** 排出のボタン：止まっていれば排出の回転。回っていれば、止まったあとに排出する */
  private onSummonButton(): void {
    if (this.spinning || this.spinQueued) {
      this.summonQueued = true;
      this.refreshButtons();
      return;
    }
    this.spin('summon');
  }

  /** 止まっていれば回す。回っていれば、左から順に1本止める */
  private onSpinButton(): void {
    if (!this.spinning) {
      this.spin();
      return;
    }
    const next = this.reels.findIndex((r, i) => r.isSpinning && this.decided[i] === null);
    if (next < 0) return;
    this.stopReel(next, this.reels[next].pressIndex, 'slip');
  }

  private spin(kind: 'summon' | 'normal' = 'normal'): void {
    if (this.spinning || this.rebirthing || this.reels.some((r) => !r.isIdle)) return;
    if (!this.battle.fighting) return;
    // ウェイト：前の回から minGameIntervalMs、止まってから afterStopMs たつまでは回らない（叩いておけば、明けたときに回る）
    const t = slotData.timing;
    const wait = Math.max(this.lastSpinAt + t.minGameIntervalMs, this.lastStopAt + (t.afterStopMs ?? 0)) - this.time.now;
    if (wait > 0) {
      if (kind === 'summon') this.summonQueued = true;
      if (!this.spinQueued) {
        this.spinQueued = this.time.delayedCall(wait, () => {
          this.spinQueued = null;
          const k = this.summonQueued ? 'summon' : kind;
          this.summonQueued = false;
          this.spin(k);
        });
      }
      this.refreshButtons();
      return;
    }
    let cost: number;
    if (kind === 'summon') {
      const b = this.battle;
      if (b.allyCount >= b.maxUnits) {
        this.showResultNote(`満員（最大 ${b.maxUnits} 体）`);
        this.refreshButtons();
        return;
      }
      cost = this.summonPrice;
      if (this.coins < cost) {
        this.showResultNote(`金貨が足りない（排出 ${cost}枚）`);
        this.refreshButtons();
        return;
      }
    } else {
      const charge = this.nextCharge();
      if (!charge.ok) {
        this.showResultNote(`金貨が足りない（1回 ${charge.price}枚）`);
        this.refreshButtons();
        return;
      }
      cost = charge.cost;
    }
    this.coins -= cost;
    this.spinKind = kind;
    this.summonQueued = false;
    this.lastSpinAt = this.time.now;
    sfx.play('lever');
    this.spinBtn.turn();
    this.autoTimer?.remove();
    this.autoTimer = null;
    this.spinning = true;
    this.spinCount++;
    this.decided = this.reels.map(() => null);
    // 開発・確認用：9マスそろう位置に止める
    const jp = this.forcedJackpots.shift();
    this.forcedStops = jp ? this.jackpotStops(jp) : null;
    this.say(kind === 'summon' ? 'firstSpawn' : 'firstSpin');
    // 排出の回は、窓の枠を金色に光らせて分かるようにする
    if (kind === 'summon') for (const col of this.cellRects) for (const rect of col) this.fx.stopFlash(rect);
    let stopped = 0;
    this.reels.forEach((reel, i) => {
      reel.start(() => {
        // 止まった列の窓が一瞬光る
        for (const rect of this.cellRects[i]) this.fx.stopFlash(rect);
        sfx.play('reelStop', i * 2);
        stopped++;
        if (stopped === this.reels.length) this.onAllStopped();
      });
    });
    if (this.auto) this.scheduleAutoStops();
    this.refreshButtons();
  }

  /** 開発・確認用：9マス全部がその図柄（か7）になる、リールごとの止める位置 */
  private jackpotStops(symbol: string): number[] | null {
    const stops = config.reels.map((strip) => {
      for (let s = 0; s < strip.length; s++) {
        if (visibleIndices(s, strip.length).every((i) => strip[i] === symbol || strip[i] === config.wild)) return s;
      }
      return -1;
    });
    return stops.every((s) => s >= 0) ? stops : null;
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
          this.stopReel(i, presses[i], 'travel');
        }),
      );
    });
  }

  /** 押した位置で止める（滑らせない） */
  private stopReel(reel: number, press: number, how: 'slip' | 'travel'): void {
    const stop = this.forcedStops?.[reel] ?? press;
    this.decided[reel] = stop;
    this.reels[reel].requestStop(stop, how);
  }

  private clearStopTimers(): void {
    for (const timer of this.stopTimers) timer.remove();
    this.stopTimers = [];
  }

  private onAllStopped(): void {
    this.clearStopTimers();
    this.spinning = false;
    this.lastStopAt = this.time.now;
    this.forcedStops = null;
    const grid = gridFromStops(
      config.reels,
      this.reels.map((r) => r.stop),
    );
    const result = evaluate(grid, config, symbols);
    this.applyResult(result);
    // 演出は出目の良さで選ぶ
    const forced = this.forcedEffects.shift();
    const effect = forced ? (presentationCfg.effects.find((e) => e.id === forced) ?? null) : pickEffect(presentationCfg, situationOf(result), this.rng);
    if (effect) this.playEffect(effect);
    this.refreshButtons();
    if (this.summonQueued) {
      // 回転中に「排出」を押していた
      this.autoTimer = this.time.delayedCall(slotData.timing.autoSpinIntervalMs, () => {
        this.autoTimer = null;
        this.summonQueued = false;
        this.spin('summon');
      });
      return;
    }
    if (this.auto) {
      this.autoTimer = this.time.delayedCall(slotData.timing.autoSpinIntervalMs * this.modifiers.autoTimeMult, () => {
        this.autoTimer = null;
        this.autoNext();
      });
    }
  }

  private applyResult(result: SpinResult): void {
    // 深い階層ほど、スロットで入る金貨も増える（値段と同じ倍率）
    const coins = Math.round(result.coins * floorCoinScale(spinCostCfg, floorOfM(this.battle.distance)));
    this.coins += coins;

    // 揃った線の窓を光らせる
    for (const win of result.lineWins) {
      for (const [reel, row] of config.lines[win.line]) this.flashCell(this.cellRects[reel][row]);
    }

    // 出目で何が起きたかを、光の玉で見せる
    const cellCenter = (reel: number, row: number) => ({ x: this.cellRects[reel][row].centerX, y: this.cellRects[reel][row].centerY });
    const hud = layout.hud;
    const coinTarget = { x: hud.left + 60, y: hud.rowY + 20 };
    let orb = 0;
    const cellsOf = (pred: (id: string) => boolean): [number, number][] => {
      const out: [number, number][] = [];
      result.grid.forEach((col, reel) => col.forEach((id, row) => pred(id) && out.push([reel, row])));
      return out;
    };
    const gearCells = cellsOf((id) => symbolById.get(id)?.role === 'coin');
    for (const [reel, row] of gearCells) this.fx.fly(cellCenter(reel, row), coinTarget, 'coin', orb++);
    if (coins > 0) sfx.play(result.wildLines > 0 || result.jackpot ? 'win' : 'coin');
    for (const [reel, row] of cellsOf((id) => symbolById.get(id)?.role === 'junk')) {
      this.fx.fly(cellCenter(reel, row), { x: hud.left + hud.barWidth / 2, y: hud.barY + hud.barHeight / 2 }, 'junk', orb++);
    }

    const inBattle = this.spinKind === 'normal';
    // 大当たりと7の線は、画面いっぱいで祝う
    if (result.jackpot) {
      sfx.playJingle('jackpot');
      this.celebrate('jackpot', inBattle ? bonusFx.jackpot.battleSub : undefined);
      this.say('bigStart');
    } else if (result.wildLines > 0) {
      sfx.playJingle('wild');
      this.celebrate('wild', inBattle ? bonusFx.wild.battleSub : undefined);
    } else if (result.lineWins.length >= 2 && !inBattle) {
      this.fx.showRole(`${result.lineWins.length}本 揃い！`, '#bfe4ff');
      sfx.play('rare');
    }

    if (inBattle) {
      this.applyBattleResult(result, coins, cellCenter, orb);
      return;
    }

    // 排出：出目の良さでレア度の抽選率が変わる。揃った線の図柄の種類（無ければランダム）
    const grade = summonGrade({ lineCount: result.lineWins.length, wildLines: result.wildLines, jackpot: result.jackpot !== null });
    const roll = rollSummonRank(
      summonCfg,
      { grade, jackpot: result.jackpot !== null, maxRank: this.maxRank, rateBonus: 0, upChance: this.modifiers.rankChance, sinceHigh: this.sinceHigh },
      this.rng,
    );
    this.sinceHigh = roll.sinceHigh;
    const best = [...result.summons].sort((a, b) => b.lines - a.lines)[0];
    const jackpotUnit = result.jackpot ? symbolById.get(result.jackpot)?.unit : undefined;
    // 揃った図柄があればそのユニットを summon.lineUnitChance の確率で。それ以外は全ユニット（図柄のない排出専用も含む）から
    const fromLine = best && this.rng.chance(summonCfg.lineUnitChance ?? 1) ? best.unit : undefined;
    const kind = jackpotUnit ?? fromLine ?? units[this.rng.int(0, units.length - 1)].id;
    const rank = roll.rank;
    const name = unitById.get(kind)?.name ?? kind;
    const f = this.battle.summon(kind, rank);
    const lines: string[] = [];
    if (f) {
      const top = rarityCfg.names.length - 1;
      sfx.play(rank >= top ? 'proto' : rank >= 3 ? 'merge' : 'spawn');
      const color = Number(rarityCfg.colors[rank] ?? layout.resultFx.colors.unit);
      const sym = symbols.find((x) => x.unit === kind)?.id;
      const win = result.lineWins.find((w) => w.symbol === sym) ?? result.lineWins[0];
      const [reel, row] = win ? config.lines[win.line][1] : [1, 1];
      this.fx.fly(cellCenter(reel, row), layout.resultFx.unitTarget, rank >= 2 ? color : 'unit', orb++);
      // 高いランクは、台の上に大きく
      if (rank >= 3 && !result.jackpot && result.wildLines === 0) this.fx.showRole(`★${rank} ${name}`, `#${color.toString(16).padStart(6, '0')}`);
      lines.push(`排出：${name}★${rank}${roll.pity ? '（天井）' : ''}`);
      if (rank >= 3) this.say('firstRank3');
      if (rank >= 4) this.say('firstProto');
    } else {
      lines.push('満員で出せなかった');
    }
    if (result.lineWins.length > 0) lines.push(`【${result.lineWins.length}本】`);
    if (coins > 0) lines.push(`金貨 +${coins}`);
    this.applyJunkAndJam(result, lines);
    const until = Math.min(summonCfg.pity.minRank, this.maxRank);
    lines.push(`★${until}以上まで あと${summonCfg.pity.every - this.sinceHigh}回`);
    this.resultText.setText(lines.join('　'));
    if (result.lineWins.length >= 2) this.say('firstPair');
    if (result.junk > 0) this.say('firstJunk');
    if (this.spinCount >= 3 && !this.auto) this.say('autoHint');
  }

  /** ガラクタは中継の釜を直す、歯車はボスのリールを止める（排出・ふだんで共通） */
  private applyJunkAndJam(result: SpinResult, lines: string[]): void {
    if (result.junk > 0 && this.battle.repair(result.junk) > 0) lines.push('釜を修理');
    // ボスがまだなら、出てきたときに効く
    const jam = result.grid.flat().reduce((n, id) => n + (bossJamBySymbol.get(id) ?? 0), 0);
    if (jam > 0 && this.battle.jamBoss(jam) > 0) {
      this.say('firstJam');
      sfx.play('jam');
      lines.push(`ボスのリールを ${this.battle.reservedJams || jam} 列止める`);
    }
  }

  /**
   * 戦闘中の回転：揃った図柄のユニットが技を撃つ（ユニットは増えない）。
   * 7の線は味方全員の攻撃を上げる。大当たりは全種類の技を大きく
   */
  private applyBattleResult(
    result: SpinResult,
    coins: number,
    cellCenter: (reel: number, row: number) => { x: number; y: number },
    orbStart: number,
  ): void {
    let orb = orbStart;
    const sk = marchCfg.skills!;
    const power = this.modifiers.skillMult;
    let absent = 0;
    const casts: { unit: string; lines: number; mult: number }[] = [];
    for (const x of result.summons) {
      if (this.battle.canCast(x.unit)) casts.push({ unit: x.unit, lines: x.lines, mult: 1 });
      else absent++;
    }
    if (result.jackpot) {
      // 大当たり：全種類の技を jackpotMult 倍で
      for (const u of units) {
        const c = casts.find((x) => x.unit === u.id);
        if (c) c.mult = sk.jackpotMult;
        else if (this.battle.canCast(u.id)) casts.push({ unit: u.id, lines: 1, mult: sk.jackpotMult });
      }
    }
    const names: string[] = [];
    casts.forEach((c, i) => {
      // 技は少しずつずらして撃つ（重なると見えにくい）
      this.time.delayedCall(i * 220, () => this.battle.castSkill(c.unit, c.lines, power * c.mult));
      const def = unitById.get(c.unit);
      const skillName = def?.skill?.name ?? c.unit;
      names.push(c.lines >= 2 ? `${skillName}×${c.lines}` : skillName);
      const sym = symbols.find((x) => x.unit === c.unit)?.id;
      const win = result.lineWins.find((w) => w.symbol === sym);
      if (win) {
        const [reel, row] = config.lines[win.line][1];
        this.fx.fly(cellCenter(reel, row), layout.resultFx.unitTarget, 'unit', orb++);
      }
    });
    if (result.wildLines > 0 || result.jackpot) this.battle.rally(result.jackpot ? 2 : result.wildLines);
    if (casts.length > 0 && !result.jackpot && result.wildLines === 0) {
      this.fx.showRole(names.length === 1 ? `${names[0]}！` : `${names.length}連の技！`, '#ffd36b');
      sfx.play(casts.length >= 2 ? 'rare' : 'win');
    }

    const lines: string[] = [];
    if (names.length > 0) lines.push('技：' + names.join('・'));
    if (result.wildLines > 0 || result.jackpot) lines.push('全軍の攻撃が上がった');
    if (absent > 0) lines.push('揃ったが、そのユニットがいない');
    else if (casts.length === 0) lines.push('揃わず');
    if (coins > 0) lines.push(`金貨 +${coins}`);
    this.applyJunkAndJam(result, lines);
    this.resultText.setText(lines.join('　'));
    if (casts.length > 0) this.say('firstSkill');
  }

  private flashCell(rect: Phaser.Geom.Rectangle): void {
    const g = this.add.rectangle(rect.centerX, rect.centerY, rect.width, rect.height).setStrokeStyle(5, 0xffd34d).setDepth(HUD_DEPTH);
    this.tweens.add({ targets: g, alpha: { from: 1, to: 0 }, duration: 900, repeat: 1, onComplete: () => g.destroy() });
  }

  /** 大当たり・7の線の祝い：白い光 → 揺れ → 光の筋の上に題字が飛びこむ → 金貨が降る */
  private celebrate(type: CelebrateKind, subOverride?: string): void {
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
      .text(W / 2, H / 2 + c.titleSize * 0.55, subOverride ?? c.sub, { fontFamily: FONT_DISPLAY, fontSize: `${c.subSize}px`, color: '#fff4d6', stroke: '#000', strokeThickness: 8 })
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
    if (!def || stage === this.stage) return;
    this.stage = stage;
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
        case 'milestone':
          sfx.play('floorClear');
          break;
        case 'bossDown':
          sfx.play('floorStart');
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
        case 'rally':
          sfx.play('heal');
          break;
        case 'skill':
          sfx.play(e.kind === 'spider_tank' || e.kind === 'heavy_mech' ? 'explode' : e.kind === 'tesla' ? 'strike' : 'cannon');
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
          this.bossIds.delete(e.id);
          break;
        }
        case 'baseHit':
          this.field.camera.shake(80, 0.004);
          this.say('firstBaseHit');
          break;
        case 'milestone': {
          // 100m ごと：ステージ（背景）が変わり、転生できるかの案内
          this.showBanner(`${e.m}m`, '#f0d9a8');
          this.applyStage(stageForFloor(floorOfM(e.m), false));
          if (canRebirthManually(metaCfg, floorOfM(e.m), floorOfM(this.runStartM))) this.say('canRebirth');
          if (e.m === mPerFloor) this.say('floorClear1');
          break;
        }
        case 'bossDown': {
          const big = e.bossType === 'big';
          this.showBanner(`${big ? '番人' : '定刻列車'} 撃破！\n${e.m}m の先へ`, '#f5c96a');
          this.say(big ? 'bigBossDefeat' : 'midBossDefeat');
          sfx.setBgmMode('battle');
          this.applyStage(stageForFloor(floorOfM(e.m), false));
          break;
        }
        case 'relayMoved':
          this.showBanner(`中継の釜 ${Math.floor(e.m)}m へ`, '#d9c7a0');
          break;
        case 'bossSpawn':
          this.bossIds.set(e.id, e.bossType);
          sfx.setBgmMode('boss');
          this.showBanner(e.bossType === 'big' ? `大ボス\n${e.name}` : `中ボス\n${e.name}`, '#ff9a7a');
          if (e.bossType === 'big') this.applyStage(stageForFloor(1, true));
          this.say(e.bossType === 'big' ? 'bigBossStart' : 'midBossStart');
          if (e.bossType === 'mid') this.say('midBossFirst');
          break;
        case 'bossSpecial':
          if (this.bossIds.get(e.id) === 'mid') this.say('bossSpecial');
          break;
        case 'defeat':
          this.battleView.clear();
          this.bossIds.clear();
          // 拠点が壊れたら（ボスに負けても）、塔が一日を巻き戻す（転生）
          this.showBanner(e.bossFailed ? 'ボスの前で倒れた' : '中継の釜が壊された', '#ff7a5c');
          this.say('rebirthDefeat');
          this.beginRebirth(false);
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
        roles: symbols.map((x) => ({ name: x.name, coins: 0, note: help.roleNotes[x.id] ?? '' })),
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
        const runMax = floorOfM(this.battle.distance);
        if (!canRebirthManually(metaCfg, runMax, floorOfM(this.runStartM))) {
          const why = runMax < metaCfg.manualMinFloor ? `${(metaCfg.manualMinFloor - 1) * mPerFloor}mから` : `あと${mPerFloor}m進むと`;
          return { ok: false, label: `帰還（${why}）` };
        }
        return { ok: true, label: `帰還する（結晶 +${gemsFor(metaCfg, this.runSummary(true)).total}）` };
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
    const b = this.battle;
    return { maxFloor: floorOfM(b.distance), midBosses: b.midKills, bigBosses: b.bigKills, coins: this.coins, manual, distanceM: Math.floor(b.distance) };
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
    // 金貨が増減したら、値段の色（足りる／足りない）も変わる
    if (!this.spinning) this.refreshButtons();
    this.floorText.setText(`${Math.floor(b.distance)}m`);
    this.baseBar.width = layout.hud.barWidth * Math.max(0, b.relayHp / b.maxRelayHp);
    this.field.setBaseDamage(b.relayHp / b.maxRelayHp);
    this.field.setBaseX(this.field.toWorld(marchCfg.field.laneLeft, marchCfg.field.baseY - b.relayPos).x);
    this.baseText.setText(`中継の釜 ${Math.ceil(b.relayHp)} / ${b.maxRelayHp}`);
    const nb = b.nextBoss;
    this.unitText.setText(`ユニット ${b.allyCount}/${b.maxUnits}　${nb.type === 'big' ? '大ボス' : '中ボス'} ${nb.m}m`);
    const stageName = stageDefs[this.stage]?.name ?? '';
    const until = Math.min(summonCfg.pity.minRank, this.maxRank);
    this.slotInfoText.setText(`${stageName}　★${until}以上まで あと${summonCfg.pity.every - this.sinceHigh}回`);
  }
}
