/**
 * @jest-environment node
 */
/**
 * DNS rebinding 対策のリグレッションテスト。
 *
 * 事前検査（node:dns/promises）では公開 IP を、接続時の解決（node:dns）では
 * ループバックを返す名前を用意し、接続時の IP が検査されることを確かめる。
 */
import http from "node:http";
import type { AddressInfo } from "node:net";

jest.mock("node:dns/promises", () => ({ lookup: jest.fn() }));
jest.mock("node:dns", () => ({ lookup: jest.fn() }));

import { lookup as lookupPromise } from "node:dns/promises";
import { lookup as lookupCallback } from "node:dns";

import { guardedLookup, nodeTransport, safeFetch } from "../lib/ssrfGuard";

const mockLookupPromise = lookupPromise as jest.MockedFunction<typeof lookupPromise>;
const mockLookupCallback = lookupCallback as unknown as jest.Mock;

function answerCallbackLookup(address: string): void {
    mockLookupCallback.mockImplementation((_host: string, _opts: unknown, cb: (...a: unknown[]) => void) => {
        cb(null, [{ address, family: 4 }]);
    });
}

describe("guardedLookup", () => {
    beforeEach(() => jest.clearAllMocks());

    test("rejects a name that resolves to a private address at connect time", (done) => {
        answerCallbackLookup("169.254.169.254");
        guardedLookup("rebind.test", { all: true }, (err) => {
            expect(err?.message).toBe("private-address");
            done();
        });
    });

    test("passes a public address through in the single-address form", (done) => {
        answerCallbackLookup("8.8.8.8");
        guardedLookup("example.com", {}, (err, address, family) => {
            expect(err).toBeNull();
            expect(address).toBe("8.8.8.8");
            expect(family).toBe(4);
            done();
        });
    });
});

describe("safeFetch against a rebinding name", () => {
    let server: http.Server;
    let port: number;
    let hits = 0;

    beforeAll(async () => {
        server = http.createServer((_req, res) => {
            hits++;
            res.end("internal secret");
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        port = (server.address() as AddressInfo).port;
    });

    afterAll(async () => {
        await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    test("never connects to the private address returned after the pre-check", async () => {
        mockLookupPromise.mockResolvedValue([{ address: "8.8.8.8", family: 4 }] as never);
        answerCallbackLookup("127.0.0.1");

        await expect(safeFetch(`http://rebind.test:${port}/`)).rejects.toThrow("private-address");
        expect(hits).toBe(0);
    });

    test("nodeTransport returns status, headers and body through the given lookup", async () => {
        const toLoopback: typeof guardedLookup = (_h, _o, cb) => cb(null, [{ address: "127.0.0.1", family: 4 }]);
        const res = await nodeTransport(new URL(`http://loopback.test:${port}/`), { lookup: toLoopback });
        expect(res.status).toBe(200);
        expect(await res.text()).toBe("internal secret");
    });
});
