const $ = s => document.querySelector(s);
const loginPanel = $("#login-panel"), uploadPanel = $("#upload-panel"), message = $("#message");
function say(text, bad=false) { message.textContent = text; message.className = "message" + (bad ? " error" : ""); }
async function api(url, options={}) {
  const r = await fetch(url, options);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "Ошибка запроса.");
  return data;
}
async function refresh() {
  const status = await api("/api/admin/status");
  loginPanel.hidden = status.admin;
  uploadPanel.hidden = !status.admin;
  if (status.admin) loadAdminGames();
}
$("#login-form").addEventListener("submit", async e => {
  e.preventDefault(); say("Проверяем пароль…");
  try {
    await api("/api/admin/login", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({password:new FormData(e.target).get("password")}) });
    e.target.reset(); say("Вход выполнен."); await refresh();
  } catch(err) { say(err.message, true); }
});
$("#upload-form").addEventListener("submit", async e => {
  e.preventDefault(); const button = e.target.querySelector("button[type=submit]");
  button.disabled = true; say("Загружаем файл. Не закрывай страницу…");
  try {
    await api("/api/admin/games", { method:"POST", body:new FormData(e.target) });
    say("Игра опубликована. Она уже доступна посетителям сайта.");
    e.target.querySelector('[name="apk"]').value = "";
    await loadAdminGames();
  } catch(err) { say(err.message, true); }
  finally { button.disabled = false; }
});
$("#logout").addEventListener("click", async () => {
  try { await api("/api/admin/logout", {method:"POST"}); say("Вы вышли из панели."); await refresh(); }
  catch(err) { say(err.message, true); }
});
async function loadAdminGames() {
  const games = await api("/api/games");
  $("#admin-games").innerHTML = games.length ? games.map(g => `
    <div class="admin-game"><div><strong>${safe(g.title)}</strong><small>Версия ${safe(g.version)}</small></div>
    <button class="danger" data-id="${safe(g.id)}">Удалить</button></div>`).join("") : '<p class="muted">Пока нет опубликованных игр.</p>';
  $("#admin-games").querySelectorAll("button").forEach(b => b.addEventListener("click", async () => {
    if (!confirm("Удалить игру и её APK-файл?")) return;
    try { await api("/api/admin/games/"+encodeURIComponent(b.dataset.id), {method:"DELETE"}); say("Игра удалена."); await loadAdminGames(); }
    catch(err) { say(err.message, true); }
  }));
}
function safe(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c])); }
refresh().catch(err => say(err.message, true));