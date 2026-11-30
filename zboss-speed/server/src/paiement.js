// Naître à Kinshasa : passerelle de paiement (dépôts et retraits en argent réel).
//
// Agrégateur choisi (30/11) : pawaPay, pour la RDC : M-Pesa (Vodacom), Orange Money et Airtel Money.
// Les cartes Visa / Mastercard ne passent pas par pawaPay : il faudra un second prestataire pour elles.
// Tant que REAL_MONEY est faux (life.js), le guichet reste en simulation et ce fichier n'est pas appelé.
// Le jour où les autorisations sont obtenues :
//   1. ouvrir un compte marchand pawaPay (dossier société + KYC) et tester d'abord sur le bac à sable ;
//   2. dans Cloudflare : PAY_PROVIDER = "pawapay" (variable), PAY_API_URL = https://api.sandbox.pawapay.io
//      puis https://api.pawapay.io (variable), PAY_API_KEY (secret : jeton d'API pawaPay) ;
//   3. dans le tableau de bord pawaPay, mettre l'adresse de rappel des dépôts ET des retraits :
//      https://<site>/api/paiement/notification ;
//   4. passer REAL_MONEY à true.
// Sécurité : on ne croit jamais le contenu d'un rappel. On redemande le statut à pawaPay avec notre clé
// avant de créditer quoi que ce soit.

const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");

// ---- pawaPay
const PAWA_CORRESPONDENT = { mpesa: "VODACOM_MPESA_COD", orange: "ORANGE_COD", airtel: "AIRTEL_COD" };
// numéro au format international sans « + » : 0812345678 → 243812345678
export function msisdn(t) {
  let d = String(t || "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = "243" + d.slice(1);
  if (d.length === 9) d = "243" + d;
  return /^243\d{9}$/.test(d) ? d : null;
}
function pawaBody(kind, o) {
  const corr = PAWA_CORRESPONDENT[o.moyen], phone = msisdn(o.telephone);
  if (!corr) throw new Error(o.moyen === "carte" ? "La carte bancaire n'est pas encore disponible : utilise M-Pesa, Orange Money ou Airtel Money." : "Moyen de paiement non pris en charge.");
  if (!phone) throw new Error("Numéro de téléphone invalide (exemple : 0812345678).");
  const party = { type: "MSISDN", address: { value: phone } };
  return { [kind === "deposit" ? "depositId" : "payoutId"]: o.ref, amount: (Math.round(o.usd * 100) / 100).toFixed(2).replace(/\.00$/, ""), currency: "USD",
    correspondent: corr, [kind === "deposit" ? "payer" : "recipient"]: party, customerTimestamp: new Date().toISOString(),
    statementDescription: kind === "deposit" ? "Depot Naitre a Kin" : "Retrait Naitre Kin" };
}
const PAWA_STATUS = s => ({ COMPLETED: "paye", FAILED: "echoue", REJECTED: "echoue", CANCELLED: "echoue" })[String(s || "").toUpperCase()] || "en_attente";

export function payConfigured(env) {
  if (env.PAY_PROVIDER === "pawapay") return !!env.PAY_API_KEY;
  return env.PAY_PROVIDER === "agregateur" && !!env.PAY_API_URL && !!env.PAY_API_KEY && !!env.PAY_WEBHOOK_SECRET;
}
const apiBase = env => (env.PAY_API_URL || (env.PAY_PROVIDER === "pawapay" ? "https://api.sandbox.pawapay.io" : "")).replace(/\/$/, "");
async function req(env, method, path, body) {
  const r = await fetch(apiBase(env) + path, {
    method, headers: { "content-type": "application/json", authorization: `Bearer ${env.PAY_API_KEY}` }, body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data && (data.errorMessage || data.message)) || `Passerelle de paiement indisponible (${r.status}).`);
  return data;
}

// dépôt : mobile money = demande de validation sur le téléphone (code secret) ; autre agrégateur = page de paiement possible
export async function startDeposit(env, o) {
  if (env.PAY_PROVIDER === "pawapay") {
    const d = await req(env, "POST", "/deposits", pawaBody("deposit", o));
    if (d.status === "REJECTED") throw new Error("Paiement refusé par l'opérateur" + (d.rejectionReason && d.rejectionReason.rejectionMessage ? " : " + d.rejectionReason.rejectionMessage : "."));
    return { redirect: null, providerRef: d.depositId || o.ref, message: "Valide le paiement sur ton téléphone (code secret mobile money)." };
  }
  const d = await req(env, "POST", "/collect", { reference: o.ref, amount: o.usd, currency: "USD", channel: o.moyen, phone: o.telephone || undefined, description: "Dépôt Naître à Kinshasa", callback_url: o.notifyUrl, return_url: o.returnUrl });
  return { redirect: d.redirect_url || d.payment_url || null, providerRef: d.transaction_id || d.id || null,
    message: d.redirect_url || d.payment_url ? "Termine le paiement sur la page sécurisée." : "Valide le paiement sur ton téléphone (code secret mobile money)." };
}
export async function startPayout(env, o) {
  if (env.PAY_PROVIDER === "pawapay") {
    const d = await req(env, "POST", "/payouts", pawaBody("payout", o));
    if (d.status === "REJECTED") throw new Error("Retrait refusé par l'opérateur.");
    return { providerRef: d.payoutId || o.ref };
  }
  const d = await req(env, "POST", "/payout", { reference: o.ref, amount: o.usd, currency: "USD", channel: o.moyen, phone: o.telephone || undefined, description: "Retrait Naître à Kinshasa", callback_url: o.notifyUrl });
  return { providerRef: d.transaction_id || d.id || null };
}

// rappel reçu : { ref, amount, status: "paye" | "echoue" | "en_attente" } ou null si invalide
export async function readNotice(env, request) {
  const raw = await request.text();
  if (env.PAY_PROVIDER === "pawapay") {
    let b; try { b = JSON.parse(raw); } catch { return null; }
    const isDep = !!b.depositId, id = String(b.depositId || b.payoutId || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    // on ne croit pas le rappel : on redemande le statut à pawaPay
    const got = await req(env, "GET", (isDep ? "/deposits/" : "/payouts/") + id);
    const x = Array.isArray(got) ? got[0] : got && got.data ? got.data : got;
    if (!x) return null;
    return { ref: id, amount: Number(x.depositedAmount ?? x.requestedAmount ?? x.amount), status: PAWA_STATUS(x.status) };
  }
  // autre agrégateur : en-tête X-Signature = HMAC-SHA256 du corps brut avec PAY_WEBHOOK_SECRET (hexadécimal)
  const sig = (request.headers.get("x-signature") || "").toLowerCase().replace(/^sha256=/, "");
  const key = await crypto.subtle.importKey("raw", enc.encode(env.PAY_WEBHOOK_SECRET || ""), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const good = hex(await crypto.subtle.sign("HMAC", key, enc.encode(raw)));
  if (!sig || sig.length !== good.length) return null;
  let diff = 0; for (let i = 0; i < good.length; i++) diff |= good.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff) return null;
  try {
    const b = JSON.parse(raw), st = String(b.status || b.statut || "").toLowerCase();
    return { ref: String(b.reference || b.ref || ""), amount: Number(b.amount ?? b.montant), status: ["success", "successful", "paid", "completed", "ok"].includes(st) ? "paye" : ["failed", "failure", "cancelled", "canceled", "rejected", "expired"].includes(st) ? "echoue" : "en_attente" };
  } catch { return null; }
}
