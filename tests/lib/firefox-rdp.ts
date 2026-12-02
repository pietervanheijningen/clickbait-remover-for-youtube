// Minimal client for Firefox's Remote Debugging Protocol (RDP).
// Playwright's Firefox can't load extensions on its own, so we start it with
// `-start-debugger-server <port>` and ask the addons actor to install the
// unpacked extension as a temporary add-on (same as about:debugging does).
import net from 'node:net';

type Packet = { from?: string; error?: string; message?: string; [key: string]: unknown };

class RdpConnection {
    private buffer = Buffer.alloc(0);
    private waiters: Array<(p: Packet) => void> = [];
    private queue: Packet[] = [];

    constructor(private socket: net.Socket) {
        socket.on('data', chunk => {
            this.buffer = Buffer.concat([this.buffer, chunk]);
            this.drain();
        });
    }

    private drain() {
        // Packets are framed as `<byteLength>:<json>`.
        for (;;) {
            const colon = this.buffer.indexOf(':');
            if (colon < 0) return;
            const length = Number(this.buffer.subarray(0, colon).toString());
            if (this.buffer.length < colon + 1 + length) return;
            const json = this.buffer.subarray(colon + 1, colon + 1 + length).toString();
            this.buffer = this.buffer.subarray(colon + 1 + length);
            const packet = JSON.parse(json) as Packet;
            const waiter = this.waiters.shift();
            if (waiter) waiter(packet);
            else this.queue.push(packet);
        }
    }

    next(): Promise<Packet> {
        const queued = this.queue.shift();
        if (queued) return Promise.resolve(queued);
        return new Promise(resolve => this.waiters.push(resolve));
    }

    async request(to: string, body: Record<string, unknown>): Promise<Packet> {
        return (await this.requestWithEvents(to, body)).reply;
    }

    /** Sends a request; returns the reply plus any events (packets with a `type`) the actor sent before it. */
    async requestWithEvents(to: string, body: Record<string, unknown>): Promise<{ reply: Packet; events: Packet[] }> {
        const json = JSON.stringify({ to, ...body });
        this.socket.write(`${Buffer.byteLength(json)}:${json}`);
        const events: Packet[] = [];
        for (;;) {
            const packet = await this.next();
            if (packet.from !== to) continue; // unsolicited events from other actors
            if (packet.error) throw new Error(`RDP ${body.type} failed: ${packet.error} ${packet.message ?? ''}`);
            if (typeof packet.type === 'string') {
                events.push(packet);
                continue;
            }
            return { reply: packet, events };
        }
    }

    close() {
        this.socket.end();
    }
}

async function connect(port: number, timeoutMs = 15_000): Promise<RdpConnection> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        try {
            const socket = await new Promise<net.Socket>((resolve, reject) => {
                const s = net.connect(port, '127.0.0.1', () => resolve(s));
                s.once('error', reject);
            });
            const conn = new RdpConnection(socket);
            await conn.next(); // greeting from the root actor
            return conn;
        } catch (e) {
            if (Date.now() > deadline) throw new Error(`Could not connect to Firefox debugger on port ${port}: ${e}`);
            await new Promise(r => setTimeout(r, 200));
        }
    }
}

/**
 * Installs an unpacked extension as a temporary add-on and keeps a debugger
 * connection open, so we can run code inside the extension's background context.
 */
export class FirefoxAddon {
    private consoleActor: string | null = null;
    private pending: Promise<unknown> = Promise.resolve();

    private constructor(private conn: RdpConnection, readonly id: string, readonly baseUrl: string, private descriptorActor: string) {}

    static async install(port: number, addonPath: string): Promise<FirefoxAddon> {
        const conn = await connect(port);
        try {
            const root = await conn.request('root', { type: 'getRoot' });
            const installed = await conn.request(root.addonsActor as string, {
                type: 'installTemporaryAddon',
                addonPath,
                openDevTools: false,
            });
            const id = (installed.addon as { id: string }).id;
            const { addons } = await conn.request('root', { type: 'listAddons' }) as unknown as {
                addons: Array<{ id: string; actor: string; manifestURL?: string }>;
            };
            const addon = addons.find(a => a.id === id);
            if (!addon?.manifestURL) throw new Error(`Installed add-on ${id} but could not find its moz-extension:// URL`);
            return new FirefoxAddon(conn, id, addon.manifestURL.replace(/manifest\.json$/, ''), addon.actor);
        } catch (e) {
            conn.close();
            throw e;
        }
    }

    /**
     * Evaluates an async JS expression in the extension's background context and
     * returns its JSON-serialisable result. `chrome`/`browser` APIs are available.
     */
    evaluate<T>(expression: string): Promise<T> {
        const run = async () => {
            if (!this.consoleActor) {
                // Descriptor -> watcher -> frame targets; the background page target has the console actor.
                const watcher = await this.conn.request(this.descriptorActor, { type: 'getWatcher' });
                const { events } = await this.conn.requestWithEvents(watcher.actor as string, { type: 'watchTargets', targetType: 'frame' });
                const targets = events
                    .filter(e => e.type === 'target-available-form')
                    .map(e => e.target as { consoleActor: string; url?: string });
                const target = targets.find(t => t.url?.startsWith(this.baseUrl)) ?? targets[0];
                if (!target) throw new Error(`No background target found for add-on ${this.id}`);
                this.consoleActor = target.consoleActor;
            }
            const text = `(async () => JSON.stringify(await (${expression})))()`;
            const started = await this.conn.request(this.consoleActor, { type: 'evaluateJSAsync', text, mapped: { await: true } });
            for (;;) {
                const packet = await this.conn.next();
                if (packet.type !== 'evaluationResult' || packet.resultID !== started.resultID) continue;
                if (packet.hasException || packet.exceptionMessage) {
                    throw new Error(`Error in extension background: ${packet.exceptionMessage ?? JSON.stringify(packet.exception)}`);
                }
                const result = packet.result as unknown;
                if (typeof result !== 'string') return undefined as T; // undefined -> {type: 'undefined'} grip
                return JSON.parse(result) as T;
            }
        };
        // One request at a time over the shared connection.
        const next = this.pending.then(run, run);
        this.pending = next.catch(() => {});
        return next as Promise<T>;
    }

    close() {
        this.conn.close();
    }
}
