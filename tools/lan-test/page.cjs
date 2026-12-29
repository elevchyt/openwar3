// Runs in the game's page before the game does (window.mjs): this player's name and options, and the
// simulated ping. Each side holds back what it SENDS by half the ping, in order.
const { contextBridge } = require("electron");

contextBridge.executeInMainWorld({
  args: [JSON.parse(process.env.OW3_LAN_PAGE)],
  func: ({ oneWay, name, options }) => {
    try {
      if (!localStorage.getItem("openwar3.edition")) localStorage.setItem("openwar3.edition", "tft");
      if (!localStorage.getItem("openwar3.playerName")) localStorage.setItem("openwar3.playerName", name);
      const stored = JSON.parse(localStorage.getItem("openwar3.options") ?? "{}");
      localStorage.setItem("openwar3.options", JSON.stringify({ ...stored, ...options }));
    } catch { /* a page with no storage */ }
    if (!oneWay) return;

    const waiting = [];
    let timer = null;
    const flush = () => {
      timer = null;
      while (waiting.length && waiting[0].due <= performance.now() + 0.5) {
        try { waiting.shift().go(); } catch { /* the link went in the meantime */ }
      }
      if (waiting.length) timer = setTimeout(flush, Math.max(0, waiting[0].due - performance.now()));
    };
    const later = (go) => {
      waiting.push({ due: performance.now() + oneWay, go });
      timer ??= setTimeout(flush, oneWay);
    };

    // The direct link. What is held here still counts as buffered: a closing link waits for that to
    // drain (net/directLink.ts `close`).
    const channel = RTCDataChannel.prototype;
    const send = channel.send;
    const buffered = Object.getOwnPropertyDescriptor(channel, "bufferedAmount");
    const held = new WeakMap();
    channel.send = function (data) {
      if (this.readyState !== "open") return send.call(this, data);
      const size = data.length ?? data.byteLength ?? 0;
      held.set(this, (held.get(this) ?? 0) + size);
      later(() => { held.set(this, held.get(this) - size); send.call(this, data); });
    };
    Object.defineProperty(channel, "bufferedAmount", { ...buffered, get() { return buffered.get.call(this) + (held.get(this) ?? 0); } });

    // The relay.
    const socket = WebSocket.prototype;
    const { send: socketSend, close: socketClose } = socket;
    socket.send = function (data) {
      if (this.readyState !== WebSocket.OPEN) return socketSend.call(this, data);
      later(() => socketSend.call(this, data));
    };
    socket.close = function (...why) {
      if (this.readyState !== WebSocket.OPEN) return socketClose.apply(this, why);
      later(() => socketClose.apply(this, why));
    };
  },
});
