// Ambient declaration for the Cloudflare Workers TCP sockets API.
// Реализуется рантаймом Cloudflare; в других средах (Node, тесты) импорт недоступен.
declare module "cloudflare:sockets" {
  export interface Socket {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
    closed: Promise<void>;
    close(): Promise<void>;
  }
  export interface SocketOptions {
    secureTransport?: "off" | "on" | "starttls";
    allowHalfOpen?: boolean;
  }
  export function connect(address: string | { hostname: string; port: number }, options?: SocketOptions): Socket;
}
