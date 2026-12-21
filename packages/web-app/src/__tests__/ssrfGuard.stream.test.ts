/**
 * @jest-environment node
 */
/**
 * 圧縮された応答でも、中断・切断・cancel が本文の読み出しとソケットへ伝わる（相互レビュー A）。
 */
import http from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { gzipSync } from "node:zlib";

import { nodeTransport, type LookupFunction } from "../lib/ssrfGuard";

const toLoopback: LookupFunction = (_h, _o, cb) => cb(null, [{ address: "127.0.0.1", family: 4 }]);

describe("nodeTransport の gzip 本文", () => {
  let server: http.Server;
  let port: number;
  const sockets = new Set<Socket>();
  let lastSocketClosed: Promise<void> = Promise.resolve();

  beforeAll(async () => {
    const full = gzipSync(Buffer.alloc(256 * 1024, "a"));
    server = http.createServer((req, res) => {
      const closed = new Promise<void>((resolve) => req.socket.once("close", () => resolve()));
      lastSocketClosed = closed;
      res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
      if (req.url === "/stall") {
        // 途中まで送って止める
        res.write(full.subarray(0, 64));
        return;
      }
      if (req.url === "/reset") {
        res.write(full.subarray(0, 64), () => setTimeout(() => req.socket.destroy(), 20));
        return;
      }
      res.end(full);
    });
    server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    for (const s of sockets) s.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test("本文の途中で中断すると read が拒否される（ハングしない）", async () => {
    const controller = new AbortController();
    const res = await nodeTransport(new URL(`http://t.test:${port}/stall`), { lookup: toLoopback, signal: controller.signal });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    setTimeout(() => controller.abort(), 50);
    const read = (async () => { for (;;) { const { done } = await reader.read(); if (done) return "done"; } })();
    await expect(Promise.race([read, new Promise((r) => setTimeout(() => r("hang"), 2000))])).rejects.toThrow();
  });

  test("接続が切れると read が拒否される", async () => {
    const res = await nodeTransport(new URL(`http://t.test:${port}/reset`), { lookup: toLoopback });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const read = (async () => { for (;;) { const { done } = await reader.read(); if (done) return "done"; } })();
    await expect(Promise.race([read, new Promise((r) => setTimeout(() => r("hang"), 2000))])).rejects.toThrow();
  });

  test("cancel するとソケットを閉じる", async () => {
    const res = await nodeTransport(new URL(`http://t.test:${port}/stall`), { lookup: toLoopback });
    const closed = lastSocketClosed;
    await (res.body as ReadableStream<Uint8Array>).cancel();
    await expect(Promise.race([closed.then(() => "closed"), new Promise((r) => setTimeout(() => r("open"), 2000))])).resolves.toBe("closed");
  });

  test("完全な gzip 本文は展開して返す", async () => {
    const res = await nodeTransport(new URL(`http://t.test:${port}/full`), { lookup: toLoopback });
    expect(res.headers.get("content-encoding")).toBeNull();
    expect((await res.text()).length).toBe(256 * 1024);
  });
});
