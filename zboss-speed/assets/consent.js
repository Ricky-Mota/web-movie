// Naître à Kinshasa : bandeau de consentement pour la mesure d'audience (audit 2026-12-27).
// Rien n'est mesuré avant un « Accepter ». Le choix est gardé 6 mois dans ce navigateur, et peut être changé
// à tout moment avec un lien qui porte l'attribut data-consent-open (pied de page).
// Outils : Cloudflare Web Analytics (sans cookie) et le compteur anonyme de pages vues du jeu (/api/vue). Il ne se charge que si window.ZBOSS_ANALYTICS_TOKEN est rempli (config.js).
(function () {
  const KEY = "naitre_consent", SIX_MONTHS = 182 * 864e5;
  const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && Date.now() - v.le < SIX_MONTHS ? v : null; } catch (e) { return null; } };
  const save = ok => { try { localStorage.setItem(KEY, JSON.stringify({ mesure: !!ok, le: Date.now() })); } catch (e) { } };
  // compteur de pages vues du jeu (tableau de bord de l'admin) : anonyme, une ligne par jour et par page, seulement après « Accepter »
  let counted = false;
  function count() {
    const api = (window.TWO_LIFE_API || "").replace(/\/$/, ""), f = location.pathname.split("/").pop() || "index.html";
    const page = { "index.html": "accueil", "": "accueil", "jouer.html": "jouer", "vie.html": "vie", "celebrites.html": "accueil" }[f];
    if (counted || !api || !page) return; counted = true;
    fetch(api + "/api/vue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ page }), keepalive: true }).catch(() => { });
  }
  function load() {
    count();
    const token = window.ZBOSS_ANALYTICS_TOKEN;
    if (!token || document.getElementById("cf-beacon")) return;
    const s = document.createElement("script");
    s.id = "cf-beacon"; s.defer = true; s.src = "https://static.cloudflareinsights.com/beacon.min.js";
    s.setAttribute("data-cf-beacon", JSON.stringify({ token }));
    document.head.appendChild(s);
  }
  function banner() {
    if (document.getElementById("consent")) return;
    const b = document.createElement("div");
    b.id = "consent"; b.setAttribute("role", "dialog"); b.setAttribute("aria-live", "polite"); b.setAttribute("aria-label", "Mesure d'audience");
    b.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);bottom:calc(12px + env(safe-area-inset-bottom));z-index:9999;width:min(560px,calc(100% - 24px));box-sizing:border-box;background:#12151f;color:#eef1f7;border:1px solid #ff5a1f;border-radius:14px;padding:14px 16px;font:14px/1.45 Inter,system-ui,sans-serif;box-shadow:0 14px 40px rgba(0,0,0,.5)";
    b.innerHTML = '<p style="margin:0 0 10px">On aimerait compter les visites (pages vues, pays, type d\'appareil) pour améliorer le jeu. <b>Aucun cookie publicitaire, aucune revente.</b> Tu peux refuser sans rien perdre. <a href="confidentialite.html" style="color:#ffb37a">En savoir plus</a></p>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">'
      + '<button type="button" data-c="0" style="flex:1 1 140px;min-height:44px;border-radius:10px;border:1px solid #3a4258;background:transparent;color:#eef1f7;font:600 14px Inter,system-ui,sans-serif;cursor:pointer">Refuser</button>'
      + '<button type="button" data-c="1" style="flex:1 1 140px;min-height:44px;border-radius:10px;border:0;background:#ff5a1f;color:#160800;font:700 14px Inter,system-ui,sans-serif;cursor:pointer">Accepter</button></div>';
    b.addEventListener("click", e => { const t = e.target.closest("[data-c]"); if (!t) return; const ok = t.dataset.c === "1"; save(ok); b.remove(); if (ok) load(); });
    document.body.appendChild(b);
  }
  document.addEventListener("click", e => { const a = e.target.closest && e.target.closest("[data-consent-open]"); if (!a) return; e.preventDefault(); banner(); });
  const start = () => { const c = read(); if (!c) banner(); else if (c.mesure) load(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
  window.NaitreConsent = { open: banner, state: read };
})();
