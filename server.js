const path = require("path");
const express = require("express");
const { chromium } = require("playwright");

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const PORT = 4173;
const SESSION_DIR = path.join(__dirname, "session");

// ---- state global (alat lokal, satu pengguna, jadi cukup di memori) ----
let context = null;
let page = null;
let detectedUsername = null;
let detecting = false;
let running = false;
let stopRequested = false;
let clearedCount = 0;
let sessionMax = 80;

const sseClients = new Set();

function broadcast(event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of sseClients) res.write(payload);
}

function log(text) {
  const stamp = new Date().toLocaleTimeString("id-ID", { hour12: false });
  broadcast({ type: "log", text, stamp });
}

function progress() {
  broadcast({ type: "progress", cleared: clearedCount, max: sessionMax });
}

function status(state) {
  broadcast({ type: "status", state });
}

function account(username) {
  broadcast({ type: "account", username });
}

app.get("/api/events", (req, res) => {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  res.flushHeaders();
  sseClients.add(res);
  res.write(`data: ${JSON.stringify({ type: "progress", cleared: clearedCount, max: sessionMax })}\n\n`);
  if (detectedUsername) {
    res.write(`data: ${JSON.stringify({ type: "account", username: detectedUsername })}\n\n`);
  }
  req.on("close", () => sseClients.delete(res));
});

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Coba beberapa pola selector untuk menemukan link profil milik pengguna
// yang sedang login. TikTok bisa mengubah struktur ini kapan saja.
async function findOwnProfileHref() {
  const candidates = [
    '[data-e2e="nav-profile"]',
    'header a[href^="/@"]',
    'a[href^="/@"]',
  ];
  for (const sel of candidates) {
    const loc = page.locator(sel).first();
    if ((await loc.count()) > 0) {
      const href = await loc.getAttribute("href").catch(() => null);
      if (href && href.startsWith("/@")) return href;
    }
  }
  return null;
}

async function detectAccountLoop() {
  detecting = true;
  let tick = 0;
  while (detecting && page && !page.isClosed() && !detectedUsername) {
    try {
      const href = await findOwnProfileHref();
      if (href) {
        const match = href.match(/^\/@([^/?]+)/);
        if (match) {
          detectedUsername = match[1];
          log(`Akun terdeteksi: @${detectedUsername}`);
          account(detectedUsername);
          status("terhubung");
          await page.goto(`https://www.tiktok.com/@${detectedUsername}`);
          break;
        }
      }
    } catch (err) {
      // halaman mungkin sedang berpindah, abaikan dan coba lagi
    }
    tick += 1;
    if (tick % 8 === 0) log("masih menunggu login...");
    await sleep(2500);
  }
  detecting = false;
}

app.post("/api/browser/launch", async (req, res) => {
  try {
    if (page && !page.isClosed()) {
      return res.json({ ok: true });
    }
    if (!context) {
      context = await chromium.launchPersistentContext(SESSION_DIR, {
        headless: false,
        viewport: { width: 1280, height: 900 },
      });
    }
    page = await context.newPage();
    detectedUsername = null;
    await page.goto("https://www.tiktok.com/");
    status("menunggu-login");
    log("Browser terbuka. Login di jendela itu, akun akan terdeteksi otomatis.");
    res.json({ ok: true });
    detectAccountLoop();
  } catch (err) {
    log(`Gagal membuka browser: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/browser/close", async (req, res) => {
  try {
    detecting = false;
    stopRequested = true;
    if (context) {
      await context.close();
      context = null;
      page = null;
    }
    detectedUsername = null;
    status("diam");
    log("Browser ditutup.");
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function findFirst(target, texts) {
  for (const t of texts) {
    const loc = target.getByText(t, { exact: false });
    if ((await loc.count()) > 0) return loc.first();
  }
  return null;
}

function randomDelay(min, max) {
  const ms = (min + Math.random() * (max - min)) * 1000;
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runClearanceLoop({ max, delayMin, delayMax }) {
  running = true;
  stopRequested = false;
  clearedCount = 0;
  sessionMax = max;
  status("berjalan");
  progress();

  try {
    const repostsTab = await findFirst(page, ["Reposts", "Postingan ulang"]);
    if (repostsTab) {
      await repostsTab.click();
      log("Tab Reposts dibuka.");
    } else {
      log("Tab Reposts tidak ditemukan otomatis, pastikan sudah berada di tab itu.");
    }
    await randomDelay(1, 2);

    let consecutiveFail = 0;

    while (clearedCount < max && consecutiveFail < 5 && !stopRequested) {
      try {
        const items = page.locator('div[data-e2e="user-post-item"]');
        const count = await items.count();
        if (count === 0) {
          log("Tidak ada repost lagi yang terdeteksi.");
          break;
        }

        await items.first().click();
        await randomDelay(1.5, 3);

        let shareBtn = page.getByLabel("Share", { exact: false });
        if ((await shareBtn.count()) === 0) {
          shareBtn = page.locator('[data-e2e="share-icon"]');
        }
        if ((await shareBtn.count()) === 0) {
          log("Ikon share tidak ditemukan, item dilewati.");
          consecutiveFail += 1;
          await page.keyboard.press("Escape");
          await randomDelay(delayMin, delayMax);
          continue;
        }
        await shareBtn.first().click();
        await randomDelay(1, 2);

        const removeBtn = await findFirst(page, ["Remove repost", "Hapus postingan ulang"]);
        if (removeBtn) {
          await removeBtn.click();
          await randomDelay(0.5, 1.5);

          const confirmBtn = await findFirst(page, ["Remove", "Hapus"]);
          if (confirmBtn) await confirmBtn.click();

          clearedCount += 1;
          consecutiveFail = 0;
          log(`Repost #${clearedCount} dihapus.`);
          progress();
        } else {
          log("Tombol hapus repost tidak ditemukan, item dilewati.");
          consecutiveFail += 1;
        }

        await page.keyboard.press("Escape");
        await randomDelay(delayMin, delayMax);
      } catch (err) {
        log(`Galat pada satu item: ${err.message}`);
        consecutiveFail += 1;
        await page.keyboard.press("Escape").catch(() => {});
        await randomDelay(delayMin, delayMax);
      }
    }

    if (stopRequested) {
      log("Proses dihentikan atas permintaan.");
      status("berhenti");
    } else if (clearedCount >= max) {
      log(`Batas aman sesi ini tercapai (${max}). Jalankan lagi nanti untuk lanjut.`);
      status("selesai-batas");
    } else {
      log("Tidak ada lagi repost yang bisa dihapus.");
      status("selesai-bersih");
    }
  } catch (err) {
    log(`Proses berhenti karena galat: ${err.message}`);
    status("galat");
  } finally {
    running = false;
  }
}

app.post("/api/process/start", async (req, res) => {
  if (!page) return res.status(400).json({ error: "Browser belum dibuka" });
  if (!detectedUsername) return res.status(400).json({ error: "Akun belum terdeteksi, selesaikan login dulu" });
  if (running) return res.status(400).json({ error: "Proses sedang berjalan" });

  const { max = 80, delayMin = 4, delayMax = 9 } = req.body;
  res.json({ ok: true });
  runClearanceLoop({ max, delayMin, delayMax });
});

app.post("/api/process/stop", (req, res) => {
  stopRequested = true;
  res.json({ ok: true });
});

app.get("/api/state", (req, res) => {
  res.json({
    running,
    cleared: clearedCount,
    max: sessionMax,
    browserOpen: !!page,
    username: detectedUsername,
  });
});

app.listen(PORT, () => {
  console.log(`Panel kendali aktif di http://localhost:${PORT}`);
});