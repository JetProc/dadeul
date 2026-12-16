import { RoomAccessError, type RoomConnection } from './room-api';
import type { ConnectionState, Message, MessagePage } from './types';

/** Where one room's history comes from. */
export interface TimelineSource {
  /** Live messages of this room. Returns an unsubscribe function. */
  subscribe(onMessage: (message: Message) => void): () => void;
  connection: RoomConnection;
  /** Confirm the user may read the room. Throws `RoomAccessError` when not. */
  verify(): Promise<void>;
  loadPage(page: { before?: string; limit: number }): Promise<MessagePage>;
}

/**
 * - `loading`: first read in progress. Live messages wait and are not shown.
 * - `ready`: history is shown.
 * - `error`: the first read failed; `retry()` tries again.
 * - `denied`: the room does not exist or the user is not (or no longer) in it.
 */
export type TimelineStatus = 'loading' | 'ready' | 'error' | 'denied';

/**
 * Catching up after the connection came back.
 * - `waiting`: offline; catches up on the next `ready`.
 * - `recovering`: loading what was missed. New live messages wait so no gap shows.
 * - `failed`: could not catch up; `retry()` tries again from the same point.
 */
export type RecoveryStatus = 'idle' | 'waiting' | 'recovering' | 'failed';

export interface TimelineState {
  status: TimelineStatus;
  recovery: RecoveryStatus;
  /** Oldest first, one entry per stored message id. */
  messages: Message[];
}

export class RecoveryStalledError extends Error {
  constructor() {
    super('history cursor did not move');
    this.name = 'RecoveryStalledError';
  }
}

/** Order by time, then id, like the server's history. */
export function compareMessages(a: Message, b: Message): number {
  const byTime = Date.parse(a.sentAt) - Date.parse(b.sentAt);
  if (byTime !== 0) return byTime;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Merge lists by stored message id (never by text), keeping the latest copy, sorted. */
export function mergeMessages(...lists: readonly Message[][]): Message[] {
  const byId = new Map<string, Message>();
  for (const list of lists) for (const message of list) byId.set(message.id, message);
  return [...byId.values()].sort(compareMessages);
}

/**
 * One room's messages for one screen: history, live messages and send acknowledgements merged by
 * id. After a dropped connection it pages back from the newest page to the last message it had
 * (`before` = first id of each page) so nothing in between goes missing, however many there are.
 * `dispose()` drops everything; nothing that arrives later is applied.
 */
export class RoomTimeline {
  private state: TimelineState = { status: 'loading', recovery: 'idle', messages: [] };
  private readonly listeners = new Set<() => void>();
  private readonly cleanups: (() => void)[] = [];
  /** Live messages and acks that wait while history is loading or catching up. */
  private buffer: Message[] = [];
  /** True when new messages can be shown at once: loaded, connected and caught up. */
  private live = false;
  /**
   * Last message known to have nothing missing before it. `null`: the room was empty.
   * `undefined`: nothing loaded yet.
   */
  private anchor: string | null | undefined;
  /** Bumped by every load or recovery run, so a superseded run does not apply its result. */
  private run = 0;
  private connection: ConnectionState;
  private disposed = false;

  constructor(
    private readonly source: TimelineSource,
    private readonly pageSize = 50,
  ) {
    this.connection = source.connection.getState();
  }

  start(): void {
    // Listen before reading, so nothing sent during the read is lost.
    this.cleanups.push(this.source.subscribe((message) => this.receive(message)));
    this.cleanups.push(this.source.connection.subscribe((next) => this.onConnection(next)));
    void this.load();
  }

  getState = (): TimelineState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** A message this screen sent and the server confirmed. */
  add(message: Message): void {
    this.receive(message);
  }

  /** Try the failed first read or catch-up again. */
  retry(): void {
    if (this.disposed) return;
    if (this.state.status === 'error') void this.load();
    else if (this.state.recovery === 'failed' && this.connection.status === 'ready') {
      void this.recover();
    }
  }

  /** Read again from the last known message, e.g. after a send whose result is unknown. */
  resync(): void {
    if (this.disposed || this.state.status !== 'ready') return;
    if (this.live) this.anchor = this.lastId();
    this.live = false;
    if (this.connection.status === 'ready') void this.recover();
    else this.set({ recovery: 'waiting' });
  }

  dispose(): void {
    this.disposed = true;
    this.run++;
    for (const cleanup of this.cleanups) cleanup();
    this.cleanups.length = 0;
    this.listeners.clear();
    this.buffer = [];
    this.state = { status: 'loading', recovery: 'idle', messages: [] };
  }

  private set(next: Partial<TimelineState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }

  private lastId(): string | null {
    return this.state.messages.at(-1)?.id ?? null;
  }

  private receive(message: Message): void {
    if (this.disposed || this.state.status === 'denied') return;
    if (this.live) this.set({ messages: mergeMessages(this.state.messages, [message]) });
    else this.buffer.push(message);
  }

  private onConnection(next: ConnectionState): void {
    const previous = this.connection;
    this.connection = next;
    if (this.disposed || this.state.status === 'denied') return;
    if (previous.status === 'ready' && next.status !== 'ready') {
      // Pin the point to catch up from; a superseded catch-up keeps the earlier pin.
      if (this.live) this.anchor = this.lastId();
      this.live = false;
      if (this.state.status === 'ready') {
        this.run++;
        this.set({ recovery: 'waiting' });
      }
    }
    if (next.status === 'ready' && next.readyCount !== previous.readyCount) {
      if (this.state.status === 'ready') void this.recover();
      else if (this.state.status === 'error') void this.load();
      // While loading, `load()` notices the new connection when it finishes.
    }
  }

  private async load(): Promise<void> {
    const run = ++this.run;
    const before = this.connection;
    this.live = false;
    this.set({ status: 'loading', recovery: 'idle' });
    try {
      await this.source.verify();
      if (run !== this.run) return;
      const page = await this.source.loadPage({ limit: this.pageSize });
      if (run !== this.run) return;
      const messages = mergeMessages(page.messages, this.buffer);
      this.buffer = [];
      this.anchor = page.messages.at(-1)?.id ?? (page.hasMore ? undefined : null);
      const settled =
        before.status === 'ready' &&
        this.connection.status === 'ready' &&
        this.connection.readyCount === before.readyCount;
      this.set({ status: 'ready', messages });
      if (settled) {
        this.live = true;
        return;
      }
      // Read before this connection joined the room, or across a reconnect: catch up.
      this.anchor = page.messages.at(-1)?.id ?? null;
      if (this.connection.status === 'ready') void this.recover();
      else this.set({ recovery: 'waiting' });
    } catch (error) {
      if (run !== this.run) return;
      this.fail(error, 'load');
    }
  }

  private async recover(): Promise<void> {
    const run = ++this.run;
    const readyCount = this.connection.readyCount;
    const anchor = this.anchor;
    this.live = false;
    this.set({ recovery: 'recovering' });
    try {
      await this.source.verify();
      if (run !== this.run) return;
      const pages: Message[][] = [];
      let before: string | undefined;
      for (;;) {
        const page = await this.source.loadPage({ before, limit: this.pageSize });
        if (run !== this.run) return;
        pages.push(page.messages);
        if (anchor && page.messages.some((m) => m.id === anchor)) break;
        if (!page.hasMore || anchor === undefined) break;
        const next = page.messages[0]?.id;
        if (!next || next === before) throw new RecoveryStalledError();
        before = next;
      }
      const messages = mergeMessages(this.state.messages, ...pages.reverse(), this.buffer);
      this.buffer = [];
      this.set({ messages, recovery: 'idle' });
      if (this.connection.status === 'ready' && this.connection.readyCount === readyCount) {
        this.live = true;
      } else {
        this.anchor = this.lastId();
        if (this.connection.status === 'ready') void this.recover();
        else this.set({ recovery: 'waiting' });
      }
    } catch (error) {
      if (run !== this.run) return;
      this.fail(error, 'recover');
    }
  }

  private fail(error: unknown, during: 'load' | 'recover'): void {
    if (error instanceof RoomAccessError) {
      this.buffer = [];
      this.live = false;
      this.set({ status: 'denied', recovery: 'idle', messages: [] });
    } else if (during === 'load') {
      this.set({ status: 'error' });
    } else {
      this.set({ recovery: 'failed' });
    }
  }
}
