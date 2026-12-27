// Zboss-speed — configuration
// Laisse ces deux valeurs vides pour le « mode démo » : les inscriptions sont
// alors gardées dans le navigateur (pratique pour tester, pas pour la production).
// Pour la production, colle ici l'URL et la clé publique (publishable / anon) de
// ton projet Supabase. Ces deux valeurs sont faites pour être publiques : la
// sécurité vient des règles RLS de supabase/schema.sql.
window.ZBOSS_CONFIG = {
  SUPABASE_URL: "",        // ex. "https://abcd1234.supabase.co"
  SUPABASE_ANON_KEY: "",   // ex. "sb_publishable_..." ou la clé "anon"
};

// 2 Life — adresse du serveur du jeu (Cloudflare Worker, voir server/wrangler.toml).
// Vide = mode démo : la vie du personnage est simulée dans le navigateur.
window.TWO_LIFE_API = "";

// Mesure d'audience Cloudflare Web Analytics (sans cookie), chargée seulement après « Accepter » dans le bandeau.
// Colle ici le jeton du site (tableau de bord Cloudflare > Web Analytics). Vide = aucune mesure.
window.ZBOSS_ANALYTICS_TOKEN = "";   // ex. "https://two-life-api.<ton-compte>.workers.dev"
