/**
 * Pooled transport: one socket per relay per page.
 *
 * Every test in the first two blocks fails with pooling off
 * (`NOSTR_CORE_POOL_OFF=1 vitest run src/pool.test.ts`): each one asserts
 * something only a shared socket does, such as one connection for many calls,
 * a subscription cap, or a back-off that stops re-dialling a relay that
 * refused. The redial block's first test fails with the redial off
 * (`NOSTR_CORE_REDIAL_OFF=1`).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { schnorr } from "@noble/curves/secp256k1.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  closeRelayPool,
  configureRelayPool,
  createRelayPool,
  getEventHash,
  publishEvent,
  queryEvents,
  relayPoolEnabled,
  subscribe,
  type NostrEvent,
  type QueryResult,
  type SubscriptionState,
} from "./index";

const SK = new Uint8Array(32).fill(7);

function signed(content: string): NostrEvent {
  const base = {
    kind: 30078,
    created_at: 1735689600,
    content,
    tags: [["d", `oc-test:${content}`]],
    pubkey: bytesToHex(schnorr.getPublicKey(SK)),
  };
  const id = getEventHash(base);
  return { ...base, id, sig: bytesToHex(schnorr.sign(id, SK)) };
}

const EV = signed("one");
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// ── A fake relay per URL: counts connections and subscriptions ────────────

interface Relay {
  events: NostrEvent[];
  refuse: boolean;
  /** Refuse this many handshakes first, then accept. */
  refuseFirst: number;
  /** Refuse these handshakes by number, the first dial being 1. */
  refuseAt: number[];
  /** Refuse this long after the dial instead of at once. */
  refuseAfterMs: number;
  hold: boolean; // keep subscriptions open until release()
  okReversed: boolean;
  connections: number;
  reqs: string[];
  closes: string[];
  open: Set<string>;
  maxOpen: number;
  sockets: FakeSocket[];
}

const relays = new Map<string, Relay>();

function relay(url: string, cfg: Partial<Relay> = {}): Relay {
  const r: Relay = {
    events: [EV],
    refuse: false,
    refuseFirst: 0,
    refuseAt: [],
    refuseAfterMs: 0,
    hold: false,
    okReversed: false,
    connections: 0,
    reqs: [],
    closes: [],
    open: new Set(),
    maxOpen: 0,
    sockets: [],
    ...cfg,
  };
  relays.set(url, r);
  return r;
}

class FakeSocket {
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;
  private pendingOk: string[] = [];
  private readonly r: Relay;

  constructor(readonly url: string) {
    this.r = relays.get(url)!;
    const n = ++this.r.connections;
    this.r.sockets.push(this);
    const refused = this.r.refuse || n <= this.r.refuseFirst || this.r.refuseAt.includes(n);
    const settle = () => {
      if (refused) {
        // A 503 or 429 at the handshake: error, then close, never open.
        this.onerror?.({});
        this.onclose?.();
      } else {
        this.onopen?.();
      }
    };
    if (refused && this.r.refuseAfterMs > 0) setTimeout(settle, this.r.refuseAfterMs);
    else queueMicrotask(settle);
  }

  /** A frame from the relay, as it would arrive on this socket. */
  emit(frame: unknown[]) {
    if (!this.closed) this.onmessage?.({ data: JSON.stringify(frame) });
  }

  answer(subId: string) {
    for (const ev of this.r.events) this.emit(["EVENT", subId, ev]);
    this.emit(["EOSE", subId]);
  }

  send(raw: string) {
    const frame = JSON.parse(raw) as unknown[];
    if (frame[0] === "REQ") {
      const subId = frame[1] as string;
      this.r.reqs.push(subId);
      this.r.open.add(subId);
      this.r.maxOpen = Math.max(this.r.maxOpen, this.r.open.size);
      if (!this.r.hold) queueMicrotask(() => this.answer(subId));
    } else if (frame[0] === "CLOSE") {
      this.r.closes.push(frame[1] as string);
      this.r.open.delete(frame[1] as string);
    } else if (frame[0] === "EVENT") {
      const id = (frame[1] as NostrEvent).id;
      this.pendingOk.push(id);
      // Answer once every publish in this turn has arrived, in reverse order
      // when asked, so a match by event id is what decides each result.
      queueMicrotask(() =>
        queueMicrotask(() => {
          const ids = this.r.okReversed ? [...this.pendingOk].reverse() : this.pendingOk;
          this.pendingOk = [];
          for (const i of ids) this.emit(["OK", i, true, `stored ${i.slice(0, 8)}`]);
        }),
      );
    }
  }

  close() {
    this.closed = true;
  }

  /** The relay drops the connection. */
  drop() {
    this.closed = true;
    this.onclose?.();
  }
}

function release(url: string) {
  const r = relays.get(url)!;
  for (const s of r.sockets) for (const sub of [...r.open]) s.answer(sub);
}

const ENABLED = process.env.NOSTR_CORE_POOL_OFF !== "1";

beforeEach(() => {
  relays.clear();
  vi.stubGlobal("WebSocket", FakeSocket);
  configureRelayPool({
    enabled: ENABLED,
    maxSubscriptions: 10,
    // Off for the blocks that test the back-off itself; the redial block turns it on.
    redialMs: 0,
    backoffMs: 10_000,
    idleMs: 30_000,
  });
});

afterEach(() => {
  // Real timers first, so a throw in closeRelayPool() can't leave fake ones on.
  vi.useRealTimers();
  closeRelayPool();
  vi.unstubAllGlobals();
});

describe("pooled relay sockets", () => {
  it("concurrent queries to one relay share one socket", async () => {
    const r = relay("wss://r");
    const results = await Promise.all(
      Array.from({ length: 5 }, () => queryEvents({ kinds: [30078] }, ["wss://r"], 1000)),
    );
    expect(r.connections).toBe(1);
    expect(r.reqs).toHaveLength(5);
    for (const res of results) {
      expect(res.events.map((e) => e.id)).toEqual([EV.id]);
      expect(res.relayStatus[0]!.eose).toBe(true);
    }
  });

  it("closes each subscription at EOSE and keeps the socket for the next call", async () => {
    const r = relay("wss://r");
    const a = await queryEvents({ kinds: [30078] }, ["wss://r"], 1000);
    const b = await queryEvents({ kinds: [30078] }, ["wss://r"], 1000);
    expect(r.connections).toBe(1);
    expect(r.closes).toEqual(r.reqs);
    expect(r.open.size).toBe(0);
    expect(a.events).toHaveLength(1);
    expect(b.events).toHaveLength(1);
  });

  it("holds at most maxSubscriptions open at once and queues the rest", async () => {
    const r = relay("wss://r", { hold: true });
    const all = Promise.all(
      Array.from({ length: 15 }, () => queryEvents({ kinds: [30078] }, ["wss://r"], 2000)),
    );
    await tick(20);
    expect(r.open.size).toBe(10);
    expect(r.reqs).toHaveLength(10);
    release("wss://r"); // the first ten finish; the queued five go out
    await tick(20);
    expect(r.reqs).toHaveLength(15);
    release("wss://r");
    const results = await all;
    expect(results.every((res) => res.relayStatus[0]!.eose)).toBe(true);
    expect(r.maxOpen).toBe(10);
    expect(r.connections).toBe(1);
  });

  it("counts time waiting in the queue against the call's deadline", async () => {
    const r = relay("wss://r", { hold: true });
    const ten = Promise.all(
      Array.from({ length: 10 }, () => queryEvents({ kinds: [30078] }, ["wss://r"], 2000)),
    );
    const start = Date.now();
    const queued = await queryEvents({ kinds: [30078] }, ["wss://r"], 100);
    // It timed out at its own deadline while waiting for a slot, and sent nothing.
    expect(Date.now() - start).toBeLessThan(300);
    expect(queued.relayStatus[0]).toMatchObject({ ok: false, eose: false, reason: "timeout" });
    expect(r.reqs).toHaveLength(10);
    release("wss://r");
    await ten;
  });

  it("a refused handshake settles every waiting call and backs the relay off", async () => {
    const r = relay("wss://busy", { refuse: true });
    configureRelayPool({ backoffMs: 50 });
    const first = await Promise.all(
      Array.from({ length: 3 }, () => queryEvents({ kinds: [30078] }, ["wss://busy"], 1000)),
    );
    expect(first.map((res) => res.relayStatus[0]!.reason)).toEqual([
      "ws_error",
      "ws_error",
      "ws_error",
    ]);
    expect(r.connections).toBe(1);

    // Inside the back-off the relay is skipped, visibly, without dialling.
    const skipped = await queryEvents({ kinds: [30078] }, ["wss://busy"], 1000);
    expect(skipped.relayStatus[0]).toMatchObject({ ok: false, eose: false, reason: "relay_unavailable" });
    const pub = await publishEvent(EV, ["wss://busy"], 1000);
    expect(pub[0]).toMatchObject({ ok: false, reason: "relay_unavailable", attempts: 1 });
    expect(r.connections).toBe(1);

    // After it, the relay is dialled again.
    await tick(60);
    r.refuse = false;
    const again = await queryEvents({ kinds: [30078] }, ["wss://busy"], 1000);
    expect(again.relayStatus[0]!.eose).toBe(true);
    expect(r.connections).toBe(2);
  });

  it("publishes share the socket and match each OK by event id", async () => {
    const r = relay("wss://r", { okReversed: true });
    const evs = [signed("a"), signed("b"), signed("c")];
    const results = await Promise.all(evs.map((e) => publishEvent(e, ["wss://r"], 1000)));
    expect(r.connections).toBe(1);
    results.forEach((res, i) => {
      expect(res[0]).toMatchObject({ ok: true, attempts: 1, reason: `stored ${evs[i]!.id.slice(0, 8)}` });
    });
  });

  it("gives a call with an AUTH signer its own socket", async () => {
    const r = relay("wss://r");
    const signer = () => signed("auth");
    await queryEvents({ kinds: [30078] }, ["wss://r"], 1000);
    await queryEvents({ kinds: [30078] }, ["wss://r"], 1000, signer);
    await queryEvents({ kinds: [30078] }, ["wss://r"], 1000);
    // The pooled socket served the first and third; the signed call had its own.
    expect(r.connections).toBe(2);
  });

  it("settles calls on a dropped socket and redials for the next one", async () => {
    const r = relay("wss://r", { hold: true });
    const pending = Promise.all([
      queryEvents({ kinds: [30078] }, ["wss://r"], 2000),
      queryEvents({ kinds: [30078] }, ["wss://r"], 2000),
    ]);
    await tick(10);
    expect(r.connections).toBe(1);
    r.sockets[0]!.drop();
    const dropped = await pending;
    expect(dropped.map((res) => res.relayStatus[0]!.reason)).toEqual(["closed_early", "closed_early"]);
    r.hold = false;
    const next = await queryEvents({ kinds: [30078] }, ["wss://r"], 1000);
    expect(next.relayStatus[0]!.eose).toBe(true);
    expect(r.connections).toBe(2);
  });

  it("keeps an idle socket open for idleMs, then closes it", async () => {
    const r = relay("wss://r");
    configureRelayPool({ idleMs: 40 });
    await queryEvents({ kinds: [30078] }, ["wss://r"], 1000);
    expect(r.sockets[0]!.closed).toBe(false);
    await tick(70);
    expect(r.sockets[0]!.closed).toBe(true);
    await queryEvents({ kinds: [30078] }, ["wss://r"], 1000);
    expect(r.connections).toBe(2);
  });
});

describe("pooled subscribe()", () => {
  it("rides the same socket as the page's queries", async () => {
    const r = relay("wss://r");
    const got: string[] = [];
    const sub = subscribe({ kinds: [30078] }, { relays: ["wss://r"], onEvent: (e) => got.push(e.id) });
    await queryEvents({ kinds: [30078] }, ["wss://r"], 1000);
    await tick(10);
    expect(r.connections).toBe(1);
    expect(got).toEqual([EV.id]);
    expect(sub.getHealth()).toEqual({ connected: 1, total: 1 });
    sub.stop();
  });

  it("re-sends its REQ on the new socket after a drop", async () => {
    const r = relay("wss://r", { hold: true });
    const states: SubscriptionState[] = [];
    const sub = subscribe(
      { kinds: [30078] },
      { relays: ["wss://r"], onEvent: () => {}, onStatus: (s) => states.push(s.state), initialBackoffMs: 5 },
    );
    const pending = queryEvents({ kinds: [30078] }, ["wss://r"], 2000);
    await tick(10);
    expect(r.connections).toBe(1); // the subscription and the query share it
    r.hold = false;
    r.sockets[0]!.drop();
    await pending;
    await tick(40);
    expect(r.connections).toBe(2);
    expect(r.reqs.length).toBeGreaterThanOrEqual(3); // sub, query, sub again
    expect(states).toEqual(expect.arrayContaining(["open", "closed"]));
    expect(states.filter((s) => s === "open")).toHaveLength(2);
    sub.stop();
  });

  it("holds a subscription slot until stop(), which sends CLOSE and frees it", async () => {
    const r = relay("wss://r", { hold: true });
    configureRelayPool({ maxSubscriptions: 1 });
    const sub = subscribe({ kinds: [30078] }, { relays: ["wss://r"], onEvent: () => {} });
    await tick(10);
    r.hold = false;
    const queued = queryEvents({ kinds: [30078] }, ["wss://r"], 2000);
    await tick(20);
    expect(r.reqs).toHaveLength(1); // the query waits for the slot
    const subReq = r.reqs[0]!;
    sub.stop();
    const res = await queued;
    expect(r.closes).toContain(subReq);
    expect(res.relayStatus[0]!.eose).toBe(true);
  });

  it("reports a backing-off relay as unavailable without dialling it", async () => {
    const r = relay("wss://busy", { refuse: true });
    const states: SubscriptionState[] = [];
    const sub = subscribe(
      { kinds: [30078] },
      { relays: ["wss://busy"], onEvent: () => {}, onStatus: (s) => states.push(s.state), initialBackoffMs: 5, maxBackoffMs: 5 },
    );
    await tick(60);
    sub.stop();
    expect(states[0]).toBe("error");
    expect(states).toContain("unavailable");
    expect(r.connections).toBe(1);
  });
});

describe("one bounded redial after a refused handshake", () => {
  const REDIAL = process.env.NOSTR_CORE_REDIAL_OFF === "1" ? 0 : 50;

  it("dials once more and answers when the deadline has room", async () => {
    // A relay that refuses one handshake (damus's occasional 503), then accepts.
    const r = relay("wss://r", { refuseFirst: 1 });
    configureRelayPool({ redialMs: REDIAL });
    const res = await queryEvents({ kinds: [30078] }, ["wss://r"], 1000);
    expect(res.relayStatus[0]!.eose).toBe(true);
    expect(res.events.map((e) => e.id)).toEqual([EV.id]);
    expect(r.connections).toBe(2);
  });

  it("dials again redialMs after the refusal, not sooner", async () => {
    // Fake timers: the redial is a timer of redialMs, and the fake socket refuses on a real microtask.
    vi.useFakeTimers();
    const r = relay("wss://r", { refuseFirst: 1 });
    configureRelayPool({ redialMs: 50 });
    let res: QueryResult | undefined;
    void queryEvents({ kinds: [30078] }, ["wss://r"], 1000).then((x) => (res = x));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.connections).toBe(1);
    await vi.advanceTimersByTimeAsync(49);
    expect(r.connections).toBe(1);
    expect(res).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(r.connections).toBe(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(res!.relayStatus[0]!.eose).toBe(true);
    expect(res!.events.map((e) => e.id)).toEqual([EV.id]);
  });

  it("never redials when the earliest waiting call would expire first", async () => {
    // Fake timers, not a wall-clock bound of 40 ms, which a loaded runner can
    // pass. The fake socket refuses on a microtask, which stays real.
    vi.useFakeTimers();
    const r = relay("wss://r", { refuseFirst: 1 });
    configureRelayPool({ redialMs: 50 });
    let results: QueryResult[] | undefined;
    void Promise.all([
      queryEvents({ kinds: [30078] }, ["wss://r"], 40), // shorter than the redial
      queryEvents({ kinds: [30078] }, ["wss://r"], 1000),
    ]).then((rs) => (results = rs));
    // Both settle on the refusal itself, before any timer could fire.
    await vi.advanceTimersByTimeAsync(0);
    expect(results).toBeDefined();
    const [short, long] = results!;
    expect(r.connections).toBe(1);
    expect(short!.relayStatus[0]!.reason).toBe("ws_error");
    expect(long!.relayStatus[0]!.reason).toBe("ws_error");
    // And the relay is backing off, not redialled later.
    await vi.advanceTimersByTimeAsync(80);
    expect(r.connections).toBe(1);
  });

  it("gives a later refusal its own redial once a socket has opened", async () => {
    // Dial 1 is refused and dial 2 opens. The socket then sits idle past idleMs
    // by the clock (a process frozen between calls), so the next query dials
    // again on the same pool entry: dial 3 is refused, and dial 4 opens.
    const r = relay("wss://r", { refuseAt: [1, 3] });
    configureRelayPool({ redialMs: REDIAL });
    const first = await queryEvents({ kinds: [30078] }, ["wss://r"], 1000);
    expect(first.relayStatus[0]!.eose).toBe(true);
    expect(r.connections).toBe(2);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 30_001);
    const second = await queryEvents({ kinds: [30078] }, ["wss://r"], 1000);
    expect(second.relayStatus[0]!.eose).toBe(true);
    expect(second.events.map((e) => e.id)).toEqual([EV.id]);
    expect(r.connections).toBe(4);
  });

  it("redials a late refusal while the deadline still leaves more than redialMs", async () => {
    // The case below from the other side: 60 ms left at the refusal is room for a 50 ms redial.
    vi.useFakeTimers();
    const late = relay("wss://late", { refuseFirst: 1, refuseAfterMs: 940 });
    relay("wss://ok");
    configureRelayPool({ redialMs: 50 });
    let res: QueryResult | undefined;
    void queryEvents({ kinds: [30078] }, ["wss://late", "wss://ok"], 1000).then((x) => (res = x));
    await vi.advanceTimersByTimeAsync(940);
    expect(late.connections).toBe(1);
    expect(res).toBeUndefined();
    await vi.advanceTimersByTimeAsync(50);
    expect(late.connections).toBe(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(res!.relayStatus.find((s) => s.relay === "wss://late")!.eose).toBe(true);
    expect(res!.events.map((e) => e.id)).toEqual([EV.id]);
  });

  it("never redials a late refusal when the deadline leaves less than redialMs", async () => {
    vi.useFakeTimers();
    const late = relay("wss://late", { refuseFirst: 1, refuseAfterMs: 960 });
    relay("wss://ok");
    configureRelayPool({ redialMs: 50 });
    let res: QueryResult | undefined;
    void queryEvents({ kinds: [30078] }, ["wss://late", "wss://ok"], 1000).then((x) => (res = x));
    // 40 ms are left at the refusal, less than the redial: the query ends there.
    await vi.advanceTimersByTimeAsync(960);
    expect(res).toBeDefined();
    const by = (url: string) => res!.relayStatus.find((s) => s.relay === url)!;
    expect(by("wss://late").reason).toBe("ws_error");
    expect(by("wss://ok").eose).toBe(true);
    expect(late.connections).toBe(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(late.connections).toBe(1);
  });

  it("redials at most once, then backs off", async () => {
    const r = relay("wss://r", { refuse: true });
    configureRelayPool({ redialMs: 20 });
    const res = await queryEvents({ kinds: [30078] }, ["wss://r"], 1000);
    expect(res.relayStatus[0]!.reason).toBe("ws_error");
    expect(r.connections).toBe(2);
    const skipped = await queryEvents({ kinds: [30078] }, ["wss://r"], 1000);
    expect(skipped.relayStatus[0]!.reason).toBe("relay_unavailable");
    expect(r.connections).toBe(2);
  });
});

describe("a pool of the caller's own", () => {
  const Q = { kinds: [30078] };

  it("shares one socket per relay among its queries while the page's pool is off", async () => {
    configureRelayPool({ enabled: false });
    const own = createRelayPool();
    try {
      const r = relay("wss://r");
      const both = await Promise.all([own.query(Q, ["wss://r"], 1000), own.query(Q, ["wss://r"], 1000)]);
      expect(both.every((res) => res.relayStatus[0]!.eose)).toBe(true);
      expect(r.connections).toBe(1);
      expect(r.reqs).toHaveLength(2);
      // The page's own calls, pooling off, still dial for themselves.
      await queryEvents(Q, ["wss://r"], 1000);
      expect(r.connections).toBe(2);
    } finally {
      own.close();
    }
  });

  it("keeps the socket for the next query, and dials afresh once it sat idle past idleMs by the clock", async () => {
    const own = createRelayPool({ idleMs: 1000 });
    try {
      const r = relay("wss://r");
      await own.query(Q, ["wss://r"], 1000);
      await own.query(Q, ["wss://r"], 1000);
      expect(r.connections).toBe(1);
      // A frozen process: the clock moves past idleMs and the idle timer has not fired.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.now() + 1500);
      const after = await own.query(Q, ["wss://r"], 1000);
      expect(after.relayStatus[0]!.eose).toBe(true);
      expect(r.connections).toBe(2);
      expect(r.sockets[0]!.closed).toBe(true);
    } finally {
      vi.useRealTimers();
      own.close();
    }
  });

  it("keeps the socket for a query that joins while another is on it, however long ago the socket last sat idle", async () => {
    const own = createRelayPool({ idleMs: 1000 });
    try {
      const r = relay("wss://r");
      await own.query(Q, ["wss://r"], 1000);
      r.hold = true;
      const first = own.query(Q, ["wss://r"], 1500);
      await tick(10);
      // The socket sat idle before the first query joined; the second joins past idleMs while the first is still on it.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.now() + 1500);
      const second = own.query(Q, ["wss://r"], 1500);
      await tick(10);
      release("wss://r");
      const [a, b] = await Promise.all([first, second]);
      expect(r.connections).toBe(1);
      expect(a.relayStatus[0]!.eose).toBe(true);
      expect(b.relayStatus[0]!.eose).toBe(true);
    } finally {
      vi.useRealTimers();
      own.close();
    }
  });

  it("starts no idle clock when a query leaves while another is still on the socket", async () => {
    const own = createRelayPool({ idleMs: 1000 });
    try {
      const r = relay("wss://r");
      await own.query(Q, ["wss://r"], 1000);
      r.hold = true;
      const short = own.query(Q, ["wss://r"], 1500);
      const long = own.query(Q, ["wss://r"], 1500);
      await tick(10);
      // The short one is answered and leaves; the long one stays, past idleMs by the clock.
      r.sockets[0]!.answer(r.reqs[1]!);
      expect((await short).relayStatus[0]!.eose).toBe(true);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.now() + 1500);
      const third = own.query(Q, ["wss://r"], 1500);
      await tick(10);
      release("wss://r");
      const [b, c] = await Promise.all([long, third]);
      expect(r.connections).toBe(1);
      expect(b.relayStatus[0]!.eose).toBe(true);
      expect(c.relayStatus[0]!.eose).toBe(true);
    } finally {
      vi.useRealTimers();
      own.close();
    }
  });

  it("with overflow direct, a query that finds every slot taken gets a socket of its own at once", async () => {
    const direct = createRelayPool({ maxSubscriptions: 2, overflow: "direct" });
    const queued = createRelayPool({ maxSubscriptions: 2 });
    try {
      const r = relay("wss://r", { hold: true });
      const three = Promise.all([0, 1, 2].map(() => direct.query(Q, ["wss://r"], 2000)));
      await tick(10);
      expect(r.connections).toBe(2);
      expect(r.reqs).toHaveLength(3);
      release("wss://r");
      expect((await three).every((res) => res.relayStatus[0]!.eose)).toBe(true);

      const s = relay("wss://s", { hold: true });
      const waiting = Promise.all([0, 1, 2].map(() => queued.query(Q, ["wss://s"], 2000)));
      await tick(10);
      expect(s.connections).toBe(1);
      expect(s.reqs).toHaveLength(2);
      release("wss://s");
      await tick(10);
      release("wss://s");
      expect((await waiting).every((res) => res.relayStatus[0]!.eose)).toBe(true);
    } finally {
      direct.close();
      queued.close();
    }
  });

  it("keeps its own back-off: with backoffMs 0 a refused relay is dialled again by the next query, and the page's pool is untouched", async () => {
    const own = createRelayPool({ backoffMs: 0, redialMs: 0 });
    const other = createRelayPool({ redialMs: 0 });
    try {
      const r = relay("wss://r", { refuseFirst: 1 });
      expect((await own.query(Q, ["wss://r"], 1000)).relayStatus[0]!.reason).toBe("ws_error");
      expect((await own.query(Q, ["wss://r"], 1000)).relayStatus[0]!.eose).toBe(true);
      expect(r.connections).toBe(2);

      const s = relay("wss://s", { refuseFirst: 1 });
      expect((await other.query(Q, ["wss://s"], 1000)).relayStatus[0]!.reason).toBe("ws_error");
      // The default back-off skips the relay without dialling ...
      expect((await other.query(Q, ["wss://s"], 1000)).relayStatus[0]!.reason).toBe("relay_unavailable");
      expect(s.connections).toBe(1);
      // ... in that pool only.
      expect((await queryEvents(Q, ["wss://s"], 1000)).relayStatus[0]!.eose).toBe(true);
      expect(s.connections).toBe(2);
    } finally {
      own.close();
      other.close();
    }
  });

  it("gives a later refusal its own redial once a socket has opened, with backoff off and overflow direct, as keys passes", async () => {
    // The redial block's twin, through a pool of the caller's own. The page's pool has the redial off here.
    const own = createRelayPool({ idleMs: 30_000, redialMs: 50, backoffMs: 0, overflow: "direct" });
    try {
      const r = relay("wss://r", { refuseAt: [1, 3] });
      const first = await own.query(Q, ["wss://r"], 1000);
      expect(first.relayStatus[0]!.eose).toBe(true);
      expect(r.connections).toBe(2);
      // The socket sits idle past idleMs by the clock, so the next query dials again on the same entry.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.now() + 30_001);
      const second = await own.query(Q, ["wss://r"], 1000);
      expect(second.relayStatus[0]!.eose).toBe(true);
      expect(second.events.map((e) => e.id)).toEqual([EV.id]);
      expect(r.connections).toBe(4);
    } finally {
      vi.useRealTimers();
      own.close();
    }
  });

  it("close() closes its sockets, and the next query dials afresh", async () => {
    const own = createRelayPool();
    const r = relay("wss://r");
    await own.query(Q, ["wss://r"], 1000);
    own.close();
    expect(r.sockets[0]!.closed).toBe(true);
    await own.query(Q, ["wss://r"], 1000);
    expect(r.connections).toBe(2);
    own.close();
  });

  it("relayPoolEnabled reads the page's setting", () => {
    configureRelayPool({ enabled: false });
    expect(relayPoolEnabled()).toBe(false);
    configureRelayPool({ enabled: true });
    expect(relayPoolEnabled()).toBe(true);
  });
});

describe("a socket that answers nothing until a query times out", () => {
  const Q = { kinds: [30078] };

  it("leaves the page's pool, so the next query dials afresh", async () => {
    const r = relay("wss://r");
    await queryEvents(Q, ["wss://r"], 1000);
    // The socket stays open and the relay goes quiet, as on a half-open connection.
    r.hold = true;
    const quiet = await queryEvents(Q, ["wss://r"], 50);
    expect(quiet.relayStatus[0]).toMatchObject({ eose: false, reason: "timeout" });
    expect(r.sockets[0]!.closed).toBe(true);
    r.hold = false;
    const next = await queryEvents(Q, ["wss://r"], 1000);
    expect(next.relayStatus[0]!.eose).toBe(true);
    expect(r.connections).toBe(2);
  });

  it("stays in the pool when the relay answered another query while this one waited", async () => {
    const r = relay("wss://r", { hold: true });
    const slow = queryEvents(Q, ["wss://r"], 80);
    const other = queryEvents(Q, ["wss://r"], 1000);
    await tick(10);
    r.sockets[0]!.answer(r.reqs[1]!);
    expect((await other).relayStatus[0]!.eose).toBe(true);
    expect((await slow).relayStatus[0]!.reason).toBe("timeout");
    r.hold = false;
    expect((await queryEvents(Q, ["wss://r"], 1000)).relayStatus[0]!.eose).toBe(true);
    expect(r.connections).toBe(1);
  });

  it("lets a query still on it finish there, and closes once that query leaves", async () => {
    const r = relay("wss://r");
    await queryEvents(Q, ["wss://r"], 1000);
    r.hold = true;
    const long = queryEvents(Q, ["wss://r"], 1000);
    expect((await queryEvents(Q, ["wss://r"], 50)).relayStatus[0]!.reason).toBe("timeout");
    r.hold = false;
    expect((await queryEvents(Q, ["wss://r"], 1000)).relayStatus[0]!.eose).toBe(true);
    expect(r.connections).toBe(2);
    expect(r.sockets[0]!.closed).toBe(false);
    r.sockets[0]!.answer(r.reqs[1]!);
    expect((await long).relayStatus[0]!.eose).toBe(true);
    expect(r.sockets[0]!.closed).toBe(true);
  });

  it("stays in the pool when the call that timed out was waiting for a slot and sent nothing", async () => {
    configureRelayPool({ maxSubscriptions: 1 });
    const r = relay("wss://r", { hold: true });
    const first = queryEvents(Q, ["wss://r"], 1000);
    expect((await queryEvents(Q, ["wss://r"], 50)).relayStatus[0]!.reason).toBe("timeout");
    expect(r.reqs).toHaveLength(1);
    r.sockets[0]!.answer(r.reqs[0]!);
    expect((await first).relayStatus[0]!.eose).toBe(true);
    r.hold = false;
    expect((await queryEvents(Q, ["wss://r"], 1000)).relayStatus[0]!.eose).toBe(true);
    expect(r.connections).toBe(1);
  });

  it("stays in the pool after a publish, which ends its call without a timeout", async () => {
    const r = relay("wss://r");
    expect((await publishEvent(EV, ["wss://r"], 1000))[0]!.ok).toBe(true);
    expect((await queryEvents(Q, ["wss://r"], 1000)).relayStatus[0]!.eose).toBe(true);
    expect(r.connections).toBe(1);
  });

  it("stays in the pool when the query heard an EVENT but no EOSE before its timeout", async () => {
    const r = relay("wss://r", { hold: true });
    const partial = queryEvents(Q, ["wss://r"], 80);
    await tick(10);
    r.sockets[0]!.emit(["EVENT", r.reqs[0], EV]);
    expect((await partial).relayStatus[0]).toMatchObject({ ok: true, eose: false, reason: "timeout", events: 1 });
    r.hold = false;
    expect((await queryEvents(Q, ["wss://r"], 1000)).relayStatus[0]!.eose).toBe(true);
    expect(r.connections).toBe(1);
  });

  it("stays in the pool when the relay ended another query with CLOSED while this one waited", async () => {
    const r = relay("wss://r", { hold: true });
    const quiet = queryEvents(Q, ["wss://r"], 80);
    const other = queryEvents(Q, ["wss://r"], 1000);
    await tick(10);
    r.sockets[0]!.emit(["CLOSED", r.reqs[1], "error: too many subscriptions"]);
    expect((await other).relayStatus[0]).toMatchObject({ eose: false, reason: "error: too many subscriptions" });
    expect((await quiet).relayStatus[0]!.reason).toBe("timeout");
    r.hold = false;
    expect((await queryEvents(Q, ["wss://r"], 1000)).relayStatus[0]!.eose).toBe(true);
    expect(r.connections).toBe(1);
  });

  it("leaves the pool when all the relay sent was a NOTICE", async () => {
    const r = relay("wss://r");
    await queryEvents(Q, ["wss://r"], 1000);
    r.hold = true;
    const noticed = queryEvents(Q, ["wss://r"], 80);
    await tick(10);
    r.sockets[0]!.emit(["NOTICE", "rate-limited"]);
    expect((await noticed).relayStatus[0]).toMatchObject({ eose: false, reason: "rate-limited" });
    r.hold = false;
    expect((await queryEvents(Q, ["wss://r"], 1000)).relayStatus[0]!.eose).toBe(true);
    expect(r.connections).toBe(2);
  });

  it("keeps the socket that replaced it in the pool when a later query times out on the old one", async () => {
    const r = relay("wss://r", { hold: true });
    const later = queryEvents(Q, ["wss://r"], 150);
    expect((await queryEvents(Q, ["wss://r"], 50)).relayStatus[0]!.reason).toBe("timeout");
    r.hold = false;
    expect((await queryEvents(Q, ["wss://r"], 1000)).relayStatus[0]!.eose).toBe(true);
    expect(r.connections).toBe(2);
    // The second silent timeout on the old socket closes it and leaves the new one where it is.
    expect((await later).relayStatus[0]!.reason).toBe("timeout");
    expect(r.sockets[0]!.closed).toBe(true);
    expect((await queryEvents(Q, ["wss://r"], 1000)).relayStatus[0]!.eose).toBe(true);
    expect(r.connections).toBe(2);
    expect(r.sockets[1]!.closed).toBe(false);
    closeRelayPool();
    expect(r.sockets[1]!.closed).toBe(true);
  });

  it("leaves a pool of the caller's own too, whose close() still closes it", async () => {
    configureRelayPool({ enabled: false });
    const own = createRelayPool();
    try {
      // Silent from its first REQ.
      const r = relay("wss://r", { hold: true });
      const long = own.query(Q, ["wss://r"], 300);
      expect((await own.query(Q, ["wss://r"], 50)).relayStatus[0]!.reason).toBe("timeout");
      r.hold = false;
      expect((await own.query(Q, ["wss://r"], 1000)).relayStatus[0]!.eose).toBe(true);
      expect(r.connections).toBe(2);
      expect(r.sockets[0]!.closed).toBe(false);
      own.close();
      expect(r.sockets[0]!.closed).toBe(true);
      expect((await long).relayStatus[0]!.eose).toBe(false);
    } finally {
      own.close();
    }
  });
});
