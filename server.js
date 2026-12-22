const express = require("express");
const session = require("express-session");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;
const REQUIRED = ["ADMIN_PASSWORD", "SESSION_SECRET", "GITHUB_TOKEN", "GITHUB_OWNER", "GITHUB_REPO"];
const missing = REQUIRED.filter(k => !process.env[k]);
if (missing.length) {
  console.error("Missing environment variables:", missing.join(", "));
  process.exit(1);
}

const GH_OWNER = process.env.GITHUB_OWNER;
const GH_REPO = process.env.GITHUB_REPO;
const GH_API = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}`;

app.use(express.json({ limit: "1mb" }));
app.use(session({
  name: "yuragames.sid",
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 8 * 60 * 60 * 1000
  }
}));
app.use(express.static(path.join(__dirname, "public")));

const uploadDir = path.join(__dirname, "uploads");
fs.mkdirSync(uploadDir, { recursive: true });
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, _file, cb) => cb(null, crypto.randomUUID() + ".apk")
});
const upload = multer({
  storage,
  limits: { fileSize: 1024 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (path.extname(file.originalname).toLowerCase() !== ".apk") {
      return cb(new Error("Разрешены только APK-файлы."));
    }
    cb(null, true);
  }
});

const isAdmin = (req, res, next) => req.session?.admin
  ? next()
  : res.status(401).json({ error: "Требуется вход администратора." });

async function gh(pathPart, options = {}) {
  const response = await fetch(`https://api.github.com${pathPart}`, {
    ...options,
    headers: {
      "Accept": "application/vnd.github+json",
      "Authorization": `Bearer ${process.env.GITHUB_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.headers || {})
    }
  });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data?.message || `GitHub API error ${response.status}`;
    throw new Error(message);
  }
  return data;
}

async function getReleases() {
  return gh(`/repos/${GH_OWNER}/${GH_REPO}/releases?per_page=100`);
}
function toGame(release) {
  let meta = {};
  try { meta = JSON.parse(release.body || "{}"); } catch {}
  const apk = (release.assets || []).find(a => a.name.toLowerCase().endsWith(".apk"));
  if (!apk) return null;
  return {
    id: String(release.id),
    title: meta.title || release.name || "Игра",
    version: meta.version || "",
    description: meta.description || "",
    updatedAt: release.published_at || release.created_at,
    downloadUrl: `/download/${release.id}`
  };
}

app.get("/api/games", async (_req, res) => {
  try {
    const releases = await getReleases();
    res.json(releases.map(toGame).filter(Boolean));
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: "Не удалось получить список игр из GitHub." });
  }
});

app.post("/api/admin/login", (req, res) => {
  const password = String(req.body.password || "");
  if (password.length > 300 || password !== process.env.ADMIN_PASSWORD) {
    return res.status(401).json({ error: "Неверный пароль." });
  }
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "Не удалось создать сессию." });
    req.session.admin = true;
    res.json({ ok: true });
  });
});
app.post("/api/admin/logout", isAdmin, (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});
app.get("/api/admin/status", (req, res) => res.json({ admin: !!req.session?.admin }));

app.post("/api/admin/games", isAdmin, upload.single("apk"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Выбери APK-файл." });
  const title = String(req.body.title || "").trim().slice(0, 80);
  const version = String(req.body.version || "").trim().slice(0, 40);
  const description = String(req.body.description || "").trim().slice(0, 2000);
  if (!title || !version) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: "Название и версия обязательны." });
  }

  let release;
  try {
    const tag = `game-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    release = await gh(`/repos/${GH_OWNER}/${GH_REPO}/releases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tag_name: tag,
        name: `${title} v${version}`,
        body: JSON.stringify({ title, version, description }),
        draft: false,
        prerelease: false
      })
    });

    const safeName = `${title.replace(/[^a-zA-Z0-9А-Яа-я_-]/g, "_")}_v${version.replace(/[^a-zA-Z0-9._-]/g, "_")}.apk`;
    const binary = fs.readFileSync(req.file.path);
    const uploadUrl = `https://uploads.github.com/repos/${GH_OWNER}/${GH_REPO}/releases/${release.id}/assets?name=${encodeURIComponent(safeName)}`;
    const uploadResponse = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        "Accept": "application/vnd.github+json",
        "Authorization": `Bearer ${process.env.GITHUB_TOKEN}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/vnd.android.package-archive",
        "Content-Length": String(binary.length)
      },
      body: binary
    });
    const uploaded = await uploadResponse.json().catch(() => ({}));
    if (!uploadResponse.ok) throw new Error(uploaded.message || "Не удалось загрузить APK в GitHub Releases.");
    res.json({ ok: true, game: toGame({ ...release, assets: [uploaded] }) });
  } catch (err) {
    if (release?.id) {
      try { await gh(`/repos/${GH_OWNER}/${GH_REPO}/releases/${release.id}`, { method: "DELETE" }); } catch {}
    }
    console.error(err);
    res.status(502).json({ error: err.message || "Ошибка публикации игры." });
  } finally {
    try { fs.unlinkSync(req.file.path); } catch {}
  }
});

app.delete("/api/admin/games/:id", isAdmin, async (req, res) => {
  try {
    await gh(`/repos/${GH_OWNER}/${GH_REPO}/releases/${encodeURIComponent(req.params.id)}`, { method: "DELETE" });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message || "Не удалось удалить релиз." });
  }
});

app.get("/download/:id", async (req, res) => {
  try {
    const release = await gh(`/repos/${GH_OWNER}/${GH_REPO}/releases/${encodeURIComponent(req.params.id)}`);
    const apk = (release.assets || []).find(a => a.name.toLowerCase().endsWith(".apk"));
    if (!apk) return res.status(404).send("APK не найден.");
    res.redirect(302, apk.browser_download_url);
  } catch {
    res.status(404).send("Файл не найден или пока недоступен.");
  }
});

app.use((err, _req, res, _next) => {
  console.error(err.message);
  res.status(400).json({ error: err.message || "Ошибка запроса." });
});

app.listen(PORT, () => console.log(`Yura Games запущен на порту ${PORT}`));
