// Управляемый локальный «эфир» для стресс-проверки стабильности плеера.
// Отдаёт бесконечный MP3-поток в реальном времени (тихие кадры MPEG1 Layer3 128k/44.1k stereo, 417 байт ≈ 26.1 мс).
// Режимы через GET /ctl?mode=...: normal | stall | drop | slow
//   normal — пишем в сокеты 1:1 реальному времени
//   stall  — перестаём писать, но соединения держим открытыми (зависший TCP-сокет радио)
//   drop   — рвём все сокеты и новые соединения закрываем сразу (обрыв/рестарт сервера)
//   slow   — пишем в 0.3× от реального времени (голодание буфера «медленный интернет»)
import { createServer } from "node:http";

const PORT = Number(process.env.STREAM_PORT || 4199);
const FRAME = (() => {
  const f = new Uint8Array(417);
  f[0] = 0xff; f[1] = 0xfb; f[2] = 0x90; f[3] = 0x64;
  return f;
})();
const FRAME_SEC = 1152 / 44100;

let mode = "normal";
const clients = new Set();

function pace() {
  return mode === "slow" ? 0.3 : 1;
}

const server = createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/ctl") {
    mode = u.searchParams.get("mode") || "normal";
    if (mode === "drop") {
      for (const c of clients) {
        clearInterval(c.timer);
        c.destroyed = true;
        try { c.res.socket?.destroy(); } catch {}
      }
      clients.clear();
    }
    res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
    res.end(JSON.stringify({ mode, clients: clients.size }));
    console.log(`[stream] mode=${mode} clients=${clients.size}`);
    return;
  }
  if (u.pathname === "/stats") {
    res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
    res.end(JSON.stringify({ mode, clients: clients.size }));
    return;
  }
  if (u.pathname !== "/live.mp3") {
    res.writeHead(404, { "access-control-allow-origin": "*" });
    res.end("nf");
    return;
  }
  if (mode === "drop") {
    req.socket.destroy();
    return;
  }
  res.writeHead(200, {
    "content-type": "audio/mpeg",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
    "icy-name": "Stress Test Radio",
    "icy-br": "128",
  });
  const client = { res, timer: 0, destroyed: false };
  clients.add(client);
  const onClose = () => {
    client.destroyed = true;
    clearInterval(client.timer);
    clients.delete(client);
  };
  res.on("close", onClose);
  res.on("error", onClose);
  req.on("close", onClose);

  // старт: 6 с аудио всплеском (как icecast-burst у реальных станций), затем 1:1 реальному времени
  let deficit = 0;
  const push = (sec) => {
    if (client.destroyed || res.writableEnded) return;
    const frames = Math.round(sec / FRAME_SEC);
    const buf = Buffer.alloc(frames * 417);
    for (let i = 0; i < frames; i++) buf.set(FRAME, i * 417);
    try {
      res.write(buf);
    } catch {
      onClose();
    }
  };
  push(6);
  let acc = 0;
  client.timer = setInterval(() => {
    if (client.destroyed) return;
    if (mode === "stall" || mode === "drop") return; // ничего не пишем: сокет «завис» или рвётся
    acc += 0.1 * pace();
    deficit += acc;
    const send = Math.floor(deficit / FRAME_SEC) * FRAME_SEC;
    if (send > 0) {
      deficit -= send;
      push(send);
    }
    acc = 0;
  }, 100);
  console.log(`[stream] client + (${clients.size}) mode=${mode}`);
});

server.listen(PORT, "127.0.0.1", () => console.log(`[stream] listening on ${PORT}`));
