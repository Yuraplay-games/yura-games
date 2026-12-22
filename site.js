const list = document.querySelector("#games-list");
const count = document.querySelector("#game-count");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
async function loadGames() {
  try {
    const res = await fetch("/api/games");
    const games = await res.json();
    count.textContent = `${games.length} ${games.length === 1 ? "игра" : "игр"}`;
    if (!games.length) {
      list.innerHTML = '<div class="empty">Пока здесь нет опубликованных игр. Первая игра скоро появится.</div>';
      return;
    }
    list.innerHTML = games.map(g => `
      <article class="game-card">
        <div class="game-art"><span>YG</span><small>YURA PLAY</small></div>
        <div class="game-info"><div class="game-tag">ANDROID · APK</div>
          <h3>${esc(g.title)}</h3><p>${esc(g.description || "Описание скоро появится.")}</p>
          <div class="game-meta">Версия ${esc(g.version)} · Обновлено ${new Date(g.updatedAt).toLocaleDateString("ru-RU")}</div>
          <a class="primary download" href="${esc(g.downloadUrl)}">Скачать APK <span>↓</span></a>
        </div>
      </article>`).join("");
  } catch {
    list.innerHTML = '<div class="empty">Не удалось загрузить каталог. Попробуй обновить страницу.</div>';
    count.textContent = "—";
  }
}
loadGames();