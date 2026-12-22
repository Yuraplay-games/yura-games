const express = require("express");
const session = require("express-session");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;

if (!ADMIN_PASSWORD || !SESSION_SECRET) {
  console.error("Set ADMIN_PASSWORD and SESSION_SECRET environment variables.");
  process.exit(1);
}

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const UPLOAD_DIR = path.join(ROOT, "uploads");
const META_FILE = path.join(DATA_DIR, "games.json");
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
if (!fs.existsSync(META_FILE)) fs.writeFileSync(META_FILE, "[]");

app.use(express.json({ limit: "1mb" }));
app.use(session({
  name: "yuragames.sid",
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 8 * 60 * 60 * 1000 }
}));

const readGames = () => JSON.parse(fs.readFileSync(META_FILE, "utf8"));
const writeGames = games => fs.writeFileSync(META_FILE, JSON.stringify(games, null, 2));
const isAdmin = (req, res, next) => req.session && req.session.admin
  ? next()
  : res.status(401).json({ error: "Требуется вход администратора." });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, crypto.randomUUID() + ext);
  }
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

app.use(express.static(path.join(ROOT, "public")));
app.get("/api/games", (_req, res) => {
  res.json(readGames().map(({ id, title, version, description, updatedAt, filename }) => ({
    id, title, version, description, updatedAt, downloadUrl: `/download/${encodeURIComponent(id)}`
  })));
});

app.post("/api/admin/login", (req, res) => {
  const password = String(req.body.password || "");
  if (password.length > 300 || password !== ADMIN_PASSWORD) {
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
app.get("/api/admin/status", (req, res) => res.json({ admin: !!(req.session && req.session.admin) }));

app.post("/api/admin/games", isAdmin, upload.single("apk"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Выбери APK-файл." });
  const title = String(req.body.title || "").trim().slice(0, 80);
  const version = String(req.body.version || "").trim().slice(0, 40);
  const description = String(req.body.description || "").trim().slice(0, 2000);
  if (!title || !version) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: "Название и версия обязательны." });
  }
  const games = readGames();
  const game = {
    id: crypto.randomUUID(),
    title, version, description,
    filename: req.file.filename,
    originalName: path.basename(req.file.originalname),
    updatedAt: new Date().toISOString()
  };
  games.unshift(game);
  writeGames(games);
  res.json({ ok: true, game });
});

app.delete("/api/admin/games/:id", isAdmin, (req, res) => {
  const games = readGames();
  const game = games.find(g => g.id === req.params.id);
  if (!game) return res.status(404).json({ error: "Игра не найдена." });
  const filePath = path.join(UPLOAD_DIR, path.basename(game.filename));
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  writeGames(games.filter(g => g.id !== game.id));
  res.json({ ok: true });
});

app.get("/download/:id", (req, res) => {
  const game = readGames().find(g => g.id === req.params.id);
  if (!game) return res.status(404).send("Файл не найден.");
  const filePath = path.join(UPLOAD_DIR, path.basename(game.filename));
  if (!fs.existsSync(filePath)) return res.status(404).send("Файл пока недоступен.");
  res.download(filePath, `${game.title.replace(/[^a-zA-Z0-9А-Яа-я_-]/g, "_")}_v${game.version}.apk`);
});

app.use((err, _req, res, _next) => {
  console.error(err.message);
  res.status(400).json({ error: err.message || "Ошибка запроса." });
});

app.listen(PORT, () => console.log(`Yura Games запущен: http://localhost:${PORT}`));
