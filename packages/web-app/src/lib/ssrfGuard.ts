const PRIVATE_V4_CIDRS: readonly (readonly [string, number])[] = [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["224.0.0.0", 4],
    ["240.0.0.0", 4],
];

const PRIVATE_V6_REGEX: readonly RegExp[] = [
    /^fc[0-9a-f]{2}:/,
    /^fd[0-9a-f]{2}:/,
    /^fe[89ab][0-9a-f]:/,
];

const REDIRECT_STATUSES: readonly number[] = [301, 302, 303, 307, 308];
const MAX_REDIRECTS = 5;

function toUint32(ip: string): number | undefined {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
    if (!m) return undefined;
    const octets = m.slice(1, 5).map(Number);
    if (octets.some((o) => o > 255)) return undefined;
    return ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
}

function isPrivateV4(ip: string): boolean {
    const value = toUint32(ip);
    if (value === undefined) return false;
    return PRIVATE_V4_CIDRS.some(([base, bits]) => {
        const network = toUint32(base);
        if (network === undefined) return false;
        const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
        return (value & mask) >>> 0 === network;
    });
}

export function isPrivateAddress(ip: string): boolean {
    const lower = ip.toLowerCase();
    // IPv4-mapped IPv6 (::ffff:127.0.0.1) reaches the same host as its IPv4 form.
    const mapped = lower.startsWith("::ffff:") ? lower.slice("::ffff:".length) : lower;
    if (isPrivateV4(mapped)) return true;
    if (lower === "::1" || lower === "::") return true;
    return PRIVATE_V6_REGEX.some((re) => re.test(lower));
}

export async function assertSafeUrl(url: string): Promise<void> {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") {
        throw new Error("scheme-not-allowed");
    }
    const { lookup } = await import("node:dns/promises");
    const records = await lookup(u.hostname, { all: true });
    for (const r of records) {
        if (isPrivateAddress(r.address)) throw new Error("private-address");
    }
}

export type LookupFunction = import("node:net").LookupFunction;

/**
 * The `lookup` handed to `net.connect`, so the address actually connected to is checked.
 *
 * {@link assertSafeUrl} alone cannot stop DNS rebinding: the name may resolve to a
 * different address between the check and the connection.
 */
export const guardedLookup: LookupFunction = (hostname, options, callback) => {
    import("node:dns").then(({ lookup }) => {
        lookup(hostname, { family: options.family, hints: options.hints, all: true }, (err, addresses) => {
            if (err) return callback(err, "");
            if (addresses.length === 0) return callback(Object.assign(new Error("no-address"), { code: "ENOTFOUND" }), "");
            if (addresses.some((a) => isPrivateAddress(a.address))) return callback(new Error("private-address"), "");
            if (options.all) return callback(null, addresses);
            return callback(null, addresses[0].address, addresses[0].family);
        });
    }, (err: Error) => callback(err, ""));
};

export interface TransportOptions {
    readonly signal?: AbortSignal;
    readonly headers?: Readonly<Record<string, string>>;
    readonly lookup: LookupFunction;
}

/** Sends one GET and does not follow redirects. */
export type Transport = (url: URL, options: TransportOptions) => Promise<Response>;

const BODYLESS_STATUSES: readonly number[] = [101, 204, 205, 304];

type Zlib = typeof import("node:zlib");
type Stream = Pick<typeof import("node:stream"), "pipeline">;
type IncomingMessage = import("node:http").IncomingMessage;
type Readable = import("node:stream").Readable;

function createDecoder(encoding: string, zlib: Zlib): import("node:stream").Transform | null {
    switch (encoding.toLowerCase()) {
        case "gzip":
        case "x-gzip":
            return zlib.createGunzip();
        case "deflate":
            return zlib.createInflate();
        case "br":
            return zlib.createBrotliDecompress();
        default:
            return null;
    }
}

/**
 * 展開した本文を返す。res.pipe() は res の中断・エラーを展開側へ伝えず、展開側の破棄
 * （cancel）も res へ戻さないため、読み出しのハングとソケットの取り残しが起きる。
 * pipeline でつなぎ、どちらの側の破棄も全体へ伝える。
 */
function decodeBody(res: IncomingMessage, zlib: Zlib, stream: Stream): Readable {
    const decoder = createDecoder(res.headers["content-encoding"] ?? "", zlib);
    if (!decoder) return res;
    // エラーは pipeline が decoder を destroy(err) するので、本文の読み手へ届く
    return stream.pipeline(res, decoder, () => undefined);
}

function toHeaders(res: IncomingMessage): Headers {
    const headers = new Headers();
    for (const [name, value] of Object.entries(res.headers)) {
        if (value === undefined) continue;
        for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
    }
    return headers;
}

/**
 * Transport over node:http(s) rather than global fetch: fetch gives no hook into the
 * resolution used for the connection, and pinning it through undici would add a
 * direct dependency.
 */
export const nodeTransport: Transport = async (url, options) => {
    const [http, https, zlib, stream] = await Promise.all([
        import("node:http"),
        import("node:https"),
        import("node:zlib"),
        import("node:stream"),
    ]);
    const client = url.protocol === "https:" ? https : http;
    return new Promise<Response>((resolve, reject) => {
        const req = client.request(url, {
            method: "GET",
            headers: { "accept-encoding": "gzip, deflate, br", ...options.headers },
            // No pooled sockets: a socket opened without the guard must not be reused.
            agent: false,
            lookup: options.lookup,
            signal: options.signal,
        }, (res) => {
            const headers = toHeaders(res);
            const status = res.statusCode ?? 502;
            if (BODYLESS_STATUSES.includes(status)) {
                res.resume();
                resolve(new Response(null, { status, headers }));
                return;
            }
            const body = decodeBody(res, zlib, stream);
            if (body !== res) {
                headers.delete("content-encoding");
                headers.delete("content-length");
            }
            // toWeb は cancel を body の destroy に、body のエラーを読み手の reject に変える
            const web = stream.Readable.toWeb(body) as ReadableStream<Uint8Array>;
            resolve(new Response(web, { status, headers }));
        });
        req.on("error", reject);
        req.end();
    });
};

export interface SafeFetchInit {
    readonly signal?: AbortSignal;
    readonly headers?: Readonly<Record<string, string>>;
}

export interface SafeFetchResult {
    readonly response: Response;
    /** The URL after redirects: resolve relative URLs in the body against this. */
    readonly url: string;
}

/**
 * GETs `url`, validating every hop.
 *
 * Redirects are resolved manually so that each hop is checked, and each connection
 * goes through {@link guardedLookup} so that the address connected to is the
 * address that was checked.
 */
export async function safeFetch(
    url: string,
    init: SafeFetchInit = {},
    transport: Transport = nodeTransport,
): Promise<SafeFetchResult> {
    let target = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        await assertSafeUrl(target);
        const response = await transport(new URL(target), { ...init, lookup: guardedLookup });
        if (!REDIRECT_STATUSES.includes(response.status)) return { response, url: target };

        await response.body?.cancel();
        const location = response.headers.get("location");
        if (!location) throw new Error("redirect-without-location");
        target = new URL(location, target).toString();
    }
    throw new Error("too-many-redirects");
}
