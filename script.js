/* Mercedes Fish Port DES
 * II-A event calendar, entity streams and resource dispatch
 * II-B Erlang-C and Little's Law
 * II-C input units, service distributions and seeded streams
 * II-D time integrals, replication statistics and Student-t intervals
 * II-E trace and stationary M/M/c verification
 * II-F presets and replication runner
 */
'use strict';

const BASE = Object.freeze({
  lambda: 6, unload: 25, c: 3, b: 2, buyer: 20, distribution: 'lognormal',
  cv: 0.5, buyerCV: 0.5, behavior: 'depart', hours: 12, reps: 30, seed: 2026
});
const STUDY_PRESETS = [
  { name: 'Baseline', short: 'Baseline', guide: 'The illustrative baseline uses 6 boats per hour, 3 unloading berths, and 2 buyer stations.', values: {} },
  { name: '+1 Unloading Space', short: '+1 berth', guide: 'Open a fourth unloading berth to see if boats wait less.', values: { c: 4 } },
  { name: '+25% Unloading Speed', short: '+25% speed', guide: 'Reduce the average unloading time from 25 to 20 minutes.', values: { unload: 20 } },
  { name: 'Oversupply / Prolonged Buyer Negotiation', short: 'Oversupply', guide: 'Test 28 minutes per sale with more variation in negotiation times.', values: { buyer: 28, buyerCV: 0.75 } }
];
const PRESETS = [
  ...STUDY_PRESETS,
  { name: 'Fewer boat arrivals', short: '4 boats/h', guide: 'Test 4 arrivals per hour, or 15 minutes between boats on average.', values: { lambda: 4 } },
  { name: 'More boat arrivals', short: '8 boats/h', guide: 'Test 8 arrivals per hour, or 7.5 minutes between boats on average.', values: { lambda: 8 } },
  { name: 'Longer negotiation', short: '24 min per sale', guide: 'Test an average of 24 minutes per sale with baseline variability.', values: { buyer: 24 } },
  { name: 'Prolonged negotiation', short: '28 min per sale', guide: 'Test an average of 28 minutes per sale with baseline variability.', values: { buyer: 28 } }
];
const DEMO_COMPARISONS = {
  arrivals: {
    indices: [4, 0, 5], key: 'lambda', inputLabel: 'Boats per hour',
    description: 'Test 4, 6, and 8 boats per hour. With 6 boats per hour, there are 10 minutes between arrivals on average.'
  },
  negotiation: {
    indices: [0, 6, 7], key: 'buyer', inputLabel: 'Minutes per sale',
    description: 'Test 20, 24, and 28 minutes per sale. The variability in negotiation times stays at the baseline level.'
  }
};
const EVENTS = ['BoatArrival', 'UnloadStart', 'UnloadEnd', 'BuyerArrival', 'BuyerStart', 'BuyerEnd', 'BoatDeparture'];
const LIVE_BUYER_DEMAND = Object.freeze({ openingBuyers: 0, buyersPerHour: 7 });
const BOAT_ANIMATION_MS = 1300;
const BOAT_SPACING_MS = BOAT_ANIMATION_MS / 4;
const BUYER_ENTRY_MS = 900;
const BUYER_EXIT_MS = 720;
const BUYER_TURN_MS = 150;
const BUYER_WALK_SPACING_MS = 270;
const RANGE = {
  lambda: [0, 120, 0.1], unload: [0.1, 180, 0.1], c: [1, 12, 1], b: [1, 12, 1],
  buyer: [0.1, 180, 0.1], cv: [0, 2, 0.05], buyerCV: [0, 2, 0.05],
  hours: [0.01, 48, 0.01], reps: [2, 200, 1], seed: [0, 4294967295, 1]
};
const fmt = (v, digits = 2) => Number.isFinite(v) ? v.toFixed(digits) : '—';
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const meanOf = (sum, count) => count ? sum / count : null;
const preset = (index, overrides = {}) => ({ ...BASE, ...PRESETS[index].values, ...overrides });

function randomStream(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let x = Math.imul(state ^ state >>> 15, state | 1);
    x ^= x + Math.imul(x ^ x >>> 7, x | 61);
    return (((x ^ x >>> 14) >>> 0) + 0.5) / 4294967296;
  };
}

function replicationSeed(base, index) {
  let x = (base + Math.imul(index + 1, 0x9E3779B9)) >>> 0;
  x = Math.imul(x ^ x >>> 16, 0x85EBCA6B);
  x = Math.imul(x ^ x >>> 13, 0xC2B2AE35);
  return (x ^ x >>> 16) >>> 0;
}

const exponential = (mean, rng) => -mean * Math.log1p(-rng());

function serviceTime(mean, cv, distribution, rng) {
  if (distribution === 'deterministic') return mean;
  if (distribution === 'exponential') return exponential(mean, rng);
  const variance = Math.log1p(cv * cv);
  const normal = Math.sqrt(-2 * Math.log(rng())) * Math.cos(2 * Math.PI * rng());
  return Math.exp(Math.log(mean) - variance / 2 + Math.sqrt(variance) * normal);
}

class Calendar {
  items = [];
  sequence = 0;

  static precedes(a, b) {
    return a.time < b.time || (a.time === b.time && a.sequence < b.sequence);
  }

  push(time, type, boat, station, version) {
    const item = { time, type, boat, station, version, sequence: this.sequence++ };
    let i = this.items.length;
    this.items.push(item);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!Calendar.precedes(item, this.items[parent])) break;
      this.items[i] = this.items[parent];
      i = parent;
    }
    this.items[i] = item;
  }

  peek() { return this.items[0]; }

  pop() {
    const first = this.peek();
    const tail = this.items.pop();
    if (!this.items.length) return first;
    let i = 0;
    while (i * 2 + 1 < this.items.length) {
      let child = i * 2 + 1;
      if (child + 1 < this.items.length && Calendar.precedes(this.items[child + 1], this.items[child])) child++;
      if (!Calendar.precedes(this.items[child], tail)) break;
      this.items[i] = this.items[child];
      i = child;
    }
    this.items[i] = tail;
    return first;
  }
}

class Queue {
  items = [];
  head = 0;
  get length() { return this.items.length - this.head; }
  at(i) { return this.items[this.head + i]; }
  push(value) { this.items.push(value); }
  shift() {
    const value = this.items[this.head++];
    if (this.head > 256 && this.head * 2 > this.items.length) {
      this.items = this.items.slice(this.head);
      this.head = 0;
    }
    return value;
  }
}

class Port {
  constructor(params, { live = false, warm = 0, verify = false, demand = null, animationClock = () => globalThis.performance.now() } = {}) {
    this.p = { ...params };
    this.live = live;
    this.animationClock = animationClock;
    this.verify = verify;
    this.warm = warm;
    this.end = warm + params.hours * 60;
    this.t = 0;
    this.calendar = new Calendar();
    this.arrivalRng = randomStream(params.seed);
    this.unloadRng = randomStream(params.seed ^ 0xA341316C);
    this.buyerRng = randomStream(params.seed ^ 0xC8013EA4);
    this.queue = new Queue();
    this.buyerQueue = new Queue();
    this.buyerDemand = verify ? null : demand;
    this.customerQueue = this.buyerDemand ? new Queue() : null;
    this.customersArrived = 0;
    this.lastCustomerId = 0;
    this.berths = [];
    this.stations = [];
    this.boats = live ? new Map() : null;
    this.trace = [];
    this.series = [];
    this.markers = [];
    this.recent = [];
    this.lastBoatAnimation = { arriving: -Infinity, departed: -Infinity };
    this.buyerMoves = this.live && this.buyerDemand ? new Map() : null;
    this.buyerMoveStarts = this.buyerMoves ? new Map() : null;
    this.version = 0;
    this.lastUnloadId = 0;
    this.lastBuyerTicket = 0;
    this.tickets = 0;
    this.arrived = this.arrivalCount = this.sales = this.departs = this.active = 0;
    this.openBerths = this.openBuyers = this.busy = this.buyerBusy = 0;
    this.waitSum = this.waitCount = this.buyerSum = this.buyerCount = this.staySum = 0;
    this.portCount = this.portTime = this.maxQueue = 0;
    this.queueArea = this.busyArea = this.buyerArea = this.buyerBusyArea = this.portArea = 0;
    this.portOccupancy = 0;
    this.parts = [0, 0, 0, 0];
    this.checks = { entities: true, fcfs: true, capacity: true, estimators: true };
    this.resize(this.berths, params.c);
    this.resize(this.stations, params.b);
    this.countOpen();
    this.nextArrival();
    if (this.buyerDemand) {
      this.customerRng = randomStream(params.seed ^ 0xE0A4F737);
      for (let i = 0; i < this.buyerDemand.openingBuyers; i++) this.enqueueCustomer(true);
      this.nextCustomer();
    }
    this.sample();
  }

  resize(pool, size) {
    for (let i = 0; i < size; i++) {
      if (!pool[i]) pool.push({ id: i + 1, listed: true, open: true, boat: null, area: 0, served: 0, minutes: 0 });
      else if (!pool[i].listed) Object.assign(pool[i], { listed: true, open: true });
    }
    for (let i = size; i < pool.length; i++) pool[i].listed = pool[i].open = false;
  }

  countOpen() {
    this.openBerths = this.berths.filter(s => s.open).length;
    this.openBuyers = this.stations.filter(s => s.open).length;
  }

  toggle(kind, index) {
    const pool = kind === 'berth' ? this.berths : this.stations;
    const station = pool[index];
    if (!station?.listed || this.done) return;
    station.open = !station.open;
    this.countOpen();
    this.mark((kind === 'berth' ? 'Berth ' : 'Bulungan ') + station.id + (station.open ? ' reopened' : ' closed'));
    this.dispatch();
    this.sample();
  }

  edit(params, label) {
    if (this.done) return;
    const previous = this.p;
    this.p = { ...params };
    this.end = Math.max(this.t, this.warm + params.hours * 60);
    if (previous.lambda !== params.lambda) {
      this.version++;
      this.nextArrival();
    }
    if (previous.c !== params.c) this.resize(this.berths, params.c);
    if (previous.b !== params.b) this.resize(this.stations, params.b);
    this.countOpen();
    this.mark(label);
    this.dispatch();
    this.sample();
  }

  mark(label) { if (this.live) this.markers.push({ time: this.t, label }); }

  nextArrival() {
    if (this.p.lambda > 0) {
      const time = this.t + exponential(60 / this.p.lambda, this.arrivalRng);
      this.calendar.push(time, 'BoatArrival', null, null, this.version);
    }
  }

  enqueueCustomer(atOpening = false) {
    const person = { id: ++this.customersArrived, arrival: this.t };
    this.customerQueue.push(person);
    if (!atOpening) this.moveBuyer(person, 'entering');
    this.record('BuyerArrival', null, atOpening ? 'Already in line at opening' : 'Joined the Bulungan line', person);
  }

  nextCustomer() {
    if (this.buyerDemand.buyersPerHour > 0) {
      const time = this.t + exponential(60 / this.buyerDemand.buyersPerHour, this.customerRng);
      this.calendar.push(time, 'BuyerArrival', null, null);
    }
  }

  peek() {
    while (this.calendar.peek()?.type === 'BoatArrival' && this.calendar.peek().version !== this.version) this.calendar.pop();
    return this.calendar.peek()?.time ?? Infinity;
  }

  dispatch() {
    if (this.queue.length) this.assign(this.berths, this.queue, 'UnloadStart');
    if (!this.verify && this.buyerQueue.length) this.assign(this.stations, this.buyerQueue, 'BuyerStart');
  }

  assign(pool, queue, event) {
    const selling = event === 'BuyerStart';
    const customers = selling ? this.customerQueue : null;
    for (const station of pool) {
      if (!queue.length || customers?.length === 0) break;
      if (station.open && !station.boat) {
        const boat = queue.shift();
        station.boat = boat;
        if (selling) {
          if (customers) {
            boat.customer = customers.shift();
            this.moveBuyer(boat.customer, 'station', station);
          }
          this.buyerBusy++;
        } else this.busy++;
        this.calendar.push(this.t, event, boat, station);
      }
    }
  }

  advance(to) {
    if (to <= this.t) return;
    const dt = Math.max(0, to - Math.max(this.t, this.warm));
    this.queueArea += dt * this.queue.length;
    this.buyerArea += dt * this.buyerQueue.length;
    // A closed berth finishes its current assignment, then stops counting as available.
    let occupiedCapacity = this.openBerths;
    let buyerCapacity = this.openBuyers;
    for (const s of this.berths) if (s.boat && !s.open) occupiedCapacity++;
    for (const s of this.stations) if (s.boat && !s.open) buyerCapacity++;
    this.busyArea += dt * (occupiedCapacity ? this.busy / occupiedCapacity : 0);
    this.buyerBusyArea += dt * (buyerCapacity ? this.buyerBusy / buyerCapacity : 0);
    this.portArea += dt * this.portOccupancy;
    if (this.live) {
      for (const s of this.berths) if (s.boat) s.area += dt;
      for (const s of this.stations) if (s.boat) s.area += dt;
    }
    this.t = to;
  }

  step(limit = this.end) {
    const next = this.peek();
    if (next > Math.min(limit, this.end)) {
      this.advance(Math.min(limit, this.end));
      this.done = this.t >= this.end;
      if (this.done) this.sample();
      return false;
    }
    const event = this.calendar.pop();
    this.advance(event.time);
    this.handle(event);
    this.dispatch();
    this.maxQueue = Math.max(this.maxQueue, this.queue.length);
    if (this.live) this.sample();
    return true;
  }

  run() {
    while (this.step()) { /* Drain the future-event calendar through T. */ }
    return this.metrics();
  }

  sample() {
    if (!this.live) return;
    const latest = this.series.at(-1);
    const capacity = this.berths.reduce((n, s) => n + Number(s.open || !!s.boat), 0);
    const usage = capacity ? this.busy / capacity : 0;
    if (latest?.time === this.t) Object.assign(latest, { q: this.queue.length, usage });
    else if (!latest || latest.q !== this.queue.length || latest.usage !== usage || this.done) {
      this.series.push({ time: this.t, q: this.queue.length, usage });
    }
  }

  record(type, boat, detail, customer = boat?.customer) {
    if (this.live) this.trace.push({ time: this.t, type, id: boat?.id ?? null, buyerId: customer?.id ?? null, detail });
  }

  releaseBerth(boat) {
    if (boat.berth?.boat === boat) {
      boat.berth.boat = null;
      this.busy--;
    }
    this.calendar.push(this.t, 'BoatDeparture', boat);
  }

  handle({ type, boat, station }) {
    const t = this.t;
    switch (type) {
      case 'BoatArrival':
        boat = {
          id: ++this.arrived, arrival: t, state: 'waiting', catchState: 'aboard', remain: false,
          unloadStart: null, unloadEnd: null, buyerStart: null, buyerEnd: null, departure: null
        };
        if (t >= this.warm) this.arrivalCount++;
        this.active++;
        this.portOccupancy++;
        this.queue.push(boat);
        if (this.live) {
          this.checks.entities &&= !this.boats.has(boat.id);
          this.boats.set(boat.id, boat);
          this.addRecent(boat, 'arriving');
        }
        this.record(type, boat, 'Joined the FCFS unloading queue');
        this.nextArrival();
        break;
      case 'UnloadStart':
        this.checks.fcfs &&= boat.id > this.lastUnloadId;
        this.checks.capacity &&= station.boat === boat;
        this.lastUnloadId = boat.id;
        boat.state = 'unloading';
        boat.berth = station;
        boat.unloadStart = t;
        if (boat.arrival >= this.warm) {
          this.waitSum += t - boat.arrival;
          this.waitCount++;
        }
        boat.unloadDue = t + serviceTime(this.p.unload, this.p.cv, this.p.distribution, this.unloadRng);
        this.calendar.push(boat.unloadDue, 'UnloadEnd', boat, station);
        this.record(type, boat, 'Berth ' + station.id + ' · waited ' + fmt(t - boat.arrival, 1) + ' min');
        break;
      case 'UnloadEnd':
        boat.unloadEnd = t;
        station.served++;
        station.minutes += t - boat.unloadStart;
        boat.remain = !this.verify && this.p.behavior === 'remain';
        if (boat.remain) boat.state = 'blocked';
        else this.releaseBerth(boat);
        if (!this.verify) {
          boat.catchState = 'waiting to sell';
          boat.ticket = ++this.tickets;
          this.buyerQueue.push(boat);
        }
        this.record(type, boat, 'Catch unloaded at berth ' + station.id + (boat.remain ? ' · berth held' : ''));
        break;
      case 'BuyerArrival':
        this.enqueueCustomer();
        this.nextCustomer();
        break;
      case 'BuyerStart':
        this.checks.fcfs &&= boat.ticket > this.lastBuyerTicket;
        this.checks.capacity &&= station.boat === boat;
        this.checks.entities &&= boat.unloadEnd !== null && boat.unloadEnd <= t;
        this.lastBuyerTicket = boat.ticket;
        if (this.customerQueue) {
          this.checks.entities &&= boat.customer.arrival <= t;
          this.checks.fcfs &&= boat.customer.id > this.lastCustomerId;
          this.lastCustomerId = boat.customer.id;
        }
        boat.buyerStart = t;
        boat.catchState = 'negotiating';
        boat.buyerDue = t + serviceTime(this.p.buyer, this.p.buyerCV, this.p.distribution, this.buyerRng);
        this.buyerSum += t - boat.unloadEnd;
        this.buyerCount++;
        this.calendar.push(boat.buyerDue, 'BuyerEnd', boat, station);
        this.record(type, boat, 'Tawaran station ' + station.id + (boat.customer ? ' · Buyer #' + boat.customer.id : '') +
          ' · catch waited ' + fmt(t - boat.unloadEnd, 1) + ' min');
        break;
      case 'BuyerEnd':
        boat.buyerEnd = t;
        boat.catchState = 'sold';
        this.sales++;
        this.active--;
        this.staySum += t - boat.arrival;
        this.parts[0] += boat.unloadStart - boat.arrival;
        this.parts[1] += boat.unloadEnd - boat.unloadStart;
        this.parts[2] += boat.buyerStart - boat.unloadEnd;
        this.parts[3] += t - boat.buyerStart;
        station.served++;
        station.minutes += t - boat.buyerStart;
        if (boat.customer) this.moveBuyer(boat.customer, 'leaving', station);
        station.boat = null;
        this.buyerBusy--;
        if (boat.remain) this.releaseBerth(boat);
        this.addRecent(boat, 'sold');
        this.record(type, boat, 'Catch sold at Tawaran station ' + station.id + (boat.customer ? ' to Buyer #' + boat.customer.id : ''));
        break;
      case 'BoatDeparture':
        boat.departure = t;
        boat.state = 'departed';
        this.departs++;
        this.portOccupancy--;
        if (this.verify) this.active--;
        if (boat.arrival >= this.warm) {
          this.portCount++;
          this.portTime += t - boat.arrival;
        }
        this.addRecent(boat, 'departed');
        this.record(type, boat, 'Cleared the port');
        break;
    }
  }

  addRecent(boat, kind) {
    if (!this.live) return;
    const now = this.animationClock();
    let visualTime = now;
    if (kind !== 'sold') {
      visualTime = Math.max(now, this.lastBoatAnimation[kind] + BOAT_SPACING_MS);
      // Keep visual playback close to the live clock during bursts of traffic.
      const delayLimit = kind === 'arriving' ? BOAT_SPACING_MS * 2 : BOAT_ANIMATION_MS * 2;
      if (visualTime - now > delayLimit) return;
      this.lastBoatAnimation[kind] = visualTime;
    }
    this.recent.push({ boat, kind, visualTime });
    if (this.recent.length > 40) this.recent.shift();
  }

  moveBuyer(person, kind, station) {
    if (!this.buyerMoves) return;
    const now = this.animationClock();
    const leaving = kind === 'leaving';
    const lane = leaving ? 'exit-' + station.id : kind;
    const interval = leaving ? BUYER_EXIT_MS : BUYER_WALK_SPACING_MS;
    const start = Math.max(now, (this.buyerMoveStarts.get(lane) ?? -Infinity) + interval);
    this.buyerMoves.delete(person.id);
    for (const [id, move] of this.buyerMoves) if (now - move.start > 1250) this.buyerMoves.delete(id);
    // Skip backlogged animation, keeping the visible queue tied to the event clock.
    if (start - now > 550) return;
    this.buyerMoveStarts.set(lane, start);
    this.buyerMoves.set(person.id, { kind, stationId: station?.id, start });
  }

  clearRecent() {
    this.recent.length = 0;
    this.lastBoatAnimation.arriving = this.lastBoatAnimation.departed = -Infinity;
    this.buyerMoves?.clear();
    this.buyerMoveStarts?.clear();
  }

  metrics() {
    const elapsed = Math.max(0, this.t - this.warm);
    const average = sum => meanOf(sum, elapsed);
    const completed = this.verify ? this.portCount : this.sales;
    const remaining = this.arrived - (this.verify ? this.departs : this.sales);
    this.checks.estimators &&= remaining === this.active && this.queueArea >= 0 &&
      this.busyArea <= elapsed + 1e-6 && this.buyerBusyArea <= elapsed + 1e-6 &&
      Math.abs(this.parts.reduce((total, part) => total + part, 0) - this.staySum) < 1e-5;
    return {
      wq: meanOf(this.waitSum, this.waitCount), lq: average(this.queueArea), rho: average(this.busyArea),
      buyerWait: meanOf(this.buyerSum, this.buyerCount), buyerRho: average(this.buyerBusyArea),
      w: this.verify ? meanOf(this.portTime, this.portCount) : meanOf(this.staySum, this.sales),
      x: elapsed ? completed * 60 / elapsed : null, maxQueue: this.maxQueue, remaining,
      vessels: this.portOccupancy, arrived: this.arrived, departures: this.departs, completed,
      l: average(this.portArea), rate: elapsed ? this.arrivalCount * 60 / elapsed : null,
      parts: this.parts.map(sum => meanOf(sum, this.sales)), checks: { ...this.checks }
    };
  }
}

function erlang(lambda, mu, c) {
  const rho = c > 0 ? lambda / (mu * c) : Infinity;
  if (!(rho < 1)) return { rho, p0: null, pWait: null, lq: null, wq: null, l: null, w: null };
  const offered = lambda / mu;
  let term = 1;
  let sum = term;
  for (let k = 1; k < c; k++) {
    term *= offered / k;
    sum += term;
  }
  const tail = term * offered / c / (1 - rho);
  const p0 = 1 / (sum + tail);
  const pWait = tail * p0;
  const lq = pWait * rho / (1 - rho);
  const wq = lambda ? 60 * lq / lambda : 0;
  return { rho, p0, pWait, lq, wq, l: lq + offered, w: wq + 60 / mu };
}

const T95 = [
  12.706205, 4.302653, 3.182446, 2.776445, 2.570582, 2.446912, 2.364624, 2.306004,
  2.262157, 2.228139, 2.200985, 2.178813, 2.160369, 2.144787, 2.131450, 2.119905,
  2.109816, 2.100922, 2.093024, 2.085963, 2.079614, 2.073873, 2.068658, 2.063899,
  2.059539, 2.055529, 2.051831, 2.048407, 2.045230, 2.042272
];
function critical(df) {
  if (df <= T95.length) return T95[df - 1];
  const z = 1.95996398454;
  return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df ** 2) +
    (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * df ** 3);
}

function summarize(values) {
  const sample = values.filter(Number.isFinite);
  const n = sample.length;
  if (!n) return { mean: null, variance: null, se: null, ci: null, n };
  const mean = sample.reduce((a, b) => a + b, 0) / n;
  if (n === 1) return { mean, variance: null, se: null, ci: null, n };
  const variance = sample.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1);
  const se = Math.sqrt(variance / n);
  return { mean, variance, se, ci: critical(n - 1) * se, n };
}

const METRICS = ['wq', 'lq', 'rho', 'w', 'x', 'buyerWait', 'buyerRho', 'maxQueue', 'remaining', 'l', 'rate'];
const aggregate = rows => Object.fromEntries(METRICS.map(key => [key, summarize(rows.map(row => row[key]))]));

function runReplication(job, scenario, replication) {
  const seed = replicationSeed(job.params.seed, replication);
  if (job.type === 'verify') {
    const p = { ...job.params, distribution: 'exponential', behavior: 'depart', seed, hours: job.hours };
    return { seed, ...new Port(p, { verify: true, warm: job.warm }).run() };
  }
  const p = preset(scenario, { hours: job.params.hours, seed });
  return { seed, ...new Port(p).run() };
}

async function runJob(job, update, yieldToBrowser = false) {
  const indices = job.type === 'demo' ? DEMO_COMPARISONS[job.comparison].indices :
    job.type === 'verify' ? [0] : STUDY_PRESETS.map((_, index) => index);
  const groups = [];
  let deadline = performance.now() + 12;
  for (const [i, scenario] of indices.entries()) {
    const rows = [];
    groups.push(rows);
    for (let j = 0; j < job.params.reps; j++) {
      const row = runReplication(job, scenario, j);
      rows.push(row);
      update(i, j + 1, row.wq);
      if (yieldToBrowser && performance.now() >= deadline) {
        await new Promise(resolve => setTimeout(resolve, 0));
        deadline = performance.now() + 12;
      }
    }
  }
  return groups;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { BASE, PRESETS, preset, Port, erlang, critical, summarize, aggregate, runReplication, runJob, serviceTime, randomStream };
}

/* Browser presentation. The worker loads only the engine above. */
if (typeof document !== 'undefined') {
const $ = id => document.getElementById(id);
const all = (selector, root = document) => [...root.querySelectorAll(selector)];
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const colorPreference = matchMedia('(prefers-color-scheme: light)');
const themePreferenceKey = 'mercedes-theme';
let themeOverride = null;
try {
  const savedTheme = localStorage.getItem(themePreferenceKey);
  if (savedTheme === 'light' || savedTheme === 'dark') themeOverride = savedTheme;
} catch { /* The theme still works when browser storage is unavailable. */ }
let refreshTheme = () => {};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function setTheme(light) {
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', light ? '#FFFFFF' : '#0A0A0B');
  if ($('theme')) {
    $('theme').textContent = light ? '☾' : '☼';
    $('theme').setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
  }
  refreshTheme();
}

function flipTheme() {
  const light = document.documentElement.dataset.theme !== 'light';
  themeOverride = light ? 'light' : 'dark';
  setTheme(light);
  try {
    localStorage.setItem(themePreferenceKey, themeOverride);
  } catch { /* Keep the choice for the current page. */ }
}
setTheme(themeOverride === null ? colorPreference.matches : themeOverride === 'light');
colorPreference.addEventListener('change', () => { if (!themeOverride) setTheme(colorPreference.matches); });
$('theme')?.addEventListener('click', flipTheme);

/* Optional integrations may register through the consent hooks below. */
const consentListeners = new Set();
const preferenceFields = ['statistics', 'marketing'];
const cookieSeconds = 180 * 24 * 3600;
let consent = readConsent();

function readConsent() {
  try {
    const value = document.cookie.split('; ').find(entry => entry.startsWith('cookie_consent='));
    if (!value) return null;
    const saved = JSON.parse(decodeURIComponent(value.slice('cookie_consent='.length)));
    if (saved.v === 1 && saved.necessary === true && preferenceFields.every(key => typeof saved[key] === 'boolean') &&
        Number.isFinite(saved.ts) && Date.now() < saved.ts + cookieSeconds * 1000) return saved;
  } catch { /* Browsers can restrict cookies, particularly on file origins. */ }
  return null;
}

function getConsent() { return consent ? { ...consent } : null; }
function onConsentChange(callback) {
  consentListeners.add(callback);
  return () => consentListeners.delete(callback);
}

// Add a real analytics or marketing integration inside the appropriate opt-in hook.
function enableStatistics() {}
function enableMarketing() {}
const integrationCookies = { statistics: [], marketing: [] };

function clearIntegrationCookies(category) {
  for (const name of integrationCookies[category]) {
    document.cookie = name + '=; Path=/; Max-Age=0; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
  }
}
function disableStatistics() { clearIntegrationCookies('statistics'); }
function disableMarketing() { clearIntegrationCookies('marketing'); }
Object.assign(window, { getConsent, onConsentChange, enableStatistics, enableMarketing, disableStatistics, disableMarketing });
if (consent?.statistics) enableStatistics();
if (consent?.marketing) enableMarketing();

function writeConsent(choice) {
  const previous = consent;
  consent = { v: 1, necessary: true, statistics: choice.statistics, marketing: choice.marketing, ts: Date.now() };
  try {
    document.cookie = 'cookie_consent=' + encodeURIComponent(JSON.stringify(consent)) +
      '; Path=/; Max-Age=' + cookieSeconds + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
  } catch { /* The in-memory decision still applies. */ }
  if (consent.statistics && !previous?.statistics) enableStatistics();
  if (consent.marketing && !previous?.marketing) enableMarketing();
  if (!consent.statistics) disableStatistics();
  if (!consent.marketing) disableMarketing();
  cookieBanner.hidden = true;
  for (const listener of consentListeners) listener(getConsent());
}

document.body.insertAdjacentHTML('beforeend', `
<section class="site-preferences-card" id="site-preferences-notice" aria-labelledby="site-preferences-heading" aria-describedby="site-preferences-description" hidden>
  <h3 id="site-preferences-heading">About cookies</h3>
  <p id="site-preferences-description">We use a cookie to remember your choice. You can accept or reject optional cookies, or choose your preferences.</p>
  <a href="./cookie-policy.html">Cookie statement</a><a href="./privacy-policy.html">Privacy statement</a>
  <div class="actions">
    <button type="button" data-consent="accept">Accept all</button>
    <button type="button" data-consent="reject">Reject optional</button>
    <button type="button" id="keep-cookie-choices" hidden>Keep my choices</button>
    <button type="button" data-cookie-settings aria-haspopup="dialog">Preferences</button>
  </div>
</section>
<dialog id="cookie-modal" aria-labelledby="preferences-title">
  <button class="icon-button dialog-close" type="button" id="close-cookie" aria-label="Close preferences">×</button>
  <h2 id="preferences-title">Cookie preferences</h2>
  <div class="cookie-category"><div><strong id="necessary-label">Necessary</strong><span>Keeps the site working: theme, consent choice, and simulation controls.</span></div><button type="button" class="switch" role="switch" aria-checked="true" aria-labelledby="necessary-label" disabled></button></div>
  <div class="cookie-category"><div><strong id="statistics-label">Statistics</strong><span>Helps us see how the site is used, in aggregate.</span></div><button type="button" class="switch" role="switch" id="statistics-switch" aria-checked="false" aria-labelledby="statistics-label"></button></div>
  <div class="cookie-category"><div><strong id="marketing-label">Marketing</strong><span>Used to show relevant content or ads. This site does not use any marketing cookies by default.</span></div><button type="button" class="switch" role="switch" id="marketing-switch" aria-checked="false" aria-labelledby="marketing-label"></button></div>
  <div class="actions"><button type="button" class="primary" data-consent="save">Save preferences</button><button type="button" data-consent="accept">Accept all</button><button type="button" data-consent="reject">Reject optional</button></div>
</dialog>
`.trim());

const cookieModal = $('cookie-modal');
const cookieBanner = $('site-preferences-notice');
document.querySelector('main').before(cookieBanner);
const focusAfterConsent = () => ($('hero-run') ?? document.querySelector('.topbar .brand')).focus({ preventScroll: true });
const keepCookieChoices = $('keep-cookie-choices');
let cookieTrigger;
cookieBanner.hidden = !!consent && !$('port');
if (consent) {
  $('site-preferences-description').textContent = 'Your saved cookie settings are active. You can keep them or change your preferences.';
  for (const button of all('[data-consent]', cookieBanner)) button.hidden = true;
  keepCookieChoices.hidden = false;
}
keepCookieChoices.addEventListener('click', () => {
  cookieBanner.hidden = true;
  focusAfterConsent();
});
for (const trigger of all('[data-cookie-settings]')) trigger.addEventListener('click', () => {
  if (cookieModal.open) return;
  cookieTrigger = trigger;
  for (const category of preferenceFields) {
    $(category + '-switch').setAttribute('aria-checked', String(consent?.[category] ?? false));
  }
  cookieModal.showModal();
  $('close-cookie').focus();
});
$('close-cookie').addEventListener('click', () => cookieModal.close());
for (const category of preferenceFields) {
  const toggle = $(category + '-switch');
  toggle.addEventListener('click', () => toggle.setAttribute('aria-checked', String(toggle.getAttribute('aria-checked') !== 'true')));
}
cookieModal.addEventListener('keydown', event => {
  if (event.key !== 'Tab') return;
  const focusable = all('button:not(:disabled)', cookieModal);
  const first = focusable[0], last = focusable.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});
cookieModal.addEventListener('close', () => {
  if (cookieBanner.hidden && cookieTrigger && cookieBanner.contains(cookieTrigger)) focusAfterConsent();
  else cookieTrigger?.focus({ preventScroll: true });
});
for (const button of all('[data-consent]')) button.addEventListener('click', () => {
  const choice = button.dataset.consent;
  const values = choice === 'save' ? Object.fromEntries(preferenceFields.map(key =>
    [key, $(key + '-switch').getAttribute('aria-checked') === 'true'])) :
    { statistics: choice === 'accept', marketing: choice === 'accept' };
  writeConsent(values);
  if (cookieModal.open) cookieModal.close();
  else focusAfterConsent();
});

if ($('port')) {
const clockText = minutes => {
  if (!Number.isFinite(minutes)) return '—';
  const total = Math.floor(minutes + 1e-8);
  return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
};
const eventTime = minutes => Number.isFinite(minutes)
  ? clockText(minutes) + ':' + String(Math.floor(minutes * 60 + 1e-7) % 60).padStart(2, '0')
  : '—';
const setText = (id, value) => { if ($(id).textContent !== String(value)) $(id).textContent = value; };
const ciText = (stats, precision = 2) => stats.mean === null ? '—' : fmt(stats.mean, precision) + ' ± ' + fmt(stats.ci, precision);

let params = { ...BASE };
let mode = 0;
let paperMode = false;
let visualClock = performance.now();
let lastPlaybackTick = visualClock;
let playbackRate = Number($('speed').value);
let targetClock = 0;
const animationClock = () => visualClock;
let sim = new Port(params, { live: true, demand: LIVE_BUYER_DEMAND, animationClock });
let comparison = null;
let playing = false;
let jumping = false;
let jumpId = 0;
let resetConfirmed = false;
let heat = false;
let selected = null;
let selectedSim = null;
let traceDirty = true;
let boatOptions = 0;
let repResults = null;
let batchInfo = null;
let liveWaitSamples = null;
let busyJob = false;
let theme;
const sceneHits = [[], []];
const sceneHitPools = [[], []];
const chartHits = new Map();
const activeParts = [true, true, true, true];
const partNames = ['Unloading wait', 'Unloading service', 'Buyer wait', 'Buyer service'];
const lines = { queue: true, rho: true };

function readColors() {
  const css = getComputedStyle(document.documentElement);
  theme = {};
  for (const k of ['bg', 'panel', 'panel-alt', 'text', 'sub', 'line', 'blue', 'sky', 'red', 'rose', 'sea',
    'map-grid', 'map-line', 'pier', 'wash', 'alert-wash']) theme[k] = css.getPropertyValue('--' + k).trim();
}
readColors();

function surface(canvas) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const dpr = Math.min(3, devicePixelRatio || 1);
  if (!width || !height) return null;
  const pixelWidth = Math.round(width * dpr), pixelHeight = Math.round(height * dpr);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}
function label(ctx, text, x, y, color = theme.text, size = 11, align = 'left', maxWidth = Infinity) {
  ctx.fillStyle = color;
  ctx.font = size + 'px "JetBrains Mono", monospace';
  ctx.textAlign = align;
  if (Number.isFinite(maxWidth)) ctx.fillText(text, x, y, maxWidth);
  else ctx.fillText(text, x, y);
}
function box(ctx, x, y, w, h, fill, stroke, radius = 6) {
  ctx.beginPath();
  ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}
function path(ctx, color, ...coordinates) {
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(coordinates[0], coordinates[1]);
  for (let i = 2; i < coordinates.length; i += 2) ctx.lineTo(coordinates[i], coordinates[i + 1]);
  ctx.stroke();
}
function water(ctx, w, h, time) {
  ctx.fillStyle = theme.sea;
  ctx.fillRect(0, 0, w, h);
  ctx.beginPath();
  ctx.strokeStyle = theme['map-grid'];
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += 28) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
  for (let y = 0; y <= h; y += 28) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
  ctx.stroke();
  ctx.beginPath();
  ctx.globalAlpha = 0.63;
  ctx.strokeStyle = theme['map-line'];
  const phase = motion.matches ? 0 : time / 1700;
  for (let row = 33; row < h; row += 38) {
    for (let x = -8; x < w; x += 5) {
      const y = row + Math.sin(x / 32 + row / 29 - phase) * 3.8;
      if (x === -8) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function banca(ctx, x, y, width, color, outline, selectedBoat = false, direction = 1) {
  const h = width * 0.39;
  ctx.save();
  ctx.translate(x, y);
  if (direction === -1) ctx.scale(-1, 1);
  ctx.lineWidth = selectedBoat ? 2 : 1;
  ctx.strokeStyle = selectedBoat ? theme.text : color;
  ctx.beginPath();
  ctx.moveTo(-width * .48, -h * .78);
  ctx.lineTo(width * .28, -h * .78);
  ctx.moveTo(-width * .48, h * .78);
  ctx.lineTo(width * .28, h * .78);
  ctx.moveTo(-width * .29, -h * .78);
  ctx.lineTo(-width * .29, h * .78);
  ctx.moveTo(width * .14, -h * .78);
  ctx.lineTo(width * .14, h * .78);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-width * .48, -h * .40);
  ctx.lineTo(width * .27, -h * .40);
  ctx.lineTo(width * .50, 0);
  ctx.lineTo(width * .27, h * .40);
  ctx.lineTo(-width * .48, h * .40);
  ctx.closePath();
  if (!outline) { ctx.fillStyle = color; ctx.fill(); }
  ctx.stroke();
  ctx.restore();
}

const harborBoatColors = { arriving: 'sky', waiting: 'rose', unloading: 'blue', held: 'rose', returning: 'sub' };
function harborBoat(ctx, x, y, width, state, selectedBoat = false) {
  banca(ctx, x, y, width, theme[harborBoatColors[state]], state === 'waiting', selectedBoat,
    state === 'returning' ? -1 : 1);
}

/** Draw a compact ID and direction tag for boats entering or leaving the harbor. */
function boatLaneTag(ctx, x, y, text, borderColor, textColor = theme.text, maxX = Infinity) {
  const fontSize = 8;
  ctx.save();
  ctx.font = fontSize + 'px "JetBrains Mono", monospace';
  const width = Math.ceil(ctx.measureText(text).width) + 8;
  const cx = clamp(x, width / 2 + 2, maxX - width / 2 - 2);
  box(ctx, cx - width / 2, y - 9, width, 11, theme.panel, borderColor, 3);
  label(ctx, text, cx, y, textColor, fontSize, 'center', width - 4);
  ctx.restore();
}

function buyerIcon(ctx, x, y, size, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y - size * .25, size * .19, 0, 2 * Math.PI);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - size * .43, y + size * .42);
  ctx.bezierCurveTo(x - size * .43, y - size * .03, x + size * .43, y - size * .03, x + size * .43, y + size * .42);
  ctx.closePath();
  ctx.fill();
}

function drawMapLegend() {
  for (const canvas of all('[data-map-symbol]')) {
    const icon = surface(canvas);
    if (!icon) continue;
    const { ctx, width, height } = icon;
    const state = canvas.dataset.mapSymbol;
    if (state === 'negotiating') buyerIcon(ctx, width / 2, height / 2, 14, theme.rose);
    else harborBoat(ctx, width / 2, height / 2, width - 3, state);
  }
}

function walkingBuyer(ctx, x, y, size, color, elapsed, opacity = 1) {
  ctx.save();
  ctx.globalAlpha = opacity;
  const stride = Math.sin(elapsed / 45) * size * .19;
  buyerIcon(ctx, x, y - size * .12, size, color);
  ctx.lineWidth = Math.max(1, size * .12);
  ctx.lineCap = 'round';
  path(ctx, color, x - size * .13, y + size * .22, x - size * .13 + stride, y + size * .51);
  path(ctx, color, x + size * .13, y + size * .22, x + size * .13 - stride, y + size * .51);
  ctx.restore();
}

function fishIcon(ctx, x, y, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x + 1, y, 3.9, 2.7, 0, 0, 2 * Math.PI);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - 2, y);
  ctx.lineTo(x - 6, y - 3.4);
  ctx.lineTo(x - 6, y + 3.4);
  ctx.closePath();
  ctx.fill();
}

function drawHero(now) {
  const canvas = $('hero-chart');
  if (canvas.getBoundingClientRect().bottom < 0) return;
  const s = surface(canvas);
  if (!s) return;
  const { ctx, width: w, height: h } = s;
  water(ctx, w, h, now);
  const x = w * .60;
  const dock = ctx.createLinearGradient(x, 0, w, h);
  dock.addColorStop(0, theme.pier);
  dock.addColorStop(1, theme.panel);
  ctx.beginPath();
  ctx.moveTo(x + 35, 0); ctx.lineTo(w, 0); ctx.lineTo(w, h); ctx.lineTo(x + 12, h);
  ctx.lineTo(x + 12, h * .74); ctx.lineTo(x - 44, h * .74); ctx.lineTo(x - 44, h * .23);
  ctx.lineTo(x + 35, h * .23); ctx.closePath();
  ctx.fillStyle = dock; ctx.fill(); ctx.strokeStyle = theme['map-line']; ctx.lineWidth = 2; ctx.stroke();
  const pulse = motion.matches ? 0 : (now % 5000) / 5000;
  ctx.setLineDash([5, 6]);
  path(ctx, theme.sky, 25, h * .82, w * .28, h * .82, w * .28, h * .46, x - 53, h * .46);
  path(ctx, theme.rose, x + 11, h * .46, w * .84, h * .46, w * .84, h * .34);
  ctx.setLineDash([]);
  const marketW = w * .235;
  box(ctx, w * .71, h * .16, marketW, h * .18, theme['panel-alt'], theme.rose, 6);
  label(ctx, 'BULUNGAN', w * .71 + marketW / 2, h * .255, theme.rose, Math.min(12, w / 30), 'center');
  for (let i = 0; i < 3; i++) {
    const y = h * (.31 + i * .15);
    box(ctx, x - 36, y - 13, 76, 26, theme.wash, theme['map-line'], 4);
    label(ctx, 'B0' + (i + 1), x + 32, y + 4, theme.sky, 10, 'right');
    banca(ctx, x - 49, y, 37, i === 1 ? theme.sky : theme.blue, false);
  }
  banca(ctx, 35 + pulse * (w * .28 - 35), h * .82, 40, theme.sky, false);
  banca(ctx, w * .28, h * .58, 35, theme.rose, true);
  label(ctx, 'INBOUND', 19, h * .91, theme.sky, 10);
  label(ctx, 'ANCHORAGE', 19, h * .41, theme.sky, 10);
  const compassX = Math.min(w * .12, 60), compassY = h * .16;
  ctx.beginPath(); ctx.arc(compassX, compassY, 18, 0, Math.PI * 2); ctx.strokeStyle = theme['map-line']; ctx.stroke();
  path(ctx, theme.sky, compassX - 5, compassY + 5, compassX, compassY - 8, compassX + 5, compassY + 5, compassX, compassY + 1, compassX - 5, compassY + 5);
  label(ctx, 'N', compassX, compassY - 23, theme.sub, 9, 'center');
  path(ctx, theme['map-line'], w * .71, h * .82, w * .93, h * .82);
  label(ctx, 'MERCEDES PIER', w * .71, h * .87, theme.sub, Math.min(11, w / 35));
}

function hit(list, pool, kind, target, x, y, w, h) {
  const area = pool[list.length] ?? (pool[list.length] = {});
  area.kind = kind;
  area.target = target;
  area.x = x;
  area.y = y;
  area.w = w;
  area.h = h;
  list.push(area);
}

function drawPort(canvas, port, index, now = visualClock) {
  const s = surface(canvas);
  if (!s) return;
  const { ctx, width: w, height: h } = s;
  const hits = sceneHits[index];
  const pool = sceneHitPools[index];
  hits.length = 0;
  water(ctx, w, h, now);
  const left = w * .19, pier = w * .52, market = w * .72;
  const marketWidth = w - market - 6;
  const small = w < 480;
  const mini = w < 240;
  const scale = mini ? 8 : small ? 10 : 12;
  const boatWidth = clamp(w * .058, 15, 54);
  const top = 62, bottom = h - 61;
  const rowHeight = bottom - top;
  const panelTop = 58;
  const panelHeight = h - 53 - panelTop;
  ctx.fillStyle = theme.pier;
  ctx.fillRect(pier, 0, w - pier, h);
  path(ctx, theme['map-line'], pier, 0, pier, h);
  box(ctx, market, panelTop, marketWidth, panelHeight, theme['panel-alt'], theme['map-line']);
  const waitingWidth = pier - left - 9;
  box(ctx, left, panelTop, waitingWidth, panelHeight, theme.wash, theme['map-line']);
  if (heat) {
    ctx.globalAlpha = Math.min(.68, port.queue.length / 32);
    box(ctx, left, panelTop, waitingWidth, panelHeight, theme.red);
    ctx.globalAlpha = Math.min(.68, (port.customerQueue ?? port.buyerQueue).length / 38);
    box(ctx, market, panelTop, marketWidth, panelHeight, theme.red);
    ctx.globalAlpha = 1;
  }
  label(ctx, 'SEA', 9, 28, theme.sky, scale);
  const queueHeading = w >= 460 ? 'ANCHORAGE · FIFO' : mini ? 'FIFO' : 'FIFO QUEUE';
  label(ctx, queueHeading, left + 4, 28, theme.rose, scale, 'left', waitingWidth - 4);
  label(ctx, 'PIER', pier + 5, 28, theme.sky, scale);
  label(ctx, mini ? 'BUYERS' : 'BULUNGAN', market + 3, 28, theme.rose, scale);
  if (comparison) label(ctx, index ? PRESETS[Number($('compare-preset').value)].short : mode === -1 ? 'Custom' : PRESETS[mode].short,
    w - 8, h - 42, theme.text, scale, 'right');
  const entryY = 43;
  const entryEnd = pier - 8;
  const entryWidth = Math.min(boatWidth, pier * .17, 34);
  ctx.setLineDash([4, 5]);
  path(ctx, theme['map-line'], 8, entryY, entryEnd, entryY);
  path(ctx, theme['map-line'], 8, h * .51, pier - 9, h * .51);
  ctx.setLineDash([]);
  path(ctx, theme.sky, entryEnd - 5, entryY - 4, entryEnd, entryY, entryEnd - 5, entryY + 4);
  const arriving = new Set();
  if (!motion.matches) {
    for (const recent of port.recent) {
      const { kind, boat, visualTime } = recent;
      if (kind !== 'arriving' || boat.unloadEnd !== null) continue;
      const age = (now - visualTime) / BOAT_ANIMATION_MS;
      if (age >= 1) continue;
      arriving.add(boat.id);
      if (age < 0) continue;
      // Staggered starts and constant speed preserve distance between boats.
      const x = entryEnd * age - entryWidth / 2;
      const picked = selectedSim === port && selected === boat.id;
      harborBoat(ctx, x, entryY, entryWidth, 'arriving', picked);
      boatLaneTag(ctx, x, entryY + 14, (mini ? '→ B' : 'IN · B') + boat.id,
        picked ? theme.text : theme.sky, picked ? theme.text : theme.sky, pier - 4);
      hit(hits, pool, 'boat', boat, x - entryWidth / 2, entryY - 10, entryWidth, 20);
    }
  }
  hit(hits, pool, 'anchorage', null, left, panelTop, waitingWidth, panelHeight);
  const queueInset = 5;
  const queueColumns = Math.max(1, Math.floor((waitingWidth - queueInset * 2) / (boatWidth + 14)));
  const columnWidth = (waitingWidth - queueInset * 2) / queueColumns;
  const queueBoatWidth = Math.min(boatWidth, columnWidth - 10, small ? 28 : 36);
  const stepY = small ? 34 : 44;
  const queueSlots = Math.min(100, queueColumns * Math.max(1, Math.floor((h - 138) / stepY)));
  const drawWaiting = (boat, i) => {
    // The first boat sits closest to the pier. Each row fills toward the sea.
    const x = left + queueInset + (queueColumns - i % queueColumns - .5) * columnWidth;
    const y = 80 + Math.floor(i / queueColumns) * stepY;
    const wait = port.t - boat.arrival;
    const picked = selectedSim === port && selected === boat.id;
    const isNext = i === 0;
    const slotWidth = columnWidth - 4;
    const slotTop = y - (small ? 15 : 18);
    if (isNext || wait >= 20 || picked) {
      box(ctx, x - slotWidth / 2, slotTop, slotWidth, stepY - 3,
        wait >= 20 ? theme['alert-wash'] : theme.wash, picked || isNext ? theme.sky : null, 4);
    }
    if (!arriving.has(boat.id)) harborBoat(ctx, x, y - 6, queueBoatWidth, 'waiting', picked);
    label(ctx, (i + 1) + ' · B' + boat.id, x, y + 12, isNext ? theme.sky : theme.text, mini ? 8 : 9, 'center', slotWidth - 3);
    if (!small) label(ctx, Math.floor(wait) + 'm', x, y + 21, theme.sub, 8, 'center', slotWidth - 3);
    hit(hits, pool, 'boat', boat, x - slotWidth / 2, slotTop, slotWidth, stepY - 3);
  };
  for (let i = 0; i < Math.min(port.queue.length, queueSlots); i++) drawWaiting(port.queue.at(i), i);
  if (port.queue.length > queueSlots) label(ctx, '+' + (port.queue.length - queueSlots) + ' queued', left + 4, h - 62, theme.rose, scale, 'left', waitingWidth - 8);
  const visibleBerths = port.berths.filter(berth => berth.listed || berth.boat);
  const berthGap = rowHeight / visibleBerths.length;
  for (const [i, berth] of visibleBerths.entries()) {
    const y = top + (i + .5) * berthGap;
    const avail = berth.open ? theme.sky : theme.rose;
    const berthWidth = market - pier - 8;
    const pad = Math.min(19, berthGap * .44);
    box(ctx, pier + 3, y - pad, berthWidth, pad * 2, berth.open ? theme.panel : theme['alert-wash'], theme['map-line'], 4);
    label(ctx, 'B' + berth.id + (berth.open || small ? '' : ' · CLOSED'), pier + berthWidth, y + 3, avail, scale - 1, 'right');
    hit(hits, pool, 'berth', berth, pier + 3, y - pad, berthWidth, pad * 2);
    if (!berth.boat) continue;
    const b = berth.boat;
    const blocked = b.state === 'blocked';
    const picked = selectedSim === port && selected === b.id;
    const dockedWidth = Math.min(boatWidth, berthWidth * .55, pad * 2.15);
    const boatX = pier + 6 + dockedWidth / 2;
    if (!arriving.has(b.id)) harborBoat(ctx, boatX, y - 2, dockedWidth, blocked ? 'held' : 'unloading', picked);
    const idLabel = berthWidth >= 120 && !small ? 'Boat #' + b.id : '#' + b.id;
    const idSpace = berthWidth - dockedWidth - 32;
    if (!mini && pad >= 12 && idSpace >= 18) {
      label(ctx, idLabel, boatX + dockedWidth / 2 + 4, y + 6, picked ? theme.text : theme.sub, 8, 'left', idSpace);
    }
    hit(hits, pool, 'boat', b, pier + 4, y - pad, dockedWidth + 5, pad * 2);
    const fraction = blocked ? 1 : clamp((port.t - b.unloadStart) / (b.unloadDue - b.unloadStart), 0, 1) || 0;
    box(ctx, pier + 6, y + Math.min(pad - 4, 11), Math.max(0, berthWidth - 6), 3, theme.line);
    box(ctx, pier + 6, y + Math.min(pad - 4, 11), Math.max(0, berthWidth - 6) * fraction, 3, blocked ? theme.rose : theme.blue);
    if (blocked && !mini && pad >= 13) label(ctx, 'HELD', pier + 5, y - pad - 2, theme.rose, 8);
    const transferStart = boatX + dockedWidth / 2 + 3;
    const transferEnd = pier + berthWidth - 30;
    if (!blocked && !motion.matches && fraction > 0 && transferEnd > transferStart) {
      const travel = (now / 1700 + b.id * .31) % 1;
      box(ctx, transferStart + travel * (transferEnd - transferStart), y - 9, 7, 6, theme.sky, null, 1);
    }
  }
  const headingsX = market + 7;
  const headingWidth = marketWidth - 13;
  const customers = port.customerQueue;
  const buyerMoves = motion.matches ? null : port.buyerMoves;
  const exiting = new Map();
  if (buyerMoves) {
    const gateX = market + marketWidth - 7;
    const entryY = 44;
    const entrySpan = gateX - headingsX;
    const entrySize = Math.min(13, entrySpan * .24);
    path(ctx, theme['map-line'], headingsX, entryY, gateX, entryY, gateX, panelTop);
    for (const move of buyerMoves.values()) {
      const elapsed = now - move.start;
      if (elapsed < 0) continue;
      if (move.kind === 'leaving' && elapsed < BUYER_EXIT_MS) exiting.set(move.stationId, elapsed);
      if (move.kind !== 'entering' || elapsed >= BUYER_ENTRY_MS) continue;
      const run = BUYER_ENTRY_MS - BUYER_TURN_MS;
      const x = headingsX + Math.min(1, elapsed / run) * entrySpan;
      const y = entryY + Math.max(0, (elapsed - run) / BUYER_TURN_MS) * (panelTop - entryY);
      walkingBuyer(ctx, x, y, entrySize, theme.sky, elapsed);
    }
  }
  if (customers) {
    label(ctx, 'BUYER LINE · ' + customers.length, headingsX, 72, theme.sky, mini ? 8 : 9, 'left', headingWidth);
    const slots = Math.min(9, Math.max(1, Math.floor(headingWidth / 22)));
    const boxWidth = Math.min(38, headingWidth / slots) - 2;
    for (let i = 0; i < Math.min(customers.length, slots); i++) {
      const person = customers.at(i);
      const x = headingsX + i * (boxWidth + 2);
      const color = i === 0 ? theme.sky : theme.sub;
      box(ctx, x, 77, boxWidth, 28, i === 0 ? theme.wash : theme.panel, i === 0 ? color : theme['map-line'], 3);
      const move = buyerMoves?.get(person.id);
      if (move?.kind !== 'entering' || now - move.start >= BUYER_ENTRY_MS) buyerIcon(ctx, x + boxWidth / 2, 86, 12, color);
      label(ctx, '#' + person.id, x + boxWidth / 2, 102, theme.text, 8, 'center', boxWidth - 3);
      hit(hits, pool, 'customer', person, x, 77, boxWidth, 28);
    }
    if (customers.length) {
      const extra = Math.max(0, customers.length - slots);
      label(ctx, 'Next #' + customers.at(0).id + (extra ? ' · +' + extra : ''), headingsX, 116, theme.sky, 8, 'left', headingWidth);
    } else label(ctx, 'No buyers waiting', headingsX, 91, theme.sub, 8, 'left', headingWidth);
  } else {
    label(ctx, 'CATCH QUEUE', headingsX, 72, theme.sub, mini ? 8 : 9, 'left', headingWidth);
    const slots = Math.min(8, Math.max(1, Math.floor((marketWidth - 28) / 15)));
    for (let i = 0; i < Math.min(port.buyerQueue.length, slots); i++) {
      const b = port.buyerQueue.at(i), x = market + 13 + 15 * i;
      fishIcon(ctx, x, 85, selectedSim === port && selected === b.id ? theme.sky : theme.rose);
      hit(hits, pool, 'boat', b, x - 7, 78, 14, 14);
    }
    if (!port.buyerQueue.length) label(ctx, 'Empty', headingsX, 88, theme.sub, 8, 'left', headingWidth);
    if (port.buyerQueue.length > slots) {
      const overflowX = market + 7 + 15 * slots;
      label(ctx, '+' + (port.buyerQueue.length - slots), overflowX, 88, theme.rose, 9, 'left', market + marketWidth - 4 - overflowX);
    }
  }
  const stationTop = customers ? 137 : 112;
  label(ctx, 'TAWARAN STATIONS', headingsX, stationTop - 5, theme.sky, mini ? 8 : 9, 'left', headingWidth);
  const stations = port.stations.filter(station => station.listed || station.boat);
  const columns = stations.length > 6 && marketWidth >= (customers ? 63 : 57) ? 2 : 1;
  const rows = Math.ceil(stations.length / columns);
  const stationGap = (h - 57 - stationTop) / rows;
  const aisleWidth = customers ? 13 : 0;
  const columnStep = (marketWidth - 7 - aisleWidth) / columns;
  const cardWidth = columnStep - 3;
  const cardHeight = Math.min(44, stationGap - 3);
  const walkX = market + 4 + (columns === 2 ? columnStep : 0) + aisleWidth / 2;
  const walkY = stationTop + 2;
  const walkSpeed = Math.max(.1, (h - 57 - stationTop) / 800);
  if (customers) path(ctx, theme['map-line'], walkX, walkY, walkX, h - 57);
  for (const [i, station] of stations.entries()) {
    const column = i % columns;
    const leftSide = customers && columns === 2 && column === 0;
    const x = market + 5 + column * columnStep + (leftSide ? 0 : aisleWidth);
    const y = stationTop + (Math.floor(i / columns) + .5) * stationGap;
    const b = station.boat;
    const picked = b && selectedSim === port && selected === b.id;
    const color = b ? theme.rose : station.open ? theme.sky : theme.sub;
    const border = picked ? theme.sky : b ? theme.rose : theme['map-line'];
    box(ctx, x, y - cardHeight / 2, cardWidth, cardHeight, b ? theme['alert-wash'] : theme.panel, border, 4);
    hit(hits, pool, 'buyer', station, x, y - cardHeight / 2, cardWidth, cardHeight);
    const iconSize = Math.min(24, cardHeight - 4, cardWidth * (customers && columns === 1 ? .30 : .39));
    const iconX = leftSide ? x + cardWidth - 4 - iconSize / 2 : x + 4 + iconSize / 2;
    const movingSize = Math.min(11, cardHeight * .65, cardWidth * .37);
    const exitElapsed = exiting.get(station.id);
    if (exitElapsed !== undefined) {
      // The walker leaves toward the outer edge. The opposite side stays clear for arrivals.
      const direction = leftSide ? -1 : 1;
      const endX = leftSide ? market + 2 : market + marketWidth + 2;
      const startX = iconX + direction * (iconSize + movingSize) / 2;
      const progress = exitElapsed / BUYER_EXIT_MS;
      const exitY = y + Math.max(0, cardHeight / 2 - movingSize * .6 - 1);
      walkingBuyer(ctx, startX + (endX - startX) * progress, exitY, movingSize, theme.sub,
        exitElapsed, Math.min(1, (1 - progress) * 4));
    }
    const move = b?.customer && buyerMoves?.get(b.customer.id);
    const walkTime = Math.max(0, (y - 1 - walkY) / walkSpeed);
    const elapsed = move?.kind === 'station' ? now - move.start : Infinity;
    if (elapsed < walkTime + BUYER_TURN_MS) {
      if (elapsed >= 0) {
        const turn = Math.max(0, elapsed - walkTime) / BUYER_TURN_MS;
        const walkEnd = y - 1;
        walkingBuyer(ctx, walkX + (iconX - walkX) * turn, Math.min(walkEnd, walkY + walkSpeed * elapsed),
          movingSize, theme.sky, elapsed);
      }
    } else if (!customers || b) {
      buyerIcon(ctx, iconX, b ? y - 1 : y, iconSize, color);
    } else {
      ctx.strokeStyle = theme['map-line'];
      ctx.beginPath(); ctx.arc(iconX, y, iconSize * .19, 0, Math.PI * 2); ctx.stroke();
    }
    const textX = leftSide ? x + 3 : x + iconSize + 7;
    const textWidth = cardWidth - iconSize - 9;
    const showStatus = textWidth >= 28 && cardHeight >= 29;
    const stationName = textWidth >= 28 ? 'Station ' + station.id : 'S' + station.id;
    const customerName = b?.customer && (textWidth >= 28 ? 'Buyer #' : '#') + b.customer.id;
    const primaryLabel = showStatus || !customerName ? stationName : customerName;
    label(ctx, primaryLabel, textX, y + (showStatus ? -2 : 3), theme.text, textWidth >= 53 ? 11 : 9, 'left', textWidth);
    if (showStatus) {
      const status = b ? customerName || 'Negotiating' : station.open ? 'Available' : 'Closed';
      label(ctx, status, textX, y + 10, color, 9, 'left', textWidth);
    }
    if (!b) continue;
    const fraction = clamp((port.t - b.buyerStart) / (b.buyerDue - b.buyerStart), 0, 1) || 0;
    const progressY = y + cardHeight / 2 - 3;
    box(ctx, x + 3, progressY, cardWidth - 6, 2, theme.line);
    box(ctx, x + 3, progressY, (cardWidth - 6) * fraction, 2, color);
    hit(hits, pool, 'boat', b, iconX - iconSize / 2 - 3, y - cardHeight / 2, iconSize + 6, cardHeight);
  }
  const returnY = h - 33;
  const returnWidth = Math.min(boatWidth, pier * .17, 36);
  ctx.setLineDash([4, 5]);
  path(ctx, theme['map-line'], 8, returnY, pier - 5, returnY);
  ctx.setLineDash([]);
  label(ctx, mini ? '← SEA' : '← RETURN TO SEA', 9, h - 12, theme.sky, mini ? 7 : 9, 'left', pier - 16);
  const sold = port.recent.findLast(recent => recent.kind === 'sold');
  if (sold && now - sold.visualTime < 1500) {
    label(ctx, 'SOLD · B' + sold.boat.id, market + marketWidth * .5, h - 18, theme.sky, scale, 'center', marketWidth - 10);
  } else if (customers) {
    label(ctx, 'Catches ready · ' + port.buyerQueue.length, market + marketWidth * .5, h - 18, theme.sub, scale - 1, 'center', marketWidth - 10);
  }
  if (motion.matches) {
    const last = port.recent.findLast(recent => recent.kind === 'departed');
    if (last) label(ctx, 'B' + last.boat.id + ' left', pier / 2, returnY + 3, theme.text, scale, 'center', pier - 16);
  } else {
    for (const recent of port.recent) {
      if (recent.kind !== 'departed') continue;
      const age = (now - recent.visualTime) / BOAT_ANIMATION_MS;
      if (age < 0 || age >= 1) continue;
      const x = pier - 5 - (pier + returnWidth / 2 - 5) * age;
      const picked = selectedSim === port && selected === recent.boat.id;
      harborBoat(ctx, x, returnY, returnWidth, 'returning', picked);
      boatLaneTag(ctx, x, returnY - 10, (mini ? '← B' : 'OUT · B') + recent.boat.id,
        picked ? theme.text : theme.sub, picked ? theme.text : theme.text, pier - 4);
      hit(hits, pool, 'boat', recent.boat, x - returnWidth / 2, returnY - 10, returnWidth, 20);
    }
  }
  if (!port.arrived) label(ctx, 'Awaiting first arrival', left + waitingWidth / 2, 81, theme.sub, mini ? 7 : 10, 'center', waitingWidth - 8);
}


const UNLOADING_BENCHMARK = 'Unloading-only benchmark';

function unloadingBenchmarkText(load, berths) {
  if (!berths) return UNLOADING_BENCHMARK + ' · No open berths';
  return UNLOADING_BENCHMARK + ' · ' + fmt(load * 100, 1) + '% of capacity needed';
}
function setBadge(id, text, state) {
  const node = $(id);
  if (node.textContent !== text) node.textContent = text;
  node.className = 'badge' + (state ? ' ' + state : '');
}
function presetOptions(select, custom = false, presets = PRESETS) {
  presets.forEach((p, i) => select.add(new Option(p.short, i)));
  if (custom) select.add(new Option('Custom settings', '-1'));
}
presetOptions($('preset'), true);
presetOptions($('compare-preset'));
presetOptions($('hist-scenario'), false, STUDY_PRESETS);
$('compare-preset').value = '1';

const FIELDS = {
  lambda: ['Boat arrivals per hour', 'Model assumption', 'λ'],
  c: ['Unloading berths', 'Model assumption', 'c'],
  unload: ['Average unloading time (min)', 'Model assumption', 'S'],
  b: ['Tawaran stations', 'Model assumption', 'b'],
  buyer: ['Average time per sale (min)', 'Model assumption', 'S'],
  behavior: ['What boats do after unloading', 'Model assumption', 'W'],
  distribution: ['Service distribution', 'Model assumption', 'S'],
  cv: ['Unloading coefficient of variation', 'App assumption', 'S'],
  buyerCV: ['Buyer coefficient of variation', 'App assumption', 'S'],
  hours: ['Length of each day (hours)', 'Section II-F', 'T'],
  reps: ['Days per scenario', 'Section II-F', 'r']
};
const SYMBOLS = {
  'λ': ['Mean boat arrival rate in boats per hour', 'arrival'],
  'µ': ['Mean unloading service rate per server', 'unload'],
  'c': ['Number of parallel unloading servers (spaces or personnel)', 'unload'],
  'ρ': ['Unloading server utilization, λ/(cµ) in the benchmark', 'unload queue'],
  'Aᵢ': ['Observed inter-arrival time of boat i', 'arrival'],
  'S': ['Unloading or buyer transaction service time', 'unload market'],
  'Wq': ['Average waiting time in queue', 'queue'],
  'Lq': ['Average queue length', 'queue'],
  'L': ['Average number of boats in the system', 'arrival queue unload exit'],
  'W': ['Average time in the system', 'arrival queue unload market exit'],
  'X': ['Throughput (boats served per unit time)', 'exit'],
  'T': ['Simulation horizon', 'arrival queue unload market exit'],
  'r': ['Number of replications', 'arrival queue unload market exit'],
  'b': ['Number of parallel buyer stations (Section III)', 'market'],
  'A': ['Inter-arrival time, modeled with an exponential distribution', 'arrival'],
  'P₀': ['Probability of an empty M/M/c system (Section II-B)', 'queue unload'],
  'Pwait': ['Probability all M/M/c servers are busy at arrival', 'queue unload'],
  'Nq(t)': ['Number of waiting boats at simulated time t', 'queue'],
  'Ȳ': ['Mean of the performance measure over replications', 'arrival queue unload market exit'],
  's': ['Sample standard deviation over replications', 'arrival queue unload market exit'],
  'Yⱼ': ['Value of the performance measure in replication j', 'arrival queue unload market exit']
};
const inputByKey = new Map();

function parameterMessage(message, error = false) {
  setText('parameter-message', message);
  $('parameter-message').classList.toggle('error', error);
}

for (const [key, [name, source, symbol]] of Object.entries(FIELDS)) {
  const group = element('div', undefined, 'field');
  const heading = element('span');
  const headingLabel = element('label', name);
  headingLabel.htmlFor = 'param-' + key;
  const info = element('button', 'ⓘ', 'symbol');
  info.type = 'button';
  info.title = SYMBOLS[symbol][0];
  info.setAttribute('aria-label', name + ' definition');
  info.addEventListener('click', () => parameterMessage(SYMBOLS[symbol][0]));
  const advanced = ['distribution', 'cv', 'buyerCV', 'hours', 'reps'].includes(key);
  heading.append(headingLabel);
  if (advanced) heading.append(info, element('small', source));
  group.append(heading);
  let input;
  let slider;
  if (RANGE[key]) {
    const [min, max, step] = RANGE[key];
    input = element('input');
    input.type = 'number';
    Object.assign(input, { min, max, step });
    const row = element('div', undefined, 'range-row');
    slider = element('input');
    slider.type = 'range';
    Object.assign(slider, { min, max, step });
    slider.setAttribute('aria-label', name + ' slider');
    slider.addEventListener('input', () => setParam(key, Number(slider.value)));
    row.append(slider);
    row.append(input);
    input.addEventListener('input', () => {
      if (input.value !== '' && input.checkValidity()) setParam(key, Number(input.value));
      else parameterMessage(name + ' must be between ' + min + ' and ' + max + '.', true);
    });
    input.addEventListener('change', () => { if (!input.value || !input.checkValidity()) input.value = params[key]; });
    group.append(row);
  } else {
    input = element('select');
    const values = key === 'distribution' ?
      [['Lognormal', 'lognormal'], ['Exponential', 'exponential'], ['Fixed service time', 'deterministic']] :
      [['Depart after unloading', 'depart'], ['Remain at berth until sale', 'remain']];
    for (const [label, value] of values) input.add(new Option(label, value));
    input.addEventListener('change', () => setParam(key, input.value));
    group.append(input);
  }
  input.id = 'param-' + key;
  inputByKey.set(key, { input, slider });
  $(advanced ? 'advanced-parameter-fields' : 'parameter-fields').append(group);
}

function updateParams() {
  for (const [key, { input, slider }] of inputByKey) {
    if (input.value !== String(params[key])) input.value = params[key];
    const fixed = paperMode || (['cv', 'buyerCV'].includes(key) && params.distribution !== 'lognormal');
    input.disabled = fixed;
    if (slider) {
      slider.value = params[key];
      slider.disabled = fixed;
    }
  }
  $('preset').value = mode;
  const demand = sim.buyerDemand;
  $('scenes').classList.toggle('market-with-buyer-line', !!demand);
  $('buyer-assumption').hidden = !demand;
  if (demand) setText('buyer-assumption', 'Illustrative buyer arrivals · ' + (demand.openingBuyers ?
    demand.openingBuyers + ' already in line at opening, then ' : '0 at opening, ') +
    demand.buyersPerHour + ' per hour on average.');
  setText('market-queue-title', demand ? 'Buyers in line' : 'Catches waiting to sell');
  $('buyers-in-line').hidden = !demand;
  $('buyer-queued').hidden = !!demand;
  $('port').setAttribute('aria-label', 'Live harbor map. ' + (demand ? 'At Bulungan, buyers join the line, take the next available tawaran station, and leave after the sale. ' :
    'At Bulungan, fish icons represent catches waiting to sell. ') + 'Open More simulation tools to select a boat using the keyboard.');
  $('departure-timing').value = params.behavior;
  $('departure-timing').disabled = paperMode;
  for (const option of $('preset').options) {
    const index = Number(option.value);
    option.disabled = paperMode && (index < 0 || index >= STUDY_PRESETS.length);
  }
  for (const option of $('compare-preset').options) {
    option.disabled = paperMode && Number(option.value) >= STUDY_PRESETS.length;
  }
  $('live-seed').value = params.seed;
  $('rep-slider').value = params.reps;
  setText('rep-value', params.reps);
  if (!busyJob && !repResults) setText('batch-status', 'Compare ' + params.reps + ' simulated days per scenario.');
  $('live-seed').disabled = $('new-seed').disabled = $('rep-slider').disabled = paperMode;
  $('paper-mode').setAttribute('aria-pressed', String(paperMode));
  $('parameters').classList.toggle('paper-highlight', paperMode);
  $('published').classList.toggle('paper-highlight', paperMode);
  $('parameter-drawer').classList.toggle('paper-highlight', paperMode);
  document.querySelector('.source-data').classList.toggle('paper-highlight', paperMode);
  setText('scenario-description', mode < 0 ? 'Using the values in Simulation settings.' : PRESETS[mode].guide);
  $('add-berth').disabled = paperMode || sim.done || params.c >= RANGE.c[1];
  $('remove-berth').disabled = paperMode || sim.done || params.c <= 1;
  $('add-buyer').disabled = paperMode || sim.done || params.b >= RANGE.b[1];
  $('remove-buyer').disabled = paperMode || sim.done || params.b <= 1;
  $('toggle-resource').disabled = paperMode || sim.done;
  for (const [index, button] of all('.preset-card').entries()) button.setAttribute('aria-pressed', String(index === mode));
  updateBenchmarks();
}

function updateBenchmarks() {
  const mu = 60 / params.unload;
  const a = erlang(params.lambda, mu, sim.openBerths);
  const load = sim.openBuyers ? params.lambda * params.buyer / (60 * sim.openBuyers) : Infinity;
  const benchmark = unloadingBenchmarkText(a.rho, sim.openBerths);
  const remain = params.behavior === 'remain';
  $('remain-help').hidden = !remain;
  setText('derived', benchmark);
  setText('buyer-load', sim.openBuyers ? 'Catch-side benchmark · ' + fmt(load * 100, 1) + '% of tawaran capacity' : 'No open tawaran stations');
  setText('unload-load', benchmark + (remain ? '. In Remain mode, berths also stay occupied until the catch is sold.' : ''));
  $('buyer-load').className = 'subtle ' + (load >= .8 ? 'worst' : 'best');
  $('unload-load').className = 'subtle ' + (a.rho >= .8 ? 'worst' : 'best');
  if (document.activeElement?.id?.startsWith('calc-')) return;
  $('calc-lambda').value = params.lambda;
  $('calc-mu').value = Number(mu.toFixed(6));
  $('calc-c').value = sim.openBerths;
  drawCalculator(true);
}
function setParam(key, value) {
  if (paperMode || params[key] === value) return;
  const previousTime = sim.t;
  params[key] = value;
  if (key !== 'reps' && key !== 'seed') mode = -1;
  if (key === 'seed' || sim.done && key !== 'reps') resetSimulation();
  else if (key !== 'reps') {
    sim.edit(params, FIELDS[key][0] + ' → ' + value);
    if (comparison && key === 'hours') {
      comparison.edit({ ...comparison.p, [key]: value }, FIELDS[key][0] + ' → ' + value);
    }
  }
  if (key === 'seed') parameterMessage('Seed changed. A new replication is ready.');
  else if (previousTime > 0 && key !== 'reps' && !sim.done) parameterMessage('Updated at ' + clockText(previousTime) + '. Active services retain their scheduled durations.');
  else parameterMessage('Changes take effect as the simulation runs. Work already in progress finishes as scheduled.');
  updateParams();
  updateHUD(true);
}
function choosePreset(index, jumpToLive = false) {
  if (!(index in PRESETS)) { mode = -1; updateParams(); return; }
  mode = index;
  params = preset(index, paperMode ? {} : { seed: params.seed, reps: params.reps, hours: BASE.hours });
  resetSimulation();
  if (jumpToLive) {
    $('live').scrollIntoView({ block: 'start' });
    $('play').focus({ preventScroll: true });
  }
}

function setupCompare() {
  if (comparison && selectedSim === comparison) clearSelection();
  if ($('compare').getAttribute('aria-pressed') !== 'true') { comparison = null; return; }
  const index = Number($('compare-preset').value);
  comparison = new Port(preset(index, { seed: params.seed, hours: params.hours }), { live: true, demand: sim.buyerDemand, animationClock });
  comparison.end = sim.end;
  processThrough(comparison, sim.t, Infinity);
  comparison.clearRecent();
}

function stopJump() {
  jumpId++;
  jumping = false;
}
function redrawHarborMaps() {
  drawPort($('port'), sim, 0);
  if (comparison) drawPort($('port-b'), comparison, 1);
}
function resetSimulation(confirmReset = false) {
  stopJump();
  playing = false;
  targetClock = 0;
  resetConfirmed = confirmReset;
  sim = new Port(params, { live: true, demand: paperMode ? null : LIVE_BUYER_DEMAND, animationClock });
  setupCompare();
  traceDirty = true;
  boatOptions = 0;
  $('boat-select').length = 1;
  clearSelection();
  if (confirmReset) $('boat-filter').value = '';
  $('map-tip').hidden = true;
  $('port').style.cursor = $('port-b').style.cursor = '';
  for (const hits of sceneHits) hits.length = 0;
  updateParams();
  updateHUD(true);
  redrawHarborMaps();
}

function boatIdQuery() {
  return $('boat-filter').value.trim().replace(/^(?:B\s*)?#?\s*/i, '');
}
function selectBoat(boat, port = sim, fromMap = false) {
  if (!boat) return;
  selected = boat.id;
  selectedSim = port;
  $('entity-card').hidden = false;
  $('boat-select').value = port === sim ? String(boat.id) : '';
  if (fromMap && port === sim) {
    const query = boatIdQuery();
    if (query && String(boat.id) !== query) $('boat-filter').value = '';
  }
  traceDirty = true;
  updateEntity();
}
function clearSelection() {
  selected = null;
  selectedSim = null;
  $('entity-card').hidden = true;
  $('boat-select').value = '';
  traceDirty = true;
}
function addDL(dl, rows) {
  for (const [k, v] of rows) dl.append(element('dt', k), element('dd', v));
}
function updateEntity() {
  if (!selectedSim || $('entity-card').hidden) return;
  const port = selectedSim, b = port.boats.get(selected);
  if (!b) return;
  const now = port.t;
  const wait = (b.unloadStart ?? now) - b.arrival;
  const buyerWait = b.unloadEnd === null ? '—' : fmt((b.buyerStart ?? now) - b.unloadEnd, 1) + ' min';
  const heading = element('h3', 'Boat B' + b.id);
  const dl = element('dl', undefined, 'calc-results');
  addDL(dl, [
    ['Boat', b.state], ['Catch', b.catchState], ['Arrival', eventTime(b.arrival)], ['Unloading wait', fmt(wait, 1) + ' min'],
    ['Unload start', eventTime(b.unloadStart)], ['Unload end', eventTime(b.unloadEnd)], ['Catch wait to negotiate', buyerWait],
    ['Negotiation starts', eventTime(b.buyerStart)], ['Sale', eventTime(b.buyerEnd)], ['Departure', eventTime(b.departure)]
  ]);
  if (b.customer) addDL(dl, [['Buyer', '#' + b.customer.id], ['Buyer’s wait in line', fmt((b.buyerStart ?? now) - b.customer.arrival, 1) + ' min']]);
  $('entity-details').replaceChildren(heading, dl);
}
function updateResources() {
  const select = $('resource-select');
  const current = select.value;
  const options = [];
  for (const [type, pool, name] of [['berth', sim.berths, 'Berth'], ['buyer', sim.stations, 'Tawaran station']]) {
    for (const s of pool) if (s.listed || s.boat) {
      options.push(new Option(name + ' ' + s.id + ' · ' + (s.open ? 'open' : 'closed') + (s.boat ? ' / occupied' : ''), type + '-' + (s.id - 1)));
    }
  }
  select.replaceChildren(...options);
  if (options.some(option => option.value === current)) select.value = current;
  updateResourceStatus();
}

function resourceText(s, port, type) {
  return (type === 'berth' ? 'Berth ' : 'Tawaran station ') + s.id + ' · ' + (s.open ? 'open' : 'closed') +
    (s.boat?.customer ? ' · Buyer #' + s.boat.customer.id : '') +
    '\nUtilization ' + (port.t ? fmt(100 * s.area / port.t, 1) + '%' : '—') +
    ' · Served ' + s.served + ' · Mean service ' + (s.served ? fmt(s.minutes / s.served, 1) + ' min' : '—');
}
function updateResourceStatus() {
  const [type, index] = $('resource-select').value.split('-');
  const s = (type === 'berth' ? sim.berths : sim.stations)[Number(index)];
  setText('resource-status', s ? resourceText(s, sim, type).replace('\n', ' · ') : '');
}
function toggleResource(type, index) {
  if (paperMode || sim.done) return;
  sim.toggle(type, index);
  updateParams();
  updateHUD(true);
}
function mapPointer(event, index, activate) {
  const port = index ? comparison : sim;
  if (!port) return;
  const canvas = event.currentTarget;
  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left, y = event.clientY - rect.top;
  const area = sceneHits[index].findLast(h => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h);
  const tooltip = $('map-tip');
  if (!area) { tooltip.hidden = true; canvas.style.cursor = ''; return; }
  const { kind, target } = area;
  const resource = kind === 'berth' || kind === 'buyer';
  if (activate) {
    if (kind === 'boat') selectBoat(target, port, true);
    else if (!index && resource && $('port-tools').open) toggleResource(kind, target.id - 1);
    if (kind !== 'customer') return;
  }
  canvas.style.cursor = kind === 'boat' || kind === 'customer' || !index && resource && !paperMode && $('port-tools').open ? 'pointer' : '';
  const waiting = port.queue.length;
  tooltip.textContent = kind === 'boat' ? 'Boat B' + target.id + ' · ' + target.state + ' / ' + target.catchState +
    (target.customer ? ' · Buyer #' + target.customer.id : '') : kind === 'customer' ?
    'Buyer #' + target.id + ' · Waiting ' + fmt(port.t - target.arrival, 1) + ' min' :
    kind === 'anchorage' ? 'Anchorage · First in, first out\nWaiting ' + waiting + ' · Max queue ' + port.maxQueue +
      ' · Avg. wait ' + fmt(meanOf(port.waitSum, port.waitCount), 1) + ' min' : resourceText(target, port, kind);
  tooltip.hidden = false;
  const board = $('arena').getBoundingClientRect();
  tooltip.style.left = clamp(event.clientX - board.left + 12, 5, Math.max(5, board.width - tooltip.offsetWidth - 6)) + 'px';
  tooltip.style.top = Math.max(0, event.clientY - board.top - tooltip.offsetHeight - 10) + 'px';
}
for (const [index, canvas] of [$('port'), $('port-b')].entries()) {
  canvas.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') mapPointer(e, index, false); });
  canvas.addEventListener('click', e => mapPointer(e, index, true));
  canvas.addEventListener('pointerleave', () => { $('map-tip').hidden = true; });
}
new ResizeObserver(() => { $('map-tip').hidden = true; }).observe($('arena'));

function renderTrace() {
  const filter = $('event-filter').value;
  const query = boatIdQuery();
  const shown = [];
  let matched = 0;
  const filterId = selectedSim === sim && selected !== null && !query;
  let pinned = null;
  for (let i = sim.trace.length - 1; i >= 0; i--) {
    const row = sim.trace[i];
    if ((filter && row.type !== filter) || (query && String(row.id) !== query)) continue;
    if (shown.length < 160) shown.push(row);
    if (filterId && row.id === selected && pinned === null) pinned = row;
    matched++;
  }
  if (pinned && !shown.includes(pinned)) shown.push(pinned);
  const rows = document.createDocumentFragment();
  for (const row of shown) {
    const tr = element('tr');
    if (selectedSim === sim && selected === row.id) tr.className = 'selected';
    const boatCell = element('td', row.id === null ? '—' : undefined);
    if (row.id !== null) {
      const boatButton = element('button', 'B' + row.id);
      boatButton.type = 'button';
      boatButton.dataset.boat = row.id;
      boatCell.append(boatButton);
      tr.dataset.boat = row.id;
    }
    const detail = row.type === 'BuyerArrival' ? 'Buyer #' + row.buyerId + ' · ' + row.detail : row.detail;
    tr.append(element('td', eventTime(row.time)), element('td', row.type), boatCell, element('td', detail));
    rows.append(tr);
  }
  const focusedBoat = document.activeElement?.dataset.boat;
  $('trace-rows').replaceChildren(rows);
  if (focusedBoat) $('trace-rows').querySelector('button[data-boat="' + focusedBoat + '"]')?.focus({ preventScroll: true });
  if (pinned && !playing) $('trace-rows').querySelector('tr.selected')?.scrollIntoView({ block: 'nearest', container: 'nearest' });
  setText('trace-note', matched ? shown.length + ' displayed · ' + matched + ' matching · CSV exports the full trace' : 'No matching events');
  traceDirty = false;
}
$('trace-rows').addEventListener('click', event => {
  const id = Number(event.target.closest('tr')?.dataset.boat);
  if (id) selectBoat(sim.boats.get(id));
});

function updateHUD(force = false) {
  const elapsed = sim.t;
  const portAverage = elapsed ? sim.busyArea / elapsed : null;
  setText('clock', clockText(elapsed));
  setText('arrived', sim.arrived);
  setText('queued', sim.queue.length);
  setText('busy', sim.busy + '/' + sim.berths.filter(s => s.open || s.boat).length);
  setText('buyer-queued', sim.buyerQueue.length);
  setText('buyers-in-line', sim.customerQueue?.length ?? 0);
  setText('completed', sim.sales);
  setText('running-wait', sim.waitCount ? fmt(sim.waitSum / sim.waitCount, 1) + 'm' : '—');
  setText('running-rho', portAverage === null ? '—' : fmt(portAverage * 100, 1) + '%');
  const status = jumping ? 'Finishing day' : sim.done ? 'Day complete' : playing ? 'Running' : sim.t || sim.arrived ? 'Paused' :
    resetConfirmed ? 'Run reset' : 'Ready';
  setBadge('run-status', status, playing || sim.done ? 'stable' : '');
  setText('play', playing || jumping ? 'Ⅱ Pause' : sim.done ? '↻ Play again' : '▶ Play');
  $('step').disabled = jumping || sim.done;
  $('jump').disabled = jumping || sim.done;
  if (force || boatOptions < sim.arrived && $('boat-select').closest('details').open) {
    for (let id = boatOptions + 1; id <= sim.arrived; id++) $('boat-select').add(new Option('Boat B' + id, id));
    boatOptions = sim.arrived;
  }
  if (force) {
    setText('live-announcement', status + ' at ' + clockText(elapsed) + '. ' + sim.queue.length + ' boats waiting. ' +
      (sim.customerQueue ? sim.customerQueue.length + ' buyers in line. ' : '') + sim.sales + ' catches sold.');
    updateResources();
    if (sim.done) updateParams();
  } else if ($('resource-select').closest('details').open) updateResourceStatus();
  if (traceDirty) renderTrace();
  updateEntity();
  renderChecks();
  drawLive();
}
function stopPlayback() {
  advancePlayback(performance.now());
  playing = false;
  stopJump();
  updateHUD(true);
}
function beginPlayback() {
  if (jumping || playing) return;
  if (sim.done) resetSimulation();
  advancePlaybackClocks(performance.now());
  targetClock = sim.t;
  resetConfirmed = false;
  playing = true;
  updateHUD(true);
}
function togglePlayback() {
  if (playing || jumping) stopPlayback();
  else beginPlayback();
}
function processThrough(port, until, limit) {
  let count = 0;
  while (count < limit && !port.done && port.step(until)) count++;
  return count;
}
function advancePlaybackClocks(now) {
  const elapsed = now - lastPlaybackTick;
  if (elapsed <= 0) return;
  lastPlaybackTick = now;
  if (document.hidden) return;

  // Give the figures a readable walking speed while the event clock uses the full multiplier.
  const motionRate = .35 + .65 * (playbackRate - 1) / 9;
  visualClock += elapsed * motionRate;
  if (playing) targetClock = Math.min(sim.end, Math.max(sim.t, targetClock) + elapsed * playbackRate / 1000);
}
function advancePlayback(now) {
  advancePlaybackClocks(now);
  if (!playing || document.hidden) return false;

  const processed = processThrough(sim, targetClock, 400);
  if (comparison) processThrough(comparison, targetClock, 400);
  traceDirty ||= processed > 0;
  if (!sim.done || comparison && !comparison.done) return false;
  playing = false;
  return true;
}
function stepForward() {
  resetConfirmed = false;
  stopPlayback();
  const next = Math.min(sim.peek(), comparison?.peek() ?? Infinity, sim.end);
  if (comparison) {
    if (sim.peek() <= next) sim.step(next);
    else if (!sim.done) sim.step(next);
    if (!comparison.done) comparison.step(next);
  } else if (!sim.done) sim.step();
  traceDirty = true;
  updateHUD(true);
}
async function jumpToEnd() {
  resetConfirmed = false;
  playing = false;
  jumping = true;
  const id = ++jumpId;
  updateHUD(true);
  while (id === jumpId && (!sim.done || comparison && !comparison.done)) {
    processThrough(sim, sim.end, 260);
    sim.clearRecent();
    if (comparison) {
      processThrough(comparison, comparison.end, 260);
      comparison.clearRecent();
    }
    traceDirty = true;
    updateHUD();
    if (!sim.done || comparison && !comparison.done) await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (id === jumpId) { jumping = false; updateHUD(true); }
}

function adjustSplit(value) {
  const split = clamp(Number(value), 25, 75);
  $('split-range').value = split;
  $('scenes').style.setProperty('--split', split + '%');
}
$('split-range').addEventListener('input', e => adjustSplit(e.target.value));
$('divider').addEventListener('pointerdown', e => $('divider').setPointerCapture(e.pointerId));
$('divider').addEventListener('pointermove', e => {
  if (!$('divider').hasPointerCapture(e.pointerId)) return;
  const rect = $('scenes').getBoundingClientRect();
  adjustSplit(100 * (e.clientX - rect.left) / rect.width);
});
$('compare').addEventListener('click', () => {
  const enabled = $('compare').getAttribute('aria-pressed') !== 'true';
  $('compare').setAttribute('aria-pressed', String(enabled));
  $('compare-scene').hidden = $('comparison-tools').hidden = $('divider').hidden = !enabled;
  $('scenes').classList.toggle('comparing', enabled);
  setupCompare();
  updateHUD(true);
});
$('compare-preset').addEventListener('change', () => {
  setupCompare();
  updateHUD(true);
});
$('heat').addEventListener('click', () => {
  heat = !heat;
  $('heat').setAttribute('aria-pressed', String(heat));
});
for (const [id, key, sign] of [
  ['add-berth', 'c', 1], ['remove-berth', 'c', -1], ['add-buyer', 'b', 1], ['remove-buyer', 'b', -1]
]) $(id).addEventListener('click', () => setParam(key, clamp(params[key] + sign, 1, 12)));
$('toggle-resource').addEventListener('click', () => {
  const [kind, index] = $('resource-select').value.split('-');
  toggleResource(kind, Number(index));
});
$('resource-select').addEventListener('change', updateResourceStatus);
$('boat-select').addEventListener('change', e => {
  if (e.target.value) selectBoat(sim.boats.get(Number(e.target.value)));
  else clearSelection();
});
$('boat-select').closest('details').addEventListener('toggle', () => updateHUD(true));
$('close-entity').addEventListener('click', () => { clearSelection(); updateHUD(); });
function changeSpeed(event) {
  // Charge elapsed time at the previous rate up to the instant the slider moves.
  advancePlaybackClocks(performance.now());
  playbackRate = Number(event.currentTarget.value);
  setText('speed-value', playbackRate + '×');
}
$('speed').addEventListener('input', changeSpeed);
$('speed').addEventListener('change', changeSpeed);
document.addEventListener('visibilitychange', () => { lastPlaybackTick = performance.now(); });
$('departure-timing').addEventListener('change', e => setParam('behavior', e.target.value));
$('play').addEventListener('click', togglePlayback);
$('step').addEventListener('click', stepForward);
$('reset').addEventListener('click', () => resetSimulation(true));
$('jump').addEventListener('click', jumpToEnd);
$('hero-run').addEventListener('click', beginPlayback);
$('new-seed').addEventListener('click', () => setParam('seed', crypto.getRandomValues(new Uint32Array(1))[0]));
$('live-seed').addEventListener('change', e => {
  if (e.target.value && e.target.checkValidity()) setParam('seed', Number(e.target.value));
  else e.target.value = params.seed;
});
$('rep-slider').addEventListener('input', e => setParam('reps', Number(e.target.value)));
$('preset').addEventListener('change', e => {
  const index = Number(e.target.value);
  choosePreset(index);
  if (index === -1) $('parameter-drawer').showModal();
});
$('baseline-reset').addEventListener('click', () => {
  params = { ...BASE };
  mode = 0;
  resetSimulation();
});
$('paper-mode').addEventListener('click', () => {
  paperMode = !paperMode;
  if (paperMode) {
    $('published').open = true;
    if (Number($('compare-preset').value) >= STUDY_PRESETS.length) $('compare-preset').value = '1';
    choosePreset(mode >= 0 && mode < STUDY_PRESETS.length ? mode : 0);
  } else resetSimulation();
});
$('parameters').addEventListener('click', () => $('parameter-drawer').showModal());
$('close-parameters').addEventListener('click', () => $('parameter-drawer').close());
$('shortcuts').addEventListener('click', () => $('help-dialog').showModal());
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') ||
      e.target.closest('input, select, textarea, [contenteditable="true"]')) return;
  if (e.key === ' ' && e.target.closest('#live') && !e.target.closest('button, a, summary')) {
    e.preventDefault();
    togglePlayback();
  }
  if (e.key.toLowerCase() === 'n') stepForward();
  if (e.key.toLowerCase() === 'r') resetSimulation(true);
  if (e.key.toLowerCase() === 't') flipTheme();
  if (e.key === '?') $('help-dialog').showModal();
});

$('fullscreen').addEventListener('click', () => {
  const enlarged = $('arena').classList.toggle('map-expanded');
  $('fullscreen').setAttribute('aria-expanded', String(enlarged));
  setText('fullscreen', enlarged ? 'Shrink map' : 'Expand map');
  $('arena').scrollIntoView({ block: 'nearest' });
});
function download(file, blob) {
  const url = URL.createObjectURL(blob);
  const a = element('a');
  a.download = file;
  a.href = url;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('screenshot').addEventListener('click', () => {
  drawPort($('port'), sim, 0);
  let canvas = $('port');
  if (comparison) {
    const second = $('port-b');
    drawPort(second, comparison, 1);
    canvas = element('canvas');
    canvas.width = $('port').width + second.width;
    canvas.height = Math.max($('port').height, second.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage($('port'), 0, 0);
    ctx.drawImage(second, $('port').width, 0);
  }
  canvas.toBlob(blob => { if (blob) download('mercedes-port-' + params.seed + '.png', blob); });
});
function downloadCSV(file, rows) {
  const csv = rows.map(row => row.map(value => '"' + String(value ?? '').replaceAll('"', '""') + '"').join(',')).join('\r\n');
  download(file, new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
}
$('trace-export').addEventListener('click', () => downloadCSV('mercedes-event-trace.csv', [
  ['Time (min)', 'Clock', 'Event', 'Boat ID', 'Details', 'Buyer ID'],
  ...sim.trace.map(r => [r.time, eventTime(r.time), r.type, r.id, r.detail, r.buyerId])
]));
for (const type of EVENTS) $('event-filter').add(new Option(type, type));
$('event-filter').addEventListener('change', () => { traceDirty = true; renderTrace(); });
$('boat-filter').addEventListener('input', () => { traceDirty = true; renderTrace(); });
function setTraceFloating(floating) {
  const panel = $('trace-panel');
  panel.classList.toggle('floating', floating);
  $('trace-float').setAttribute('aria-pressed', String(floating));
  setText('trace-float', floating ? 'Dock' : 'Undock');
  for (const prop of ['left', 'top', 'width', 'height', 'right', 'bottom']) panel.style.removeProperty(prop);
}
$('trace-float').addEventListener('click', () => setTraceFloating(!$('trace-panel').classList.contains('floating')));
$('live-history').addEventListener('toggle', () => {
  if (!$('live-history').open) setTraceFloating(false);
});
matchMedia('(max-width: 740px)').addEventListener('change', e => { if (e.matches) setTraceFloating(false); });
let drag = null;
$('trace-grip').addEventListener('pointerdown', e => {
  if (e.target.closest('button') || !$('trace-panel').classList.contains('floating')) return;
  const r = $('trace-panel').getBoundingClientRect();
  drag = { x: e.clientX - r.left, y: e.clientY - r.top };
  e.currentTarget.setPointerCapture(e.pointerId);
});
$('trace-grip').addEventListener('pointermove', e => {
  if (!drag) return;
  const panel = $('trace-panel');
  panel.style.left = clamp(e.clientX - drag.x, 0, Math.max(0, innerWidth - panel.offsetWidth)) + 'px';
  panel.style.top = clamp(e.clientY - drag.y, 0, Math.max(0, innerHeight - panel.offsetHeight)) + 'px';
  panel.style.right = panel.style.bottom = 'auto';
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) $('trace-grip').addEventListener(name, () => { drag = null; });


/* Charts and statistical reporting. */
function chartBase(id, max, options = {}) {
  const canvas = $(id);
  const s = surface(canvas);
  if (!s) return null;
  const { ctx, width: w, height: h } = s;
  const base = h - 29, top = 15, left = 43, right = w - (options.right ?? 12);
  const y = v => base - (base - top) * v / max;
  if (options.threshold !== undefined) {
    ctx.fillStyle = theme['alert-wash'];
    ctx.fillRect(left, top, right - left, y(options.threshold) - top);
  }
  for (let i = 0; i <= 4; i++) {
    const v = i * max / 4;
    path(ctx, theme.line, left, y(v), right, y(v));
    label(ctx, options.usage ? fmt(v, 2) : fmt(v, v % 1 === 0 ? 0 : 1), left - 5, y(v) + 4, theme.sub, 9, 'right');
  }
  if (options.limit !== undefined) {
    ctx.setLineDash([4, 4]);
    path(ctx, theme.rose, left, y(options.limit), right, y(options.limit));
    ctx.setLineDash([]);
  }
  const hits = [];
  chartHits.set(id, hits);
  return { ...s, left, right, top, base, y, hits };
}
function stepLine(ctx, series, x, y, key, end, color) {
  if (!series.length) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x(series[0].time), y(series[0][key]));
  for (let i = 1; i < series.length; i++) {
    ctx.lineTo(x(series[i].time), y(series[i - 1][key]));
    ctx.lineTo(x(series[i].time), y(series[i][key]));
  }
  ctx.lineTo(x(end), y(series.at(-1)[key]));
  ctx.stroke();
  ctx.lineWidth = 1;
}

function drawLive() {
  const s = chartBase('live-chart', Math.max(4, Math.ceil(sim.maxQueue / 4) * 4), { right: 34 });
  if (!s) return;
  const { ctx, left, right, base, top, y, hits } = s;
  const x = t => left + (right - left) * t / sim.end;
  const u = value => base - (base - top) * value;
  ctx.fillStyle = theme['alert-wash'];
  ctx.fillRect(left, top, right - left, u(.8) - top);
  label(ctx, 'ρ 1.0', right + 2, top + 4, theme.rose, 8);
  label(ctx, '0.8', right + 3, u(.8) + 3, theme.rose, 8);
  label(ctx, '0', right + 3, base + 4, theme.sky, 8);
  const ticks = Math.min(6, Math.max(2, Math.floor((right - left) / 70)));
  for (let i = 0; i <= ticks; i++) {
    const time = sim.end * i / ticks;
    label(ctx, clockText(time), x(time), base + 17, theme.sub, 9, 'center');
  }
  if (lines.queue) stepLine(ctx, sim.series, x, y, 'q', sim.t, theme.rose);
  if (lines.rho) stepLine(ctx, sim.series, x, u, 'usage', sim.t, theme.sky);
  for (const marker of sim.markers) {
    const px = x(marker.time);
    ctx.setLineDash([3, 3]);
    path(ctx, theme.text, px, top, px, base);
    ctx.setLineDash([]);
    hits.push({ x: px - 4, y: top, w: 8, h: base - top, text: clockText(marker.time) + ' · ' + marker.label });
  }
  const latest = sim.markers.at(-1);
  setText('change-log', latest ? clockText(latest.time) + ' · ' + latest.label + ' (' + sim.markers.length + ' live changes)' :
    'Live changes are marked on the chart. Utilization above 0.80 is shaded.');
  s.canvas = $('live-chart');
  s.canvas.setAttribute('aria-label', 'Live chart. Boat queue ' + sim.queue.length + ', busy berths ' + sim.busy + ', clock ' + clockText(sim.t));
}
for (const [id, key] of [['queue-series', 'queue'], ['rho-series', 'rho']]) $(id).addEventListener('click', () => {
  lines[key] = !lines[key];
  $(id).setAttribute('aria-pressed', String(lines[key]));
  drawLive();
});

function chartButton(s, center, width, low, high, text, scenario) {
  const y = Math.min(low, high);
  s.hits.push({ x: center - width / 2, y, w: width, h: Math.max(5, Math.abs(high - low)), text, scenario });
}

function paintSummaryChart(id, key, time, options = {}) {
  const metric = repResults.map(r => r.summary[key]);
  const maximum = Math.max(1, ...metric.map(r => (r.mean ?? 0) + (r.ci ?? 0) * 1.2));
  const s = chartBase(id, options.usage ? 1.12 : maximum, options);
  if (!s) return;
  const { ctx, left, right, base, y } = s;
  const width = (right - left) / metric.length;
  for (const [i, stats] of metric.entries()) {
    const center = left + width * (i + .5);
    const bar = Math.min(48, width * .52);
    const value = stats.mean ?? 0;
    const color = options.usage && value >= .8 || i === 3 ? theme.rose : theme.blue;
    box(ctx, center - bar / 2, y(value * time), bar, Math.max(2, base - y(value * time)), color, null, 3);
    if (stats.ci !== null && !options.usage) {
      const hi = y((value + stats.ci) * time), lo = y(Math.max(0, value - stats.ci) * time);
      path(ctx, theme.text, center, hi, center, lo);
      path(ctx, theme.text, center - 5, hi, center + 5, hi);
      path(ctx, theme.text, center - 5, lo, center + 5, lo);
    }
    label(ctx, PRESETS[i].short, center, base + 16, theme.sub, width < 72 ? 8 : 10, 'center');
    chartButton(s, center, width, base, Math.min(y(value), s.top + 10), PRESETS[i].name + '\n' + ciText(stats, options.usage ? 3 : 2) + ' · 95% CI', i);
  }
  $(id).setAttribute('aria-label', metric.map((row, i) => PRESETS[i].short + ': ' + ciText(row)).join('. '));
}
function componentColors() { return [theme.rose, theme.blue, theme.sub, theme.sky]; }
for (const [i, name] of partNames.entries()) {
  const button = element('button', name);
  button.type = 'button';
  button.setAttribute('aria-pressed', 'true');
  const dot = element('i');
  button.prepend(dot);
  button.addEventListener('click', () => {
    activeParts[i] = !activeParts[i];
    button.setAttribute('aria-pressed', String(activeParts[i]));
    if (repResults) drawParts(1);
  });
  $('parts-legend').append(button);
}
function drawParts(time) {
  const parts = repResults.map(result => partNames.map((_, i) => summarize(result.raw.map(r => r.parts[i]))));
  const sum = (list, shown) => list.reduce((total, part, i) => total + (shown[i] ? part.mean ?? 0 : 0), 0);
  const max = Math.max(1, ...parts.map(part => sum(part, activeParts))) * 1.07;
  const s = chartBase('chart-parts', max);
  if (!s) return;
  const { ctx, left, right, base, y } = s;
  const palette = componentColors();
  all('i', $('parts-legend')).forEach((dot, i) => { dot.style.background = palette[i]; });
  const width = (right - left) / parts.length;
  for (const [i, part] of parts.entries()) {
    const x = left + width * (i + .5);
    const bar = width * .61;
    let total = 0;
    for (const [k, stat] of part.entries()) {
      if (!activeParts[k]) continue;
      const baseY = y(total);
      total += (stat.mean ?? 0) * time;
      box(ctx, x - bar / 2, y(total), bar, baseY - y(total), palette[k], null, 1);
    }
    label(ctx, PRESETS[i].short, x, base + 16, theme.sub, width < 72 ? 8 : 10, 'center');
    chartButton(s, x, width, base, s.top, PRESETS[i].name + '\n' +
      partNames.map((label, j) => label + ': ' + ciText(part[j]) + ' min').join('\n'), i);
  }
  $('chart-parts').setAttribute('aria-label', 'Stacked averages of unloading wait, unloading service, buyer wait and buyer service');
}
function drawDistribution() {
  const index = Number($('hist-scenario').value);
  const values = repResults[index].raw.map(r => r.wq).filter(Number.isFinite);
  const lo = values.length ? Math.min(...values) : 0;
  const hi = values.length ? Math.max(lo + .01, ...values) : 1;
  const count = clamp(Math.ceil(Math.sqrt(values.length)), 3, 14);
  const buckets = Array(count).fill(0);
  const dx = (hi - lo) / count;
  for (const value of values) buckets[Math.min(count - 1, Math.floor((value - lo) / dx))]++;
  const s = chartBase('chart-hist', Math.max(4, Math.ceil(Math.max(...buckets) / 4) * 4));
  if (!s) return;
  const { ctx, left, right, y, base } = s;
  const w = (right - left) / count;
  buckets.forEach((value, i) => {
    const x = left + i * w;
    box(ctx, x + 1, y(value), Math.max(1, w - 2), base - y(value), theme.blue, null, 2);
    if (i % Math.ceil(count / 6) === 0) label(ctx, fmt(lo + i * dx, 1), x, base + 15, theme.sub, 9, 'center');
    chartButton(s, x + w / 2, w, base, s.top, fmt(lo + i * dx, 2) + '–' + fmt(lo + (i + 1) * dx, 2) + ' min\n' + value + ' replications');
  });
  $('chart-hist').setAttribute('aria-label', PRESETS[index].name + ' unloading wait histogram for ' + values.length + ' replications');
}
function drawPrecision() {
  const index = Number($('hist-scenario').value);
  const values = (liveWaitSamples?.[index] ?? repResults?.[index].raw.map(r => r.wq) ?? []).filter(Number.isFinite);
  const widths = values.map((_, i) => i ? summarize(values.slice(0, i + 1)).ci : null);
  const s = chartBase('chart-ci', Math.max(1, ...widths.slice(1)) * 1.03);
  if (!s) return;
  const { ctx, left, right, y, base } = s;
  const x = i => left + (right - left) * (i - 1) / Math.max(1, values.length - 2);
  ctx.beginPath();
  ctx.strokeStyle = theme.sky;
  ctx.lineWidth = 2;
  for (let i = 1; i < widths.length; i++) {
    const px = x(i), py = y(widths[i]);
    if (i === 1) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
    s.hits.push({ x: px - 4, y: s.top, w: 8, h: base - s.top, text: 'r = ' + (i + 1) + ' · ' + fmt(widths[i]) + ' min half-width' });
  }
  ctx.stroke();
  if (widths.length === 2) box(ctx, x(1) - 2, y(widths[1]) - 2, 4, 4, theme.sky);
  for (const i of new Set([1, Math.max(1, Math.floor(values.length / 2) - 1), values.length - 1])) {
    if (i > 0) label(ctx, String(i + 1), x(i), base + 15, theme.sub, 9, 'center');
  }
  label(ctx, values.length < 2 ? 'Two estimates needed' : 'replications', (left + right) / 2, base + 27, theme.sub, 9, 'center');
  $('chart-ci').setAttribute('aria-label', PRESETS[index].name + ' confidence interval half-width across sample sizes');
}
function drawBatch(time = 1) {
  if (!repResults) return;
  paintSummaryChart('chart-wq', 'wq', time);
  paintSummaryChart('chart-rho', 'rho', time, { usage: true, threshold: .8, limit: 1 });
  drawParts(time);
  paintSummaryChart('chart-x', 'x', time);
  drawDistribution();
  drawPrecision();
}
$('hist-scenario').addEventListener('change', () => { drawDistribution(); drawPrecision(); });

function chartTip(text, clientX, clientY) {
  const tip = $('chart-tooltip');
  tip.textContent = text;
  tip.hidden = !text;
  if (!text) return;
  tip.style.left = clamp(clientX + 10, 4, Math.max(4, innerWidth - tip.offsetWidth - 5)) + 'px';
  tip.style.top = clamp(clientY + 10, 4, Math.max(4, innerHeight - tip.offsetHeight - 5)) + 'px';
}
for (const canvas of all('canvas.chart')) {
  let keyboardIndex = -1;
  const findHit = e => {
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    return (chartHits.get(canvas.id) ?? []).findLast(hit => px >= hit.x && px <= hit.x + hit.w && py >= hit.y && py <= hit.y + hit.h);
  };
  canvas.addEventListener('pointermove', e => {
    const hit = findHit(e);
    canvas.style.cursor = hit?.scenario !== undefined ? 'pointer' : 'default';
    if (hit) chartTip(hit.text, e.clientX, e.clientY);
    else if (canvas.id === 'live-chart') {
      const rect = canvas.getBoundingClientRect();
      const time = clamp((e.clientX - rect.left - 43) / Math.max(1, rect.width - 77), 0, 1) * sim.end;
      const point = time > sim.t ? null : sim.series.findLast(p => p.time <= time);
      chartTip(point ? clockText(time) + ' · ' + point.q + ' waiting · ' + fmt(point.usage * 100, 1) + '% busy' : '', e.clientX, e.clientY);
    } else chartTip('', 0, 0);
  });
  canvas.addEventListener('pointerleave', () => chartTip('', 0, 0));
  canvas.addEventListener('blur', () => chartTip('', 0, 0));
  canvas.addEventListener('click', e => {
    const hit = findHit(e);
    if (hit?.scenario !== undefined) { chartTip('', 0, 0); choosePreset(hit.scenario, true); }
  });
  canvas.addEventListener('keydown', e => {
    const hits = chartHits.get(canvas.id) ?? [];
    if (!hits.length) return;
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      if (keyboardIndex < 0) keyboardIndex = e.key === 'ArrowRight' ? 0 : hits.length - 1;
      else keyboardIndex = (keyboardIndex + hits.length + (e.key === 'ArrowRight' ? 1 : -1)) % hits.length;
      const rect = canvas.getBoundingClientRect();
      chartTip(hits[keyboardIndex].text, rect.left + hits[keyboardIndex].x, rect.top + 12);
    }
    if (e.key === 'Enter' && hits[keyboardIndex]?.scenario !== undefined) {
      chartTip('', 0, 0);
      choosePreset(hits[keyboardIndex].scenario, true);
    }
  });
}

for (const [index, p] of STUDY_PRESETS.entries()) {
  const button = element('button', undefined, 'preset-card');
  button.type = 'button';
  button.append(element('strong', p.short), element('small', p.guide));
  const metrics = element('span', undefined, 'scenario-metrics');
  metrics.hidden = true;
  button.append(metrics);
  button.addEventListener('click', () => choosePreset(index, true));
  button.title = 'Open ' + p.name + ' in the live simulator';
  $('scenario-cards').append(button);
}

function showScenarioAverages() {
  const measures = [
    ['wq', 'Wait to unload', ' min'],
    ['buyerWait', 'Wait for a buyer', ' min'],
    ['x', 'Catches sold per hour', '']
  ];
  for (const [index, row] of all('.scenario-metrics').entries()) {
    row.replaceChildren(...measures.map(([key, label, unit]) => {
      const value = repResults[index].summary[key].mean;
      const metric = element('span', undefined, 'scenario-metric');
      metric.append(element('span', label), element('b', value === null ? '—' : fmt(value, 1) + unit));
      return metric;
    }));
    row.hidden = false;
  }
}

function executeJob(job, update, fallback) {
  if (location.protocol === 'file:' || typeof Worker !== 'function') {
    fallback();
    return runJob(job, update, true);
  }
  return new Promise((resolve, reject) => {
    let worker;
    let recovered = false;
    const recover = () => {
      if (recovered) return;
      recovered = true;
      worker?.terminate();
      fallback();
      runJob(job, update, true).then(resolve, reject);
    };
    try {
      worker = new Worker('./worker.js');
      worker.addEventListener('error', event => { event.preventDefault(); recover(); });
      worker.addEventListener('messageerror', recover);
      worker.onmessage = ({ data }) => {
        if (data.error) { recover(); return; }
        if (data.groups) { worker.terminate(); resolve(data.groups); }
        else update(data.scenario, data.rep, data.wait);
      };
      worker.postMessage(job);
    } catch { recover(); }
  });
}
function lockJobs(locked) {
  busyJob = locked;
  $('run-demo').disabled = $('demo-comparison').disabled = $('run-batch').disabled = $('verify-run').disabled = locked;
}
function currentDemo() {
  return DEMO_COMPARISONS[$('demo-comparison').value];
}

function resetDemo() {
  const demo = currentDemo();
  setText('demo-description', demo.description);
  setText('demo-input-label', demo.inputLabel);
  setText('demo-status', '');
  $('demo-results').hidden = true;
  $('demo-rows').replaceChildren();
}

function renderDemoRows(demo, groups) {
  const rows = groups.map((raw, rowIndex) => {
    const index = demo.indices[rowIndex];
    const row = element('tr');
    const name = element('th');
    name.scope = 'row';
    const button = element('button', PRESETS[index].name);
    button.type = 'button';
    button.title = 'Open this scenario in the live map';
    button.addEventListener('click', () => {
      if (index >= STUDY_PRESETS.length) paperMode = false;
      params = { ...BASE };
      choosePreset(index, true);
      $('live').scrollIntoView({ behavior: motion.matches ? 'auto' : 'smooth', block: 'start' });
    });
    name.append(button);
    const { wq, buyerWait, x } = aggregate(raw);
    row.append(name, element('td', String(preset(index)[demo.key])),
      element('td', fmt(wq.mean, 2)), element('td', fmt(buyerWait.mean, 2)), element('td', fmt(x.mean, 2)));
    return row;
  });
  $('demo-rows').replaceChildren(...rows);
  $('demo-results').hidden = false;
}

$('demo-comparison').addEventListener('change', resetDemo);
$('run-demo').addEventListener('click', async () => {
  if (busyJob) return;
  resetDemo();
  lockJobs(true);
  setText('demo-status', 'Running ' + BASE.reps + ' simulated days per scenario…');
  try {
    const comparison = $('demo-comparison').value;
    const groups = await executeJob({ type: 'demo', comparison, params: BASE }, () => {}, () => {});
    renderDemoRows(DEMO_COMPARISONS[comparison], groups);
    setText('demo-status', 'Results from ' + BASE.reps + ' runs per scenario. Select a row name to open its live map.');
  } catch {
    setText('demo-status', 'The comparison could not finish. Try running it again.');
  } finally {
    lockJobs(false);
  }
});
setText('demo-settings', BASE.reps + ' runs per scenario · ' + BASE.hours + ' hours per run · ' +
  BASE.c + ' berths · ' + BASE.unload + ' min to unload · ' + BASE.b + ' buyer stations · Depart mode');
resetDemo();

function resultsTable() {
  const keys = ['wq', 'lq', 'rho', 'w', 'x', 'buyerWait'];
  const tbody = $('result-rows');
  tbody.replaceChildren();
  for (const [i, data] of repResults.entries()) {
    const tr = element('tr');
    const name = element('th');
    name.scope = 'row';
    const button = element('button', PRESETS[i].name);
    button.addEventListener('click', () => choosePreset(i, true));
    name.append(button);
    tr.append(name);
    for (const key of keys) {
      const stat = data.summary[key];
      const td = element('td', ciText(stat, key === 'rho' ? 3 : 2));
      td.title = 'n = ' + stat.n + ' · s² = ' + fmt(stat.variance, 4) + ' · SE = ' + fmt(stat.se, 4);
      const values = repResults.map(r => r.summary[key].mean).filter(Number.isFinite);
      const min = Math.min(...values), max = Math.max(...values);
      if (min < max) {
        if (stat.mean === (key === 'x' ? max : min)) td.className = 'best';
        if (stat.mean === (key === 'x' ? min : max)) td.className = 'worst';
      }
      const baseline = repResults[0].summary[key].mean;
      if (i && ['wq', 'w'].includes(key) && baseline > 0 && stat.mean !== null) {
        const change = (stat.mean / baseline - 1) * 100;
        td.append(element('span', (change > 0 ? '+' : '') + fmt(change, 1) + '%', 'delta ' + (change > 0 ? 'worst' : change < 0 ? 'best' : '')));
      }
      tr.append(td);
    }
    tbody.append(tr);
  }
}

$('run-batch').addEventListener('click', async () => {
  if (busyJob) return;
  lockJobs(true);
  const p = { ...params };
  let fallback = false, lastMessage = 0;
  const progress = $('batch-progress');
  progress.max = p.reps * STUDY_PRESETS.length;
  progress.value = 0;
  progress.hidden = false;
  liveWaitSamples = STUDY_PRESETS.map(() => []);
  const precisionCard = $('chart-ci').closest('article');
  const cards = all('#batch-charts > article');
  if (!repResults) {
    $('batch-charts').hidden = false;
    for (const card of cards) card.hidden = card !== precisionCard;
  }
  drawPrecision();
  setText('batch-status', 'Running four scenarios…');
  try {
    const groups = await executeJob({ type: 'batch', params: p }, (i, rep, wait) => {
      progress.value = i * p.reps + rep;
      liveWaitSamples[i][rep - 1] = wait;
      if (performance.now() - lastMessage > 100 || rep === p.reps) {
        lastMessage = performance.now();
        setText('batch-status', PRESETS[i].short + ' · Day ' + rep + ' of ' + p.reps + (fallback ? ' · local processing' : ''));
        drawPrecision();
      }
    }, () => {
      fallback = true;
      setText('batch-info', 'Running in small browser batches. The worker is unavailable in this context.');
    });
    if (!fallback) setText('batch-info', 'Running more days usually makes the estimated averages more precise.');
    repResults = groups.map(raw => ({ raw, summary: aggregate(raw) }));
    liveWaitSamples = null;
    batchInfo = p;
    resultsTable();
    showScenarioAverages();
    $('batch-detail').hidden = false;
    $('batch-charts').hidden = false;
    for (const card of cards) card.hidden = false;
    $('export-raw').disabled = $('export-summary').disabled = false;
    setText('batch-status', 'Comparison complete. Cards show averages from ' + p.reps + ' simulated days per scenario.');
    setText('batch-window', 'Each day ran for ' + p.hours + ' hours. Random seed ' + p.seed + '.');
    const start = performance.now();
    function animate(now) {
      const fraction = motion.matches ? 1 : clamp((now - start) / 390, 0, 1);
      drawBatch(1 - (1 - fraction) ** 3);
      if (fraction < 1) requestAnimationFrame(animate);
    }
    requestAnimationFrame(animate);
  } catch (error) {
    setText('batch-status', 'Replications stopped: ' + error.message);
    liveWaitSamples = null;
    if (!repResults) $('batch-charts').hidden = true;
  } finally {
    progress.hidden = true;
    lockJobs(false);
  }
});
$('export-raw').addEventListener('click', () => {
  if (!repResults) return;
  downloadCSV('mercedes-replications.csv', [
    ['scenario', 'replication', 'seed', 'hours', ...METRICS, 'arrived', 'departures', 'vessels_at_T', 'completed',
      'sold_cohort_unloading_wait', 'sold_cohort_unloading_service', 'sold_cohort_buyer_wait', 'sold_cohort_buyer_service'],
    ...repResults.flatMap((r, i) => r.raw.map((row, j) =>
      [PRESETS[i].name, j + 1, row.seed, batchInfo.hours, ...METRICS.map(key => row[key]),
        row.arrived, row.departures, row.vessels, row.completed, ...row.parts]))
  ]);
});
$('export-summary').addEventListener('click', () => {
  if (!repResults) return;
  downloadCSV('mercedes-summary.csv', [
    ['scenario', 'hours', 'base_seed', 'metric', 'n', 'mean', 'variance', 'SE', 'CI95_half_width'],
    ...repResults.flatMap((r, i) => METRICS.map(key => {
      const stat = r.summary[key];
      return [PRESETS[i].name, batchInfo.hours, batchInfo.seed, key, stat.n, stat.mean, stat.variance, stat.se, stat.ci];
    }))
  ]);
});


/* Verification, equation explorer and onboarding. */
function renderChecks() {
  const metrics = sim.metrics();
  const bothStagesStarted = sim.waitCount > 0 && sim.buyerCount > 0;
  const checks = [
    ['entities', 'Entities created and linked to unloaded catches', bothStagesStarted],
    ['fcfs', 'Both queues serve requests in FCFS order', bothStagesStarted],
    ['capacity', 'Resource assignments respect open capacity', bothStagesStarted],
    ['estimators', 'Time integrals, turnaround parts and ending counts reconcile', sim.t > 0]
  ];
  const list = $('checks');
  const key = checks.map(([id, , ready]) => ready ? metrics.checks[id] : '-').join('/');
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  list.replaceChildren(...checks.map(([id, name, ready]) => {
    const li = element('li');
    const ok = metrics.checks[id];
    li.append(element('strong', !ready ? '○ Pending' : ok ? '✓ Pass' : '× Fail', ready ? ok ? 'best' : 'worst' : 'subtle'),
      document.createTextNode(' ' + name));
    return li;
  }));
}
function renderVerifyRows(benchmark, summary = null) {
  let passes = 0;
  const keys = [['wq', 'Wq (min)'], ['lq', 'Lq (boats)'], ['rho', 'ρ']];
  $('verify-rows').replaceChildren(...keys.map(([key, labelText]) => {
    const a = benchmark[key], stat = summary?.[key], precision = key === 'rho' ? 4 : 3;
    const delta = stat?.mean == null || !Number.isFinite(a) ? null : Math.abs(a - stat.mean);
    const percent = delta === null ? null : a === 0 ? (delta === 0 ? 0 : Infinity) : 100 * delta / a;
    const ok = delta !== null && ((stat.ci !== null && delta <= stat.ci + 1e-12) || percent < 5);
    passes += Number(ok);
    const tr = element('tr');
    tr.append(element('th', labelText), element('td', fmt(a, precision)), element('td', stat ? ciText(stat, precision) : '—'),
      element('td', percent === null ? '—' : percent === Infinity ? '∞' : fmt(percent, 1) + '%'),
      element('td', stat ? ok ? '✓ Pass' : '× Outside tolerance' : '—', stat ? ok ? 'best' : 'worst' : ''));
    return tr;
  }));
  if (summary) setBadge('verify-badge', passes === 3 ? '✓ Pass' : '× ' + passes + '/3 passed', passes === 3 ? 'stable' : 'alert');
}
renderVerifyRows(erlang(BASE.lambda, 60 / BASE.unload, BASE.c));
$('verify-run').addEventListener('click', async () => {
  if (busyJob) return;
  const p = { ...params, c: sim.openBerths };
  const a = erlang(p.lambda, 60 / p.unload, p.c);
  renderVerifyRows(a);
  if (!(a.rho < 1) || p.lambda === 0) {
    setBadge('verify-badge', '× No benchmark run', 'alert');
    setText('verify-status', 'Use a positive arrival rate, an open berth and ρ < 1 for a stationary run.');
    setText('little-check', 'Little’s Law check available after a stable benchmark run.');
    return;
  }
  // Workload scales with congestion but has an upper bound for interactive runs.
  const warm = clamp(Math.ceil(12 / (1 - a.rho)), 12, 360) * 60;
  const hours = clamp(Math.ceil(90 / (1 - a.rho)), 120, 1200);
  let fallback = false, last = 0;
  lockJobs(true);
  setBadge('verify-badge', '▶ Running', 'stable');
  try {
    const [rows] = await executeJob({ type: 'verify', params: p, warm, hours }, (_, rep) => {
      if (performance.now() - last < 100 && rep !== p.reps) return;
      last = performance.now();
      setText('verify-status', 'M/M/c · ' + rep + '/' + p.reps + ' replications' + (fallback ? ' · browser fallback' : ''));
    }, () => { fallback = true; });
    const s = aggregate(rows);
    renderVerifyRows(a, s);
    setText('verify-status', 'λ ' + fmt(p.lambda, 2) + '/h · µ ' + fmt(60 / p.unload, 2) +
      '/h/server · c ' + p.c + ' · ' + warm / 60 + ' h warm-up + ' + hours + ' h measured per run.');
    const little = s.rate.mean !== null && s.w.mean !== null ? s.rate.mean * s.w.mean / 60 : null;
    const delta = little === null ? null : Math.abs(s.l.mean - little);
    setText('little-check', 'Little’s Law · measured L = ' + fmt(s.l.mean, 4) + ' boats · observed λW = ' + fmt(little, 4) +
      ' boats · absolute gap ' + fmt(delta, 4) + '. Finite-window boundary effects can leave a gap.');
  } catch (error) {
    setBadge('verify-badge', '× Run stopped', 'alert');
    setText('verify-status', error.message);
  } finally { lockJobs(false); }
});

function symbolButton(symbol, text = symbol) {
  const button = element('button', text, 'symbol');
  button.type = 'button';
  button.title = SYMBOLS[symbol][0];
  button.setAttribute('aria-label', text + ': ' + SYMBOLS[symbol][0]);
  function highlight() {
    setText('symbol-definition', symbol + ' · ' + SYMBOLS[symbol][0]);
    const nodes = SYMBOLS[symbol][1].split(' ');
    for (const node of all('[data-flow]')) node.classList.toggle('active', node.dataset.flow.split(' ').some(key => nodes.includes(key)));
  }
  for (const action of ['mouseenter', 'focus', 'click']) button.addEventListener(action, highlight);
  return button;
}
const tableSymbols = ['λ', 'µ', 'c', 'ρ', 'Aᵢ', 'S', 'Wq', 'Lq', 'L', 'W', 'X', 'T', 'r'];
for (const symbol of tableSymbols) {
  const row = element('tr'), head = element('th');
  head.scope = 'row';
  head.append(symbolButton(symbol));
  row.append(head, element('td', SYMBOLS[symbol][0]));
  $('symbol-rows').append(row);
}
const FORMULAS = [
  ['Inter-arrival density', 'fA(a) = {λ} e^(−{λ}a), a ≥ 0 · {A} ~ Exp({λ})'],
  ['Unloading utilization', '{ρ} = {λ} / ({c}{µ})'],
  ['Stability condition', '{ρ} < 1'],
  ['Empty-system probability', '{P₀} = [Σₙ₌₀ᶜ⁻¹ ({λ}/{µ})ⁿ/n! + ({λ}/{µ})ᶜ / ({c}! · (1−{ρ}))]⁻¹'],
  ['Erlang-C wait probability', '{Pwait} = {P₀} · ({λ}/{µ})ᶜ / ({c}! · (1−{ρ}))'],
  ['Mean queue length', '{Lq} = {Pwait} · {ρ}/(1−{ρ})'],
  ['Mean queue wait', '{Wq} = {Lq}/{λ}'],
  ['Little’s Law', '{L} = {λ}{W}'],
  ['Arrival estimation', 'λ̂ = 1/Ā, Ā = (1/n) Σᵢ₌₁ⁿ {Aᵢ}'],
  ['Simulation estimators', '{Wq} = (1/n) Σᵢ Wq,ᵢ · {Lq} = (1/{T}) ∫₀ᵀ {Nq(t)} dt'],
  ['Throughput', '{X} = boats served / {T}'],
  ['Replication estimates', '{Ȳ} = (1/{r}) Σⱼ {Yⱼ} · SE({Ȳ}) = {s}/√{r} · {s}² = Σⱼ ({Yⱼ}−{Ȳ})²/({r}−1)'],
  ['Confidence interval', '{Ȳ} ± t₁₋α⁄₂,ᵣ₋₁ {s}/√{r}']
];
FORMULAS.forEach(([title, formula], i) => {
  const article = element('article', undefined, 'panel formula');
  article.append(element('h3', '(' + (i + 1) + ') ' + title));
  const math = element('p', undefined, 'math');
  for (const part of formula.split(/(\{[^}]+\})/)) {
    if (part.startsWith('{')) math.append(symbolButton(part.slice(1, -1)));
    else math.append(document.createTextNode(part));
  }
  article.append(math);
  $('formula-grid').append(article);
});

let gaugeTarget = BASE.lambda / (BASE.c * 60 / BASE.unload);
let gaugeShown = gaugeTarget;
function drawGauge() {
  const s = surface($('gauge'));
  if (!s) return;
  const { ctx, width: w, height: h } = s;
  const x = w / 2, y = h * .78, r = Math.min(w * .35, h * .62);
  const angle = value => Math.PI + Math.PI * value / 1.25;
  ctx.lineWidth = 11;
  for (const [from, to, color] of [[0, .8, theme.blue], [.8, 1, theme.rose], [1, 1.25, theme.red]]) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.arc(x, y, r, angle(from), angle(to));
    ctx.stroke();
  }
  ctx.lineWidth = 2;
  const t = angle(clamp(Number.isFinite(gaugeShown) ? gaugeShown : 1.25, 0, 1.25));
  path(ctx, theme.text, x, y, x + Math.cos(t) * (r - 10), y + Math.sin(t) * (r - 10));
  ctx.beginPath(); ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.fillStyle = theme.text; ctx.fill();
  label(ctx, 'ρ ' + (Number.isFinite(gaugeTarget) ? fmt(gaugeTarget, 3) : '∞'), x, y + 24, theme.text, 14, 'center');
  for (const v of [0, .8, 1, 1.25]) {
    const theta = angle(v);
    label(ctx, String(v), x + Math.cos(theta) * (r + 18), y + Math.sin(theta) * (r + 12) + 3, theme.sub, 9, 'center');
  }
  ctx.lineWidth = 1;
}
function drawCalculator(trustInputs = false) {
  const inputs = ['calc-lambda', 'calc-mu', 'calc-c'].map($);
  // Live-derived service rates may have more precision than the calculator's step buttons.
  if (!trustInputs && inputs.some(input => input.value === '' || input.validity.rangeUnderflow || input.validity.rangeOverflow || input.validity.badInput) ||
      inputs[2].value !== '' && !Number.isInteger(Number(inputs[2].value))) {
    setBadge('calc-status', 'Check the input ranges', 'alert');
    $('calc-results').replaceChildren();
    return;
  }
  const [lambda, mu, c] = inputs.map(input => Number(input.value));
  const a = erlang(lambda, mu, c);
  gaugeTarget = a.rho;
  if (motion.matches) gaugeShown = gaugeTarget;
  setBadge('calc-status', unloadingBenchmarkText(a.rho, c), a.rho >= 1 ? 'alert' : '');
  const dl = $('calc-results');
  dl.replaceChildren();
  addDL(dl, [['ρ · offered load', Number.isFinite(a.rho) ? fmt(a.rho, 3) : '∞'], ['P₀ · empty', fmt(a.p0, 4)],
    ['Pwait · arrival waits', fmt(a.pWait, 4)], ['Lq · boats in queue', fmt(a.lq, 3)], ['Wq · minutes waiting', fmt(a.wq, 3)],
    ['L · boats in unloading system', fmt(a.l, 3)], ['W · minutes in unloading system', fmt(a.w, 3)]]);
  drawGauge();
}
for (const id of ['calc-lambda', 'calc-mu', 'calc-c']) $(id).addEventListener('input', () => drawCalculator());

const references = [
  'FAO. “SOFIA 2026: Global fisheries and aquaculture production reaches new highs.” FAO Newsroom, 2026.',
  'Southeast Asian Fisheries Development Center. Fishery Statistical Bulletin of Southeast Asia 2023. 2025.',
  'Philippine Statistics Authority. Fisheries Situation Report, October to December 2024 and January to December 2024. 2025.',
  'Philippine Statistics Authority, Camarines Norte. Fisheries Production in Camarines Norte: Fourth Quarter of 2024. 2025.',
  'Philippine Statistics Authority. Results of the 2021 Listing of Marine Fish Landing Centers in the Philippines. 2022.',
  'FAO and WHO. Code of Practice for Fish and Fishery Products. 2020. doi:10.4060/cb0658en.',
  'Republic of the Philippines. Republic Act No. 8550: The Philippine Fisheries Code of 1998. 1998.',
  'M. Neagoe, H.-H. Hvolby, M. S. Taskhiri, and P. Turner. “Using discrete-event simulation to compare congestion management initiatives at a port terminal.” Simulation Modelling Practice and Theory, 112, 102362, 2021. doi:10.1016/j.simpat.2021.102362.',
  'V. J. B. A. Martinez et al. “Responsive mathematical modeling and discrete-event simulation for optimizing truck dispatch in bulk port unloading operations.” SN Computer Science, 7, 504, 2026. doi:10.1007/s42979-026-05047-9.',
  'G. C. Tadifa, R. J. S. Banicod, D. M. A. Ramos, and U. M. Montojo. “A study on postharvest losses in fisheries owing to changes in market supply and demand in the Philippines.” The Philippine Journal of Fisheries, 29(2), 97–114, 2022. doi:10.31398/tpjf/29.2.2020A0019.',
  'M. D. Bacuno, J. C. Aparilla, E. J. O. Alvarado, and K. G. Pandeagua. “Whispered bidding practice (bulungan) in the Mercedes Fish Port: Cultural communication and informal economy in Philippine fisheries.” Linker, 5(2), 15–31, 2025. doi:10.65141/tjeraff.v5i2.307.',
  'R. R. S. Rukmana, I. M. Apriliani, P. K. D. N. Y. Putra, and L. P. Dewanti. “Fishing vessel queuing patterns at Karangsong Fishing Port, Indramayu Regency.” Marine Fisheries, 15(1), 123–134, 2024. doi:10.29244/jmf.v15i1.52230.',
  'M. M. Jaya, L. T. Khikmawati, and I. P. Y. I. Putra. “Tata laksana pendaratan ikan dan antrian kapal di Pelabuhan Perikanan Pantai Mayangan.” Jurnal Teknologi Perikanan dan Kelautan, 13(1), 47–53, 2022. doi:10.24319/jtpk.13.47-53.',
  'F. Binti Mohamad, N. S. Binti Osman Mydin, and A. A. N. Aizat. “Reducing ship queuing time in port operation: A modelling and simulation approach.” International Journal of Engineering and Technology, 7(3.20), 114–118, 2018. doi:10.14419/ijet.v7i3.20.18992.',
  'R. Iannone, S. Miranda, L. Prisco, S. Riemma, and D. Sarno. “Proposal for a flexible discrete event simulation model for assessing the daily operation decisions in a Ro-Ro terminal.” Simulation Modelling Practice and Theory, 61, 28–46, 2016. doi:10.1016/j.simpat.2015.11.005.'
];
$('references').append(...references.map(text => element('li', text)));

const TOUR = [
  ['Start with the baseline', 'Choose Baseline and press Play. Boats wait at sea, unload at the pier, and send their catch to the market. Select a boat to see where it is.'],
  ['Run at your own pace', 'Pause at any time, use Next event to advance one action, or choose Finish day to see the end. Reset starts the same day over.'],
  ['Try a change', 'Choose an extra berth, faster unloading, or longer bidding. Open Simulation settings to change a number or keep boats at the berth until the catch is sold.'],
  ['Compare the outcomes', 'Use Run comparison to see average waits and sales across many simulated days. Open Study details to explore the checks and formulas.']
];
let tourIndex = 0;
function endTour() {
  $('tour').close();
}
function showTourStep() {
  const [title, text] = TOUR[tourIndex];
  setText('tour-progress', 'Step ' + (tourIndex + 1) + ' of ' + TOUR.length);
  setText('tour-title', title);
  setText('tour-text', text);
  setText('tour-next', tourIndex === TOUR.length - 1 ? 'Finish' : 'Next');
  $('tour-prev').disabled = tourIndex === 0;
}
function startTour() {
  tourIndex = 0;
  showTourStep();
  $('tour').showModal();
}
$('tour-start').addEventListener('click', startTour);
$('tour-skip').addEventListener('click', endTour);
$('tour-prev').addEventListener('click', () => { if (tourIndex > 0) { tourIndex--; showTourStep(); } });
$('tour-next').addEventListener('click', () => {
  if (tourIndex >= TOUR.length - 1) endTour();
  else { tourIndex++; showTourStep(); }
});

// Open collapsed study sections when a shared URL points inside them.
function revealLinkedSection() {
  const target = $(location.hash.slice(1));
  if (!target) return;
  let details = target.closest('details');
  if (!details) return;
  while (details) {
    details.open = true;
    details = details.parentElement.closest('details');
  }
  target.scrollIntoView({ block: 'start' });
}
window.addEventListener('hashchange', revealLinkedSection);
revealLinkedSection();

const scrollObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (entry.isIntersecting) {
      entry.target.classList.add('reveal');
      if (entry.target.id === 'study-stats' && !motion.matches) {
        const start = performance.now();
        const animate = now => {
          const t = clamp((now - start) / 630, 0, 1);
          for (const node of all('[data-count]', entry.target)) {
            node.textContent = fmt(Number(node.dataset.count) * t, Number(node.dataset.decimals)) + (node.dataset.suffix ?? '');
          }
          if (t < 1) requestAnimationFrame(animate);
        };
        requestAnimationFrame(animate);
      }
      scrollObserver.unobserve(entry.target);
    }
  }
}, { threshold: .12 });
for (const target of all('.section-title, #study-stats')) scrollObserver.observe(target);
const navLinks = all('nav a');
const navObserver = new IntersectionObserver(entries => {
  for (const entry of entries) if (entry.isIntersecting) {
    for (const link of navLinks) {
      if (link.hash === '#' + entry.target.id) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }
}, { rootMargin: '-85px 0px -55% 0px' });
for (const link of navLinks) navObserver.observe(document.querySelector(link.hash));
document.addEventListener('click', event => {
  const button = event.target.closest('button, .button');
  if (!button || motion.matches || !event.detail || !button.clientWidth) return;
  const rect = button.getBoundingClientRect();
  const ripple = element('i', undefined, 'ripple');
  ripple.style.left = event.clientX - rect.left - 7 + 'px';
  ripple.style.top = event.clientY - rect.top - 7 + 'px';
  ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
  button.append(ripple);
});

let lastHUD = 0, lastDrawing = 0;
function animationFrame(now) {
  if (advancePlayback(now)) updateHUD(true);
  if (now - lastDrawing > (motion.matches ? 95 : 15)) {
    lastDrawing = now;
    drawHero(now);
    const primary = $('port').getBoundingClientRect();
    if (primary.bottom >= 0 && primary.top < innerHeight) drawPort($('port'), sim, 0);
    if (comparison) {
      const secondary = $('port-b').getBoundingClientRect();
      if (secondary.bottom >= 0 && secondary.top < innerHeight) drawPort($('port-b'), comparison, 1);
    }
    const target = Number.isFinite(gaugeTarget) ? gaugeTarget : 1.25;
    if (Math.abs((gaugeShown || 0) - target) > .001) {
      gaugeShown = motion.matches ? target : (Number.isFinite(gaugeShown) ? gaugeShown : 1.25) * .78 + target * .22;
      drawGauge();
    }
  }
  if (playing && now - lastHUD > 125) { updateHUD(); lastHUD = now; }
  requestAnimationFrame(animationFrame);
}
refreshTheme = () => {
  readColors();
  drawHero(performance.now());
  redrawHarborMaps();
  drawMapLegend();
  drawLive();
  drawBatch();
  drawGauge();
};
const chartObserver = new ResizeObserver(() => { drawLive(); drawBatch(); drawGauge(); });
for (const node of [...all('canvas.chart'), $('gauge')]) chartObserver.observe(node);
const mapObserver = new IntersectionObserver(entries => {
  const now = performance.now();
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    if (entry.target === $('hero-chart')) drawHero(now);
    else if (entry.target === $('port')) drawPort(entry.target, sim, 0);
    else if (comparison) drawPort(entry.target, comparison, 1);
  }
});
for (const node of [$('hero-chart'), $('port'), $('port-b')]) mapObserver.observe(node);

updateParams();
updateHUD(true);
drawMapLegend();
requestAnimationFrame(animationFrame);
}
}
