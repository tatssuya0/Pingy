// Pingy speed test engine.
//
// Measures against Cloudflare's speed test endpoints (the same ones
// speed.cloudflare.com uses), which have servers close to most people:
//   GET  /__down?bytes=N   sends N bytes
//   POST /__up             accepts any body
//   GET  /meta             your IP, ISP and the server location (optional)
//
// Download and upload run several connections in parallel for a fixed time,
// because a single connection often can't fill a fast line. The first
// second of each phase is ignored while connections ramp up.

(function () {
  const BASE = window.PINGY_BASE || "https://speed.cloudflare.com";

  const CONFIG = {
    pingCount: 12,
    download: { streams: 4, seconds: 8, chunkBytes: 25_000_000 },
    // Upload chunks start small and double while they finish quickly, so slow
    // lines still complete requests and fast lines aren't held back.
    upload: { streams: 3, seconds: 8, minChunk: 128_000, maxChunk: 8_000_000 },
    warmupMs: 1000,
    windowMs: 750, // live reading = average over this sliding window
  };

  const bust = () => `r=${Math.random().toString(36).slice(2)}`;
  const mbps = (bytes, ms) => (ms > 0 ? (bytes * 8) / (ms / 1000) / 1e6 : 0);
  const median = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };

  // Tracks bytes over time to give a smooth live reading and a final average
  // that skips the warm-up period.
  class Meter {
    constructor() {
      this.start = performance.now();
      this.samples = []; // [time, totalBytes]
      this.total = 0;
    }
    add(bytes) {
      this.total += bytes;
      this.samples.push([performance.now(), this.total]);
    }
    live() {
      const now = performance.now();
      const cutoff = now - CONFIG.windowMs;
      while (this.samples.length > 2 && this.samples[1][0] < cutoff) this.samples.shift();
      if (this.samples.length < 2) return 0;
      const [t0, b0] = this.samples[0];
      return mbps(this.total - b0, now - t0);
    }
    markWarm() {
      this.warmAt = performance.now();
      this.warmBytes = this.total;
    }
    result() {
      if (this.warmAt == null) return mbps(this.total, performance.now() - this.start);
      return mbps(this.total - this.warmBytes, performance.now() - this.warmAt);
    }
  }

  async function getMeta(signal) {
    try {
      const res = await fetch(`${BASE}/meta?${bust()}`, { cache: "no-store", signal });
      if (!res.ok) return null;
      const m = await res.json();
      return {
        isp: m.asOrganization || null,
        city: m.city || null,
        country: m.country || null,
        colo: m.colo || null,
      };
    } catch {
      return null;
    }
  }

  async function measurePing(signal, onTick) {
    const times = [];
    for (let i = 0; i < CONFIG.pingCount; i++) {
      const t0 = performance.now();
      const res = await fetch(`${BASE}/__down?bytes=0&${bust()}`, { cache: "no-store", signal });
      await res.arrayBuffer();
      const t = performance.now() - t0;
      // The first request also opens the connection (DNS, TLS), so skip it.
      if (i > 0) times.push(t);
      onTick?.({ progress: (i + 1) / CONFIG.pingCount, value: i > 0 ? t : null });
    }
    let jitter = 0;
    for (let i = 1; i < times.length; i++) jitter += Math.abs(times[i] - times[i - 1]);
    jitter /= Math.max(1, times.length - 1);
    return { ping: median(times), jitter };
  }

  // Runs `streams` workers for `seconds`, reporting progress and live speed.
  // makeWorker() is called once per connection, so each can keep its own state.
  async function timedPhase({ streams, seconds }, makeWorker, outerSignal, onTick) {
    const meter = new Meter();
    const stop = new AbortController();
    const abortAll = () => stop.abort();
    outerSignal?.addEventListener("abort", abortAll);
    const durationMs = seconds * 1000;

    const ticker = setInterval(() => {
      const elapsed = performance.now() - meter.start;
      if (meter.warmAt == null && elapsed >= CONFIG.warmupMs) meter.markWarm();
      onTick?.({ progress: Math.min(1, elapsed / durationMs), value: meter.live() });
      if (elapsed >= durationMs) stop.abort();
    }, 100);

    const loops = Array.from({ length: streams }, async () => {
      const worker = makeWorker();
      while (!stop.signal.aborted) {
        try {
          await worker(meter, stop.signal);
        } catch (err) {
          if (stop.signal.aborted) return;
          throw err;
        }
      }
    });

    try {
      await Promise.all(loops);
    } finally {
      clearInterval(ticker);
      stop.abort(); // if one stream failed, stop the others too
      outerSignal?.removeEventListener("abort", abortAll);
    }
    if (outerSignal?.aborted) throw new DOMException("Cancelled", "AbortError");
    if (meter.total === 0) throw new Error("No data got through.");
    return { speed: meter.result(), bytes: meter.total };
  }

  async function downloadWorker(meter, signal) {
    const url = `${BASE}/__down?bytes=${CONFIG.download.chunkBytes}&${bust()}`;
    const res = await fetch(url, { cache: "no-store", signal });
    if (!res.ok) throw new Error(`Server answered ${res.status}`);
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      meter.add(value.byteLength);
    }
  }

  // One shared random payload, sliced to each chunk size. Random bytes avoid
  // any compression on the way.
  let payload = null;
  function uploadBody(size) {
    if (!payload) {
      const bytes = new Uint8Array(CONFIG.upload.maxChunk);
      for (let i = 0; i < bytes.length; i += 65536) {
        crypto.getRandomValues(bytes.subarray(i, Math.min(i + 65536, bytes.length)));
      }
      payload = new Blob([bytes]);
    }
    return payload.slice(0, size);
  }

  // XMLHttpRequest, because fetch can't report upload progress. Progress
  // events keep the live number moving; a finished request counts in full.
  function uploadOnce(meter, signal, size) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let sent = 0;
      xhr.open("POST", `${BASE}/__up?${bust()}`);
      xhr.upload.onprogress = (e) => {
        const loaded = Math.min(e.loaded, size);
        if (loaded > sent) { meter.add(loaded - sent); sent = loaded; }
      };
      xhr.onload = () => {
        if (xhr.status >= 400) return reject(new Error(`Server answered ${xhr.status}`));
        if (size > sent) meter.add(size - sent);
        resolve();
      };
      xhr.onerror = () => reject(new Error("Upload failed"));
      xhr.onabort = () => resolve();
      signal.addEventListener("abort", () => xhr.abort(), { once: true });
      xhr.send(uploadBody(size));
    });
  }

  function makeUploadWorker() {
    let size = CONFIG.upload.minChunk;
    return async (meter, signal) => {
      const t0 = performance.now();
      await uploadOnce(meter, signal, size);
      if (!signal.aborted && performance.now() - t0 < 1000) {
        size = Math.min(size * 2, CONFIG.upload.maxChunk);
      }
    };
  }

  /**
   * Runs the full test.
   * onUpdate({phase, progress, value}) is called about 10 times per second.
   * phase: "ping" | "download" | "upload"; value in ms for ping, Mbps otherwise.
   */
  async function run({ signal, onUpdate } = {}) {
    const metaPromise = getMeta(signal);
    const tick = (phase) => (t) => onUpdate?.({ phase, ...t });

    const { ping, jitter } = await measurePing(signal, tick("ping"));
    onUpdate?.({ phase: "ping", progress: 1, final: { ping, jitter } });
    const down = await timedPhase(CONFIG.download, () => downloadWorker, signal, tick("download"));
    onUpdate?.({ phase: "download", progress: 1, final: { download: down.speed } });
    const up = await timedPhase(CONFIG.upload, makeUploadWorker, signal, tick("upload"));

    return {
      ping,
      jitter,
      download: down.speed,
      upload: up.speed,
      dataUsed: down.bytes + up.bytes,
      meta: await metaPromise,
      at: Date.now(),
    };
  }

  window.PingyTest = { run, getMeta, CONFIG };
})();
