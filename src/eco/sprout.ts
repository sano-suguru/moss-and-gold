/**
 * Ecology のメソッド：ちびキノコ（Kind.Sprout）。
 *
 * 見せたい場面：
 *  1. キノコの森のマイコニドが、育ちきった大キノコの根元からちびキノコを3〜4匹産み、列を連れて森の端へ歩き出す（myconidBrood）。
 *     ちびキノコは親か、すぐ前の子のあとを追い、一列になってよちよち歩く。
 *  2. 森の端に着くと、子らはまわりに散って根を下ろし、体の養分をそのまま大キノコにする。森はこうして外へ広がる
 *     （大キノコがひとりでに生え増えるのは森の芽のまわりだけ。src/eco/grove.ts）。
 *  3. 近くに大きな生き物（コボルトや冒険者より強い者）か、狩りに来た大ネズミ・大トカゲが来ると「!」と驚いて散り散りに逃げ、いちばん近い大キノコの傘の下に隠れて、しばらくじっとする。
 *     傘の北側に入るので、描くと傘に隠れる（src/creatureView.ts の大キノコの重ね方）。
 *
 *  4. 狩られる：大ネズミが追いかけて食べ（ratHuntSprout）、夜のコウモリがさらい（batHuntMoth）、水際の大ガエルの舌とクモの巣が捕まえ、
 *     足もとのアリがかじる（sprout の中）。傘の下に隠れきった子（sproutHidden）は、どれにも見つからない。
 *     食べられた子は根を下ろさないので、狩る者の多い森は広がりにくい。
 *
 * 食べずに、生まれたときの体だけで歩く。根を下ろせないまま SPROUT_LIFE たつと、体は土に返る（死骸は残さない）。
 * 状態（st）：0 列について歩く、1 傘の下に隠れる、2 根を下ろす所へ歩く。ref は親のマイコニド、ref2 は列の何番目か、tx・ty は向かう先、
 * lure は最後に驚かされた相手、lureAt はその相手に驚かなくなる終わり（生き物の更新の通し番号）。
 * 親のマイコニドは、列を連れて歩く間、ref2 に向かう先のマス＋1 を持つ。
 */
import { type Cr, DAY_TICKS_ECO, DIR16, Ecology, Kind, SPEC, STR, ih, sq } from '../ecology';
import { TILE } from '../mapgen';
import { GROVE_R, SHROOM_MAX } from './grove';

/** ダンジョン全体の数の上限 */
export const SPROUT_CAP = 24;
/** 一度に産む数（3か4） */
const BROOD_MIN = 3;
/** 次に産めるまでの、生き物の更新の回数（ダンジョン全体で一つ。lastArrival[Kind.Sprout]） */
const BROOD_COOL = 400;
/** 産むのに使う大キノコ：この大きさ以上で、産んだあともこの半分は残す */
const BROOD_SHROOM = SHROOM_MAX * 0.75;
/** 根を下ろせないまま、これだけたつと土に返る（tick） */
const SPROUT_LIFE = DAY_TICKS_ECO;
/** 驚く距離（px） */
const SPROUT_SEE = 2.5 * TILE;
/** 隠れて出てきたあと、同じ相手にはこの回数だけ驚かない（生き物の更新の回数。同じ相手に驚き続けて、根を下ろせないまま土に返らないように） */
const SPROUT_CALM = 300;
/** 傘の下に隠れている長さ（生き物の更新の回数） */
const SPROUT_HIDE = 90;
/** 隠れる大キノコを探す距離（マス） */
const SHELTER_R = 6;
/** 大ネズミがちびキノコを追う距離（マス）と、追うのをやめる腹の満ち具合（胃の大きさの割合） */
const HUNT_R = 4;
const RAT_HUNT_FULL = 0.6;
/** すぐそばのアリにかじられるくじ（生き物の更新ごとに 1 / この数） */
const ANT_BITE = 15;
/** 列の間あい（px） */
const LINE_GAP = 11;
/** 親が森の端へ向かう道のりの、近い方と遠い方の目安（マス） */
const EDGE_MIN = 4;
const EDGE_MAX = 10;
/** 驚く相手の強さ（STR）の下限。アリやネズミのような小物には驚かない（森の下草を食べに来るアリに驚き続けて、根を下ろせない） */
const STARTLE_STR = 3;
/** 小物でも驚いて逃げる相手：ちびキノコを狩る大ネズミと大トカゲ（アリは驚かずにかじられる） */
const HUNTERS = new Set<number>([Kind.Rat, Kind.Lizard]);
/** ちびキノコが驚かない者：キノコの仲間と、体を持たない者 */
const CALM = new Set<number>([Kind.Sprout, Kind.Myconid, Kind.Wisp, Kind.Moth, Kind.Ghost, Kind.Slime, Kind.Thrall]);

/** 列を連れて向かう森の端：森の中の、大キノコから4マスの内で、子らが根を下ろせるマス。親から EDGE_MIN〜EDGE_MAX マスで、森の芽から遠いものほどよい */
function edgeTarget(e: Ecology, c: Cr, gx: number, gy: number): number {
  const m = e.w.map;
  const home = e.regionOf(e.tileOf(c.x, c.y));
  const x0 = Math.floor(c.x / TILE);
  const y0 = Math.floor(c.y / TILE);
  let best = -1;
  let bv = -1;
  for (let i = 0; i < 30; i++) {
    const h = ih(c.id, e.step, 0x7a1 + i);
    const x = gx + ((h & 255) % (2 * GROVE_R + 1)) - GROVE_R;
    const y = gy + (((h >>> 8) & 255) % (2 * GROVE_R + 1)) - GROVE_R;
    if (x < 1 || y < 1 || x >= m.w - 1 || y >= m.h - 1) continue;
    const d = Math.abs(x - x0) + Math.abs(y - y0);
    if (d < EDGE_MIN || d > EDGE_MAX) continue;
    const k = y * m.w + x;
    if (e.rootGrove(k) < 0 || e.regionOf(k) !== home) continue;
    let near = false;
    for (let dy = -4; dy <= 4 && !near; dy++) for (let dx = -4; dx <= 4 && !near; dx++) near = e.shrooms.has(k + dy * m.w + dx);
    if (!near) continue;
    const v = Math.abs(x - gx) + Math.abs(y - gy);
    if (v > bv) {
      bv = v;
      best = k;
    }
  }
  return best;
}

/**
 * マイコニドが子を産み、列を連れて森の端へ歩く（myconid の初めに呼ぶ）。この回の行動をこれで済ませたら true
 */
export function myconidBrood(this: Ecology, c: Cr): boolean {
  const m = this.w.map;
  const s = SPEC[Kind.Myconid];
  if (c.ref2 > 0) {
    const k = c.ref2 - 1;
    const tx = (k % m.w) * TILE + 8;
    const ty = Math.floor(k / m.w) * TILE + 8;
    // 遅れた子を待つ（いちばん後ろの子が3マスより離れたら立ち止まる）
    let lag = 0;
    for (const o of this.list) if (o.k === Kind.Sprout && !o.dead && o.ref === c.id && o.st === 0) lag = Math.max(lag, sq(o.x - c.x) + sq(o.y - c.y));
    const near = sq(tx - c.x) + sq(ty - c.y) < 12 * 12;
    if (near || c.actT > 1800 || this.unreachable(c) >= 2) {
      // 着いた：子らは散って根を下ろす。親はまた自分の行き先を探す
      c.ref2 = 0;
      c.tx = -1;
      c.act = 0;
      return true;
    }
    if (lag > 3 * TILE * 3 * TILE) {
      c.act = 0;
      return true;
    }
    c.act = 1;
    this.goTo(c, tx, ty, s.speed * 0.8);
    return true;
  }
  if (this.step % 20 !== c.id % 20 || !this.groves.length || this.counts[Kind.Sprout] + BROOD_MIN + 1 > SPROUT_CAP) return false;
  if (this.step - (this.lastArrival[Kind.Sprout] ?? -1e9) < BROOD_COOL) return false;
  const x0 = Math.floor(c.x / TILE);
  const y0 = Math.floor(c.y / TILE);
  const g = this.groves.find((q) => Math.max(Math.abs(q.x - x0), Math.abs(q.y - y0)) <= GROVE_R);
  if (!g) return false;
  // 3マスの内の、育ちきった大キノコ
  let mother = -1;
  for (let dy = -3; dy <= 3 && mother < 0; dy++)
    for (let dx = -3; dx <= 3; dx++) {
      const sh = this.shrooms.get((y0 + dy) * m.w + x0 + dx);
      if (sh && sh.s >= BROOD_SHROOM) {
        mother = sh.k;
        break;
      }
    }
  if (mother < 0) return false;
  const target = edgeTarget(this, c, g.x, g.y);
  if (target < 0) return false;
  const sh = this.shrooms.get(mother)!;
  const body = SPEC[Kind.Sprout].body;
  const n = Math.min(BROOD_MIN + (ih(c.id, this.step, 0x7a3) & 1), Math.floor((sh.s - BROOD_SHROOM / 2) / body));
  if (n < BROOD_MIN) return false;
  sh.s -= n * body;
  const mx = (mother % m.w) * TILE + 8;
  const my = Math.floor(mother / m.w) * TILE + 10;
  for (let i = 0; i < n; i++) {
    this.originNext = 'born';
    const kid = this.spawn(Kind.Sprout, mx + ((i % 3) - 1) * 5, my + Math.floor(i / 3) * 4, body, 0);
    kid.ref = c.id;
    kid.ref2 = i;
    kid.hx = mx;
    kid.hy = my;
  }
  this.counts[Kind.Sprout] += n;
  this.lastArrival[Kind.Sprout] = this.step;
  c.ref2 = target + 1;
  c.actT = 0;
  c.act = 0;
  this.record('settle', { t: this.w.tick, k: Kind.Sprout, id: c.id, ev: 'brood', n, x: Math.round(c.x), y: Math.round(c.y) } as never);
  if (this.step - (this.lastLogged[978] ?? -1e9) > 3000) {
    this.lastLogged[978] = this.step;
    this.log(c.x, c.y, `${g.named ? g.name : '森'}のマイコニドが大キノコの根元からちびキノコを${n}匹産み、列を連れて森の端へ歩き出した`);
  }
  return true;
}

/** いちばん近い大キノコの、傘の下の位置（SHELTER_R マスの内。なければ null） */
function shelter(e: Ecology, c: Cr): { x: number; y: number } | null {
  const W = e.w.map.w;
  let best: { x: number; y: number } | null = null;
  let bd = SHELTER_R * TILE * SHELTER_R * TILE;
  for (const sh of e.shrooms.values()) {
    // 傘の北側（柄の根元のすぐ上）。個体ごとに少し左右へずらし、何匹か並んで隠れられるように
    const x = (sh.k % W) * TILE + 6 + (c.id % 5);
    const y = Math.floor(sh.k / W) * TILE + 4;
    const d = sq(x - c.x) + sq(y - c.y);
    if (d < bd) {
      bd = d;
      best = { x, y };
    }
  }
  return best;
}

/** 近くにいる、驚く相手（いなければ null） */
function threat(e: Ecology, c: Cr): Cr | null {
  let t: Cr | null = null;
  let bd = SPROUT_SEE * SPROUT_SEE;
  e.nearby(c.x, c.y, 4, (o) => {
    if (o.dead || o.away || o.caught || CALM.has(o.k) || (STR[o.k] < STARTLE_STR && !HUNTERS.has(o.k)) || o.sleep > 0 || (o.id === c.lure && e.step < c.lureAt)) return;
    const d = sq(o.x - c.x) + sq(o.y - c.y);
    if (d < bd) {
      bd = d;
      t = o;
    }
  });
  return t;
}

/** 傘の下に隠れきったちびキノコか（隠れる所に着いている。狩る者はこれを見つけられない） */
export function sproutHidden(this: Ecology, o: Cr): boolean {
  return o.k === Kind.Sprout && o.st === 1 && sq(o.tx - o.x) + sq(o.ty - o.y) < 6 * 6;
}

/**
 * 腹を空かせた大ネズミが、近くの見えているちびキノコを追いかけて食べる（すぐそばならその場で食べ、HUNT_R マスの内なら追う）。
 * この回の行動をこれで済ませたら true。追い始めたときに記録する（追っている子は ref2 に、子の番号＋1）
 */
export function ratHuntSprout(this: Ecology, c: Cr): boolean {
  const s = SPEC[Kind.Rat];
  if (c.food >= s.cap * RAT_HUNT_FULL || c.st === 11 || c.st === 8) return false;
  let prey: Cr | null = null;
  let bd = HUNT_R * TILE * HUNT_R * TILE;
  this.nearby(c.x, c.y, HUNT_R, (o) => {
    if (o.k !== Kind.Sprout || o.dead || o.caught || this.sproutHidden(o)) return;
    const d = sq(o.x - c.x) + sq(o.y - c.y);
    if (d < bd) {
      bd = d;
      prey = o;
    }
  });
  if (!prey) return false;
  const p = prey as Cr;
  if (bd < 9 * 9) {
    this.eat(c, p);
    return true;
  }
  if (c.lure !== p.id) {
    c.lure = p.id;
    this.record('settle', { t: this.w.tick, k: Kind.Rat, id: c.id, ev: 'huntSprout', n: p.id, x: Math.round(c.x), y: Math.round(c.y) } as never);
  }
  c.act = 1;
  this.moveToward(c, p.x, p.y, s.speed * 1.15);
  return true;
}

export function sprout(this: Ecology, c: Cr): void {
  const s = SPEC[Kind.Sprout];
  if (this.w.tick - c.bornAt > SPROUT_LIFE) {
    this.die(c, 'old');
    return;
  }
  // 足もとのアリにかじられる（隠れきった子は見つからない）
  if (!this.sproutHidden(c) && ih(c.id, this.step, 0x7ad) % ANT_BITE === 0) {
    let ant: Cr | null = null;
    this.nearby(c.x, c.y, 1, (o) => {
      if (!ant && o.k === Kind.Ant && !o.dead && !o.caught && !o.away && o.sleep <= 0 && sq(o.x - c.x) + sq(o.y - c.y) < 8 * 8) ant = o;
    });
    if (ant) {
      this.eat(ant as Cr, c);
      return;
    }
  }
  const foe = threat(this, c);
  if (c.st === 1) {
    // 傘の下でじっとする。驚く相手がまだいれば隠れ続ける
    if (foe) c.actT = Math.min(c.actT, SPROUT_HIDE / 2);
    if (c.actT < SPROUT_HIDE) {
      c.act = this.goTo(c, c.tx, c.ty, s.speed * 1.6) ? 0 : 1;
      return;
    }
    c.st = 0;
    c.lureAt = this.step + SPROUT_CALM;
  } else if (foe) {
    // 驚いて、いちばん近い傘の下へ逃げ込む（無ければ相手から離れる）
    const sp = shelter(this, c);
    this.fxMarks.push({ t: this.w.tick, id: c.id, m: '!' });
    c.lure = (foe as Cr).id;
    if (sp) {
      c.st = 1;
      c.actT = 0;
      c.tx = sp.x;
      c.ty = sp.y;
      this.record('settle', { t: this.w.tick, k: Kind.Sprout, id: c.id, ev: 'hide', n: (foe as Cr).k, x: Math.round(c.x), y: Math.round(c.y) } as never);
      c.act = 1;
      this.goTo(c, c.tx, c.ty, s.speed * 1.6);
    } else {
      c.act = 1;
      this.moveToward(c, c.x * 2 - (foe as Cr).x, c.y * 2 - (foe as Cr).y, s.speed * 1.4);
    }
    return;
  }
  const parent = this.byId.get(c.ref);
  const leading = parent && !parent.dead && parent.k === Kind.Myconid && parent.ref2 > 0;
  if (leading) {
    // 列：すぐ前の子（隠れていない者）のあとを、いなければ親のあとを追う
    c.st = 0;
    let lead: Cr = parent;
    for (const o of this.list) if (o.k === Kind.Sprout && !o.dead && o.ref === c.ref && o.st === 0 && o.ref2 < c.ref2 && (lead === parent || o.ref2 > lead.ref2)) lead = o;
    const d = sq(lead.x - c.x) + sq(lead.y - c.y);
    if (d > LINE_GAP * LINE_GAP) {
      c.act = 1;
      if (d > 3 * TILE * 3 * TILE) this.goTo(c, lead.x, lead.y, s.speed * 1.3);
      else this.moveToward(c, lead.x, lead.y, s.speed);
    } else c.act = 0;
    return;
  }
  // 根を下ろす所を探して歩く
  const m = this.w.map;
  const here = this.tileOf(c.x, c.y);
  if (c.st !== 2 || ih(c.id, this.step, 0x7a5) % 30 === 0) {
    const x0 = Math.floor(c.x / TILE);
    const y0 = Math.floor(c.y / TILE);
    let pick = -1;
    for (let i = 0; i < 12 && pick < 0; i++) {
      const h = ih(c.id, this.step, 0x7a7 + i);
      const k = (y0 + ((h & 7) % 7) - 3) * m.w + x0 + (((h >>> 3) & 7) % 7) - 3;
      if (k >= 0 && k < m.solid.length && this.rootGrove(k) >= 0) pick = k;
    }
    if (pick >= 0) {
      c.st = 2;
      c.tx = (pick % m.w) * TILE + 8;
      c.ty = Math.floor(pick / m.w) * TILE + 8;
    } else if (c.st !== 2) {
      // 根を下ろせる所が見つからなければ、生まれた大キノコのまわりをうろつく
      if (sq(c.hx - c.x) + sq(c.hy - c.y) > 6 * TILE * 6 * TILE) {
        c.act = 1;
        this.goTo(c, c.hx, c.hy, s.speed);
      } else if (ih(c.id, this.step >> 3, 0x7a9) % 3 === 0) {
        const j = DIR16[ih(c.id, this.step >> 3, 0x7ab) & 15];
        c.act = 1;
        this.tryMove(c, j[0] * s.speed * 0.6, j[1] * s.speed * 0.6);
      } else c.act = 0;
      return;
    }
  }
  const tk = this.tileOf(c.tx, c.ty);
  if (here === tk) {
    const g = this.rootGrove(tk);
    if (g < 0) {
      c.st = 0;
      return;
    }
    this.rootShroom(tk, c.body + c.food, g);
    this.record('settle', { t: this.w.tick, k: Kind.Sprout, id: c.id, ev: 'root', x: Math.round(c.x), y: Math.round(c.y) } as never);
    c.body = 0;
    c.food = 0;
    this.die(c, 'planted');
    return;
  }
  c.act = 1;
  this.goTo(c, c.tx, c.ty, s.speed);
  if (this.unreachable(c) >= 2) c.st = 0;
}

declare module '../ecology' {
  interface Ecology {
    myconidBrood: typeof myconidBrood;
    sprout: typeof sprout;
    sproutHidden: typeof sproutHidden;
    ratHuntSprout: typeof ratHuntSprout;
  }
}

Object.assign(Ecology.prototype, { myconidBrood, sprout, sproutHidden, ratHuntSprout });
