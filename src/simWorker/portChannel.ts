// A `MatchChannel` (game/matchLink.ts) over a MessagePort: the page and its match's worker as a
// room of two. Nothing drops, nothing reorders and nobody else is in the room, so the roster
// callbacks never fire; `from` is the other end, always.

import type { MatchChannel } from "../game/matchLink";

export class PortChannel implements MatchChannel {
  onPeerData: (from: number, data: unknown) => void = () => {};
  onPeerRejoin: (peer: number) => void = () => {};
  onPeerLeave: (peer: number) => void = () => {};
  onRoomClosed: (reason: string) => void = () => {};
  /** Traffic of our own (protocol.ts `SimWorkerWire`) is taken here, before the match sees it. */
  onOwn: ((data: unknown) => boolean) | null = null;
  private closed = false;

  constructor(private readonly port: MessagePort, private readonly other: number) {
    port.onmessage = (e: MessageEvent) => {
      if (this.onOwn?.(e.data)) return;
      this.onPeerData(this.other, e.data);
    };
    port.start();
  }

  send(data: unknown): void {
    if (!this.closed) this.port.postMessage(data);
  }

  close(): void {
    this.closed = true;
    this.port.close();
  }
}
