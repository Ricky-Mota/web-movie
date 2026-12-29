// Naître à Kinshasa : règles de vie partagées par le serveur (Cloudflare Worker) et l'écran du joueur.
// Aucune dépendance, aucun accès réseau : uniquement des calculs.

// ---------------------------------------------------------------- le temps
// Enfance (0 à 18 ans) en environ 6 mois réels, puis vie adulte lente :
// on devient vieux (65 ans) après environ 10 ans de jeu réel.
import { PNJ_FORGE } from "./pnj-forge.js";
export const DAY = 864e5;
export const CHILD_YEARS = 18;
export const CHILD_REAL_DAYS = 182;
export const ADULT_YEARS_PER_REAL_DAY = 4.7 / 365; // 18 -> 65 ans en environ 10 ans réels

export function ageYears(bornAt, now = Date.now()) {
  const days = Math.max(0, (now - bornAt) / DAY);
  if (days <= CHILD_REAL_DAYS) return days / CHILD_REAL_DAYS * CHILD_YEARS;
  return CHILD_YEARS + (days - CHILD_REAL_DAYS) * ADULT_YEARS_PER_REAL_DAY;
}

// durée réelle (ms) avant d'atteindre un âge donné
export function realMsUntil(bornAt, years, now = Date.now()) {
  const d = years <= CHILD_YEARS ? years / CHILD_YEARS * CHILD_REAL_DAYS : CHILD_REAL_DAYS + (years - CHILD_YEARS) / ADULT_YEARS_PER_REAL_DAY;
  return Math.max(0, bornAt + d * DAY - now);
}

export const STAGES = [
  { id: "bebe", label: "Bébé", from: 0 },
  { id: "enfant", label: "Enfant", from: 3 },
  { id: "ado", label: "Adolescent", from: 12 },
  { id: "adulte", label: "Adulte", from: 18 },
  { id: "senior", label: "Senior", from: 65 },
];
export function stageOf(age) {
  let s = STAGES[0];
  for (const x of STAGES) if (age >= x.from) s = x;
  return s;
}

// ---------------------------------------------------------------- talents cachés
export const TALENTS = [
  { id: "soin", label: "Soin", hint: "a des gestes doux et précis" },
  { id: "commerce", label: "Commerce", hint: "sait déjà négocier" },
  { id: "sport", label: "Sport", hint: "court plus vite que les autres" },
  { id: "art", label: "Art", hint: "invente des chansons et des dessins" },
  { id: "technique", label: "Technique", hint: "démonte et répare les objets" },
  { id: "etudes", label: "Études", hint: "apprend à lire très vite" },
  { id: "parole", label: "Parole", hint: "convainc tout le monde autour de lui" },
  { id: "cuisine", label: "Cuisine", hint: "goûte et mélange les saveurs" },
];
export const TALENT_BONUS = 0.3; // +30 % dans le domaine une fois découvert

// activités que les parents proposent ; chacune révèle un talent
export const ACTIVITIES = [
  // bébé (dès la naissance)
  { id: "cubes", label: "Empiler des cubes", talent: "technique", minAge: 0, energy: 10 },
  { id: "comptines", label: "Chanter des comptines", talent: "art", minAge: 0, energy: 8 },
  { id: "histoires", label: "Écouter des histoires", talent: "etudes", minAge: 0, energy: 6 },
  { id: "ramper", label: "Ramper et attraper la balle", talent: "sport", minAge: 0, energy: 12 },
  // enfant
  { id: "ballon", label: "Jouer au ballon", talent: "sport", minAge: 3, energy: 18 },
  { id: "dessin", label: "Dessiner et chanter", talent: "art", minAge: 2, energy: 8 },
  { id: "lecture", label: "Lire des histoires", talent: "etudes", minAge: 3, energy: 6 },
  { id: "marche", label: "Aider au marché", talent: "commerce", minAge: 6, energy: 12 },
  { id: "bricolage", label: "Bricoler avec un oncle", talent: "technique", minAge: 6, energy: 12 },
  { id: "infirmerie", label: "Soigner une poupée, aider grand-mère", talent: "soin", minAge: 3, energy: 6 },
  { id: "debat", label: "Raconter devant la famille", talent: "parole", minAge: 5, energy: 8 },
  { id: "cuisine", label: "Aider à la cuisine", talent: "cuisine", minAge: 5, energy: 8 },
];

// générateur pseudo-aléatoire reproductible (graine numérique)
export function rng(seed) {
  let h = seed >>> 0 || 1;
  return () => ((h = (Math.imul(h ^ (h >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296);
}

export function drawTalents(r) {
  const pool = TALENTS.slice();
  const n = r() < 0.35 ? 2 : 1;
  const out = [];
  for (let i = 0; i < n; i++) {
    const k = Math.floor(r() * pool.length);
    out.push({ talent: pool.splice(k, 1)[0].id, level: 1 + Math.floor(r() * 3) });
  }
  return out;
}

// Une activité : renvoie l'effet et, parfois, la découverte d'un talent.
// talents = [{talent, level, discovered}]
export function doActivity(act, talents, age, r) {
  if (age < act.minAge) return { ok: false, message: "Trop petit pour cette activité." };
  const t = talents.find(x => x.talent === act.talent);
  if (!t) return { ok: true, score: 40 + Math.floor(r() * 25), message: "Une activité sympathique, sans plus." };
  const score = 70 + t.level * 8 + Math.floor(r() * 10);
  if (t.discovered) return { ok: true, score: Math.min(100, Math.round(score * (1 + TALENT_BONUS))), message: "Son talent fait la différence." };
  const chance = 0.25 + t.level * 0.1;
  if (r() < chance) return { ok: true, score, discovered: t.talent, message: "Talent découvert !" };
  const info = TALENTS.find(x => x.id === t.talent);
  return { ok: true, score, hint: t.talent, message: "Indice : l'enfant " + info.hint + "." };
}

// ---------------------------------------------------------------- besoins
// valeurs 0..100, recalculées à la demande depuis la dernière mise à jour
export function needsAt(c, now = Date.now()) {
  if (CLOCK.pause) now = c.updatedAt;   // avant le lancement, le temps est arrêté : rien ne baisse
  const h = Math.max(0, (now - c.updatedAt) / 36e5);
  const hunger = Math.max(0, c.hunger - h * 4 * SET.faim); // la faim baisse de 4 points par heure réelle (réglable par l'admin)
  const energy = Math.min(100, c.energy + h * 12);       // l'énergie remonte au repos
  const happy = Math.max(0, Math.min(100, c.happiness - h * 1.5 + (hunger > 50 ? 0 : -h * 2)));
  const health = Math.max(0, Math.min(100, c.health - (hunger < 15 ? h * 3 : 0)));
  return { hunger, energy, happiness: happy, health };
}

// ---------------------------------------------------------------- identité
export const FIRST_NAMES = {};
const FIRST_M = ["Junior", "Patient", "Glody", "Merveil", "Exaucé", "Christian", "Dieumerci", "Bienvenu", "Héritier", "Josué", "Fiston", "Trésor"];
const FIRST_F = ["Grâce", "Merveille", "Divine", "Plamedie", "Exaucée", "Gloria", "Ornella", "Bénédicte", "Naomie", "Rachel", "Dorcas", "Prisca"];
const LAST = ["Mbuyi", "Kabeya", "Ilunga", "Lukusa", "Mukendi", "Tshibangu", "Kasongo", "Nzuzi", "Makiese", "Lutumba", "Mbala", "Kalala", "Mputu", "Kanku"];
FIRST_NAMES.M = FIRST_M; FIRST_NAMES.F = FIRST_F;
// toutes les communes de la ville-province de Kinshasa (+ Matonge, quartier célèbre de Kalamu) : voir COMMUNES plus bas
const QUARTIERS = () => COMMUNES.map(c => c.nom);

export function newIdentity(r, sex) {
  const s = sex || (r() < 0.5 ? "F" : "M");
  const pick = a => a[Math.floor(r() * a.length)];
  const last = pick(LAST);
  return {
    sex: s,
    firstName: pick(s === "F" ? FIRST_F : FIRST_M),
    lastName: last,
    quartier: pick(QUARTIERS()),
    mother: pick(FIRST_F) + " " + last,
    father: pick(FIRST_M) + " " + last,
    look: Math.floor(r() * 1e6),
  };
}

// Naissance (parcours normal) : 5 $ payés une seule fois à l'inscription (grille validée par Ricky le 28/12).
// 2 $ restent à l'administrateur pour faire vivre le jeu ; les 3 $ restants (15 e-makuta) sont confiés au personnage
// (à ses parents s'il naît bébé).
export const BIRTH_USD = 5, ADMIN_FEE_USD = 2;
export const BIRTH_GIFT = (BIRTH_USD - ADMIN_FEE_USD) * 100; // makuta (100 par $) : 300 makuta = 15 e-makuta
// pass énergie (28/12) : 2 $ pour 30 jours. L'énergie remonte deux fois plus vite et ne descend jamais sous 20 %.
// Obligatoire (décision de Ricky, 28/12) : le premier mois est compris dans l'entrée ; ensuite, sans pass, le personnage est bloqué.
// 29/12 : tutoriel des 5 premières minutes (comptes de moins de 14 jours). Récompense sans argent réel : réputation et énergie (un cadeau n'est jamais retirable, feuille de route du 28/12).
export const TUTORIAL = [
  { id: "besoins", icone: "👀", titre: "Regarde ses besoins", texte: "Faim, énergie, bonheur et santé baissent avec le temps. S'ils tombent trop bas, ton personnage souffre.", bouton: "Voir ses besoins", va: "needs" },
  { id: "manger", icone: "🍲", titre: "Nourris-le", texte: "Mange au maquis ou achète à manger au marché. Chaque aliment lui donne une aptitude (écoute, force, esprit) pour la journée : il faut la renouveler chaque jour, alors qu'une formation s'acquiert une fois pour toutes.", bouton: "Manger au maquis", va: "eat" },
  { id: "objectif", icone: "🎯", titre: "Choisis un rêve de vie", texte: "Un objectif donne un sens à sa vie. Chaque objectif atteint rapporte de la réputation, qui l'aide à être embauché.", bouton: "Choisir un objectif", va: "goals" },
  { id: "portefeuille", icone: "👛", titre: "Ouvre son portefeuille", texte: "Son argent en e-makuta et en francs congolais, et l'abonnement mensuel qui le garde en vie. Vivre, c'est dépenser de l'argent que l'on récupère ou non.", bouton: "Voir le portefeuille", va: "wallet" },
  { id: "ville", icone: "🏙️", titre: "Regarde-le vivre à Kinshasa", texte: "Ton personnage se promène dans la ville en 3D, même quand tu n'es pas là.", bouton: "Aller dans la ville", va: "ville" },
];
export const TUTORIAL_SEEN = ["besoins", "portefeuille", "ville"];   // étapes validées en les ouvrant ; les autres par une vraie action
export const TUTORIAL_REWARD = { reputation: 10, energie: 30 };
export const TUTORIAL_DAYS = 14;
export function tutorialView(t = {}, facts = {}, now = Date.now()) {
  let vus = []; try { vus = JSON.parse(t.vus || "[]"); } catch (e) { }
  const etapes = TUTORIAL.map(s => ({ ...s, fait: TUTORIAL_SEEN.includes(s.id) ? vus.includes(s.id) : !!facts[s.id] }));
  const faits = etapes.filter(e => e.fait).length, fini = !!t.fini_le;
  const actif = !fini && !t.passe && !!t.cree_le && now - t.cree_le < TUTORIAL_DAYS * DAY;
  return { etapes, faits, total: etapes.length, fini, actif, pret: !fini && faits === etapes.length, recompense: TUTORIAL_REWARD };
}

// 29/12 : missions du jour (point n° 2 du game design). Chaque jour de Kinshasa, 3 missions tirées pour le personnage
// (graine = personnage + jour, donc les mêmes toute la journée). Elles se valident par de vraies actions réussies.
// Récompenses sans argent réel (feuille de route : un cadeau n'est jamais retirable) : réputation et énergie.
export const MISSIONS = [
  { id: "manger", icone: "🍲", titre: "Mange au maquis", chemins: ["/api/manger"], minAge: 0, va: "eat" },
  { id: "activite", icone: "🎲", titre: "Fais une activité", chemins: ["/api/activite"], minAge: 0, va: "acts" },
  { id: "consigne", icone: "📋", titre: "Donne-lui une consigne du jour", chemins: ["/api/consigne"], minAge: 0, va: "orders" },
  { id: "travail", icone: "🛠️", titre: "Travaille : journée ou petit boulot", chemins: ["/api/travailler", "/api/petitboulot"], minAge: 10, va: "work" },
  { id: "acheter", icone: "🛍️", titre: "Achète quelque chose à la boutique", chemins: ["/api/acheter"], minAge: 10, va: "shop" },
  { id: "voyager", icone: "🚕", titre: "Prends un taxi vers un autre quartier", chemins: ["/api/voyager"], minAge: 14, va: "travel" },
  { id: "banque", icone: "🏦", titre: "Mets de l'argent à la banque", chemins: ["/api/banque/deposer"], minAge: 18, va: "state" },
];
export const MISSIONS_PER_DAY = 3;
export const MISSION_DAY_REWARD = { reputation: 2, energie: 20 };
export const MISSION_WEEK_DAYS = 5;                         // missions finies 5 jours dans la semaine (lundi à dimanche)
export const MISSION_WEEK_REWARD = { reputation: 10, energie: 50 };
export const missionOfPath = path => MISSIONS.filter(m => m.chemins.includes(path)).map(m => m.id);
export const weekKey = jour => { const t = Date.parse(jour + "T00:00:00Z"), dow = (new Date(t).getUTCDay() + 6) % 7; return new Date(t - dow * 864e5).toISOString().slice(0, 10); };
export function dailyMissions(pid, jour, age = 30) {
  let seed = 0; for (const ch of String(pid) + "|" + jour) seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) >>> 0;
  const r = rng(seed), pool = MISSIONS.filter(m => age >= m.minAge);
  for (let i = pool.length - 1; i > 0; i--) { const k = Math.floor(r() * (i + 1)); [pool[i], pool[k]] = [pool[k], pool[i]]; }
  return pool.slice(0, MISSIONS_PER_DAY);
}
// faits : ids des missions réussies aujourd'hui ; recus : clés des récompenses déjà reçues ("j:2026-12-29", "s:2026-12-28")
export function missionsView(pid, age, faits = [], recus = [], now = Date.now()) {
  const jour = dayKey(now), semaine = weekKey(jour);
  const liste = dailyMissions(pid, jour, age).map(m => ({ id: m.id, icone: m.icone, titre: m.titre, va: m.va, fait: faits.includes(m.id) }));
  const nFaits = liste.filter(m => m.fait).length, jourRecu = recus.includes("j:" + jour);
  const joursSemaine = new Set(recus.filter(k => k.startsWith("j:") && weekKey(k.slice(2)) === semaine)).size, semaineRecue = recus.includes("s:" + semaine);
  return { jour, liste, faits: nFaits, total: liste.length, jourPret: nFaits === liste.length && !jourRecu, jourRecu,
    semaine: { debut: semaine, jours: joursSemaine, but: MISSION_WEEK_DAYS, prete: joursSemaine >= MISSION_WEEK_DAYS && !semaineRecue, recue: semaineRecue },
    recompense: MISSION_DAY_REWARD, recompenseSemaine: MISSION_WEEK_REWARD };
}

// 29/12 : centre de formation Zandoboss (feuille de route, sections 4 et 5). Le joueur réel apprend une leçon courte,
// répond de mémoire à un petit quiz, voit la correction tout de suite, puis révise quelques jours plus tard.
// Une leçon réussie s'acquiert une fois pour toutes, mais sa valeur baisse lentement si on ne la révise pas.
// Chaque leçon fait monter la jauge Complicité (0 à 100), qui compte dans la réussite (embauche).
export const ZANDOBOSS_LESSONS = [
  { id: "consigne", num: 1, titre: "Bien donner une consigne", apprend: "Dire quoi faire, quand et pourquoi", effet: "Complicité +10", gratuite: true,
    pages: [
      { titre: "Dis QUOI faire", texte: "Ton personnage ne devine pas. Une consigne claire dit une action précise : « Va travailler » plutôt que « Fais quelque chose »." },
      { titre: "Dis QUAND le faire", texte: "Une bonne consigne dit aussi à quel moment agir : « Mange au maquis quand tu as faim », « Soigne-toi si ta santé baisse »." },
      { titre: "Sache POURQUOI", texte: "Choisis la consigne qui sert ton but du moment. Tu veux payer ton abonnement ? « Épargne à la banque ». Tu cherches un emploi ? « Va travailler dès que possible »." },
      { titre: "Le bon moment : le matin", texte: "Tu peux donner 3 consignes par jour. Donne-les le matin : ton personnage les suit toute la journée, et elles comptent dans ses chances d'être embauché ce jour-là." },
    ],
    quiz: [
      { q: "Une bonne consigne dit…", choix: ["Seulement quoi faire", "Quoi faire, quand et pourquoi", "Rien : le personnage devine"], bonne: 1 },
      { q: "Laquelle est la meilleure consigne ?", choix: ["« Mange au maquis quand j'ai faim »", "« Mange »", "« Fais ce que tu veux »"], bonne: 0 },
      { q: "Combien de consignes peux-tu donner par jour ?", choix: ["1", "10", "3"], bonne: 2 },
      { q: "Quand donner tes consignes pour aider une candidature ?", choix: ["Le soir, après la candidature", "Le matin, avant de postuler", "Ça ne change rien"], bonne: 1 },
    ] },
  { id: "manger", num: 2, titre: "Bien manger pour réussir", apprend: "Choisir le bon plat avant l'effort", effet: "Complicité +10 et aptitudes plus durables", gratuite: true,
    pages: [
      { titre: "Chaque plat donne une aptitude", texte: "Manger ne sert pas qu'à calmer la faim. Chaque plat donne des points d'aptitude : 👂 l'écoute (il suit mieux tes consignes), 💪 la force (il tient mieux au travail) et 🧠 l'esprit (il apprend mieux)." },
      { titre: "Choisis selon l'effort", texte: "Avant une journée de travail, choisis la force : fufu, poisson salé et pondu, ou riz, haricots et sombe. Avant l'école ou une formation, choisis l'esprit : beignets et thé, mangues et bananes. Le poulet mayo et chikwangue donne un peu de tout, mais il coûte plus cher." },
      { titre: "Les aptitudes s'usent", texte: "Une aptitude perd 10 points par jour et ne dépasse jamais 100. C'est comme un téléphone : il faut le recharger chaque jour. Un seul grand repas ne suffit pas pour toute la semaine." },
      { titre: "Mange AVANT l'effort", texte: "Les aptitudes comptent dans ses chances d'être embauché. Fais-le manger le matin, avant de postuler ou de travailler, pas le soir après. Une fois cette leçon acquise, ses aptitudes s'usent moins vite : 7 points par jour au lieu de 10." },
    ],
    quiz: [
      { q: "Quel plat donne le plus de force ?", choix: ["Un sachet d'eau fraîche", "Beignets et thé", "Fufu, poisson salé, pondu"], bonne: 2 },
      { q: "L'aptitude « écoute » sert à…", choix: ["Tenir au travail", "Mieux suivre tes consignes", "Payer moins cher"], bonne: 1 },
      { q: "Si ton personnage ne mange pas, ses aptitudes…", choix: ["Baissent chaque jour", "Restent pour toujours", "Doublent"], bonne: 0 },
      { q: "Quand le faire manger pour l'aider à être embauché ?", choix: ["Le matin, avant de postuler", "Le soir, après la journée", "Une fois par semaine"], bonne: 0 },
    ] },
  { id: "budget", num: 3, titre: "Tenir son budget", apprend: "Dépenses, épargne, réserve du mois", effet: "Complicité +10 et alerte avant le blocage", gratuite: true,
    pages: [
      { titre: "Ce qui sort chaque mois", texte: "Vivre, c'est dépenser. Chaque mois, ton personnage paie son pass mensuel (2 $). Chaque semaine, il paie son loyer s'il loue. Chaque jour, il mange. Commence par faire la liste de ces dépenses obligatoires." },
      { titre: "La réserve du mois", texte: "Avant de faire plaisir, garde de côté de quoi payer le prochain pass et le prochain loyer. C'est sa réserve. Sans elle, son pass s'arrête et il est bloqué ; sans loyer, il est expulsé." },
      { titre: "Épargner à la banque", texte: "L'argent qui traîne dans la poche se dépense vite. Mets la réserve à la banque : elle y est plus à l'abri et rapporte un peu. Une consigne utile : « Épargne à la banque »." },
      { titre: "Besoins d'abord, envies ensuite", texte: "D'abord les besoins (manger, pass, loyer), ensuite les envies (beaux habits, sorties). Une fois cette leçon acquise, une alerte te prévient 5 jours avant la fin du pass ou 2 jours avant le loyer si l'argent ne suffit pas." },
    ],
    quiz: [
      { q: "Quelle dépense est obligatoire chaque mois ?", choix: ["Un nouveau maillot", "Le pass mensuel de 2 $", "Une sortie en boîte"], bonne: 1 },
      { q: "La « réserve du mois », c'est…", choix: ["L'argent gardé pour le pass et le loyer", "L'argent des cadeaux", "Ce qu'on dépense le premier jour"], bonne: 0 },
      { q: "Que se passe-t-il si le loyer n'est pas payé ?", choix: ["Rien", "Il reçoit une prime", "Il est expulsé"], bonne: 2 },
      { q: "Dans quel ordre dépenser ?", choix: ["Les envies d'abord", "Les besoins d'abord, les envies ensuite", "Tout dépenser tout de suite"], bonne: 1 },
    ] },
  { id: "emploi", num: 4, titre: "Chercher un emploi", apprend: "Tenue, ponctualité, présentation", effet: "Complicité +10 et embauche +5 points", gratuite: true,
    pages: [
      { titre: "La tenue compte", texte: "Le recruteur regarde d'abord la présentation. Les postes bien payés demandent une tenue au moins « correcte ». Avec le train de vie « Modeste » ou mieux, il s'habille mieux chaque jour ; en « Survie », il finit en haillons." },
      { titre: "Ce que le recruteur regarde", texte: "Ses chances montent avec : une belle tenue, une bonne réputation, des diplômes, un téléphone (encore mieux un smartphone), des aptitudes du jour et ta Complicité. Une mauvaise réputation ferme des portes." },
      { titre: "Le bon jour, le bon moment", texte: "Chaque entreprise ne regarde sa candidature qu'une fois par jour : recliquer ne change rien, il faut retenter demain. Avant de postuler, donne tes 3 consignes du matin et fais-le manger : c'est la ponctualité du joueur." },
      { titre: "Garder son emploi", texte: "Une fois embauché, il doit aller travailler. Chaque journée payée entretient sa réputation et son argent. Une fois cette leçon acquise, ses candidatures gagnent 5 points de score." },
    ],
    quiz: [
      { q: "Pour un poste bien payé, la tenue doit être au moins…", choix: ["En haillons", "Correcte", "Peu importe"], bonne: 1 },
      { q: "Qu'est-ce qui n'aide PAS à être embauché ?", choix: ["Une mauvaise réputation", "Un smartphone", "Un diplôme"], bonne: 0 },
      { q: "Une entreprise a refusé ta candidature aujourd'hui. Que faire ?", choix: ["Recliquer 10 fois", "Abandonner pour toujours", "Retenter demain, après les consignes du matin"], bonne: 2 },
      { q: "Quel train de vie garde une tenue correcte ?", choix: ["Survie", "Modeste ou mieux", "Aucun"], bonne: 1 },
    ] },
  { id: "parler", num: 5, titre: "Parler et convaincre", apprend: "Écouter, répondre, négocier", effet: "Petits boulots +5 %", gratuite: true,
    pages: [
      { titre: "D'abord écouter", texte: "Un bon vendeur écoute avant de parler. Il demande au client ce qu'il cherche, puis il répond à ce besoin précis. Quelqu'un qui se sent écouté revient et parle de toi à ses amis." },
      { titre: "Répondre avec respect", texte: "On salue, on sourit, on appelle le client « papa », « maman » ou par son nom. On ne ment jamais sur la qualité : un client trompé ne revient pas, et tout le marché le saura." },
      { titre: "Négocier sans se fâcher", texte: "À Kinshasa, on discute le prix. Annonce un prix un peu plus haut que ton minimum, écoute la contre-offre, puis trouvez un prix juste pour les deux. Si c'est trop bas, refuse poliment." },
      { titre: "Dans le jeu", texte: "Les petits boulots de rue (cireur, eau en sachet, porteur, laveur) dépendent des clients. Une fois cette leçon acquise, ton personnage sait mieux parler : chaque petit boulot rapporte 5 % de plus." },
    ],
    quiz: [
      { q: "Que fait un bon vendeur en premier ?", choix: ["Il parle très fort", "Il écoute ce que le client cherche", "Il donne son prix tout de suite"], bonne: 1 },
      { q: "Un client propose un prix trop bas. Que faire ?", choix: ["Refuser poliment ou proposer un prix juste", "L'insulter", "Accepter même à perte"], bonne: 0 },
      { q: "Pourquoi ne jamais mentir sur la qualité ?", choix: ["C'est interdit par la police", "Ça ne change rien", "Un client trompé ne revient pas et le dit à tout le marché"], bonne: 2 },
      { q: "Dans le jeu, que donne cette leçon ?", choix: ["Un salaire double", "Petits boulots +5 %", "Une moto gratuite"], bonne: 1 },
    ] },
  { id: "marche", num: 6, titre: "Vendre au marché", apprend: "Coût, prix, marge", effet: "Revente d'objets +10 %", gratuite: true,
    pages: [
      { titre: "Le coût", texte: "Le coût, c'est tout ce que tu as payé pour avoir la marchandise : l'achat, le transport, le sachet, la place au marché. Si tu oublies un coût, tu crois gagner alors que tu perds." },
      { titre: "Le prix et la marge", texte: "La marge, c'est le prix de vente moins le coût. Exemple : tu achètes un sac de pain 1 000 FC et tu le revends 1 300 FC : ta marge est de 300 FC. Sans marge, tu travailles pour rien." },
      { titre: "Vendre au bon moment", texte: "Un objet perd de la valeur avec le temps. Il vaut mieux revendre ce qui ne sert plus pendant qu'il est en bon état, et garder l'argent pour ce qui rapporte." },
      { titre: "Dans le jeu", texte: "Dans « Mes affaires », tu peux revendre un objet à la boutique pour la moitié de son prix. Une fois cette leçon acquise, ton personnage négocie mieux : il en obtient 10 % de plus." },
    ],
    quiz: [
      { q: "La marge, c'est…", choix: ["Le prix de vente moins le coût", "Le prix d'achat", "L'argent dans la poche"], bonne: 0 },
      { q: "Tu achètes 1 000 FC et tu revends 1 300 FC. Ta marge ?", choix: ["1 300 FC", "2 300 FC", "300 FC"], bonne: 2 },
      { q: "Le transport de la marchandise, c'est…", choix: ["Un cadeau", "Une partie du coût", "Une marge"], bonne: 1 },
      { q: "Dans le jeu, que donne cette leçon ?", choix: ["Revente d'objets +10 %", "Objets gratuits", "Rien"], bonne: 0 },
    ] },
  { id: "entreprise", num: 7, titre: "Créer son entreprise", apprend: "Capital, clients, employés", effet: "Ouverture d'entreprise" },
  { id: "equipe", num: 8, titre: "Diriger une équipe", apprend: "Recruter, payer, motiver", effet: "Recettes +5 %" },
  { id: "impots", num: 9, titre: "Payer ses impôts", apprend: "Salaire, recettes, TVA", effet: "Aucune amende par oubli" },
  { id: "arnaques", num: 10, titre: "Éviter les arnaques", apprend: "Faux cadeaux, vols, promesses", effet: "Risque de perte réduit" },
  { id: "sante", num: 11, titre: "Santé et hygiène", apprend: "Paludisme, eau propre, repos", effet: "Maladies moins fréquentes" },
  { id: "investir", num: 12, titre: "Investir avec prudence", apprend: "Risque, patience, diversification", effet: "Accès au marché des parts" },
];
export const ZANDOBOSS_PASS = 3 / 4;                 // 3 bonnes réponses sur 4 pour réussir
export const ZANDOBOSS_REVIEW_DAYS = [3, 7, 21, 60];  // révisions espacées (jours après la réussite, puis après chaque révision)
export const ZANDOBOSS_VALUE = 10, ZANDOBOSS_FLOOR = 5, ZANDOBOSS_DECAY_DAYS = 2;   // -1 point tous les 2 jours de retard, jamais sous 5
export const hasLesson = (rows, id) => (rows || []).some(r => r.lecon_id === id && r.reussie_le);
// 29/12 : leçon 3 « Tenir son budget » acquise = alerte quand l'argent ne suffit pas pour le pass (5 jours avant) ou le loyer (2 jours avant)
export function budgetAlert({ pass = null, logement = null, makuta = 0 } = {}, now = Date.now()) {
  const out = [], prixPass = pass ? pass.makuta || 0 : 0;
  if (pass && !pass.bloque && pass.joursRestants <= 5 && makuta < prixPass) out.push(`⚡ Son pass se termine dans ${pass.joursRestants} jour(s) et il lui manque ${Math.ceil(prixPass - makuta)} e-makuta pour le renouveler.`);
  if (logement && logement.statut === "loue" && logement.paye_jusqu && logement.paye_jusqu - now <= 2 * DAY && makuta < (logement.loyer || 0)) {
    const j = Math.max(0, Math.ceil((logement.paye_jusqu - now) / DAY));
    out.push(`🏠 Le loyer (${logement.loyer} e-makuta) est dû ${j ? `dans ${j} jour(s)` : "maintenant"} et il n'a pas assez d'argent.`);
  }
  return out;
}
export const lessonOf = id => ZANDOBOSS_LESSONS.find(l => l.id === id && l.quiz);
export function gradeLesson(lesson, reponses = []) {
  const corrections = lesson.quiz.map((x, i) => ({ ok: Number(reponses[i]) === x.bonne, bonne: x.choix[x.bonne] }));
  const score = corrections.filter(c => c.ok).length;
  return { score, total: lesson.quiz.length, reussi: score / lesson.quiz.length >= ZANDOBOSS_PASS, corrections };
}
// ligne enregistrée : { lecon_id, reussie_le, niveau, revision_due }
export function lessonValue(row, now = Date.now()) {
  if (!row || !row.reussie_le) return 0;
  const late = Math.max(0, now - row.revision_due) / 864e5;
  return Math.max(ZANDOBOSS_FLOOR, ZANDOBOSS_VALUE - Math.floor(late / ZANDOBOSS_DECAY_DAYS));
}
export const nextReview = (niveau, now) => now + ZANDOBOSS_REVIEW_DAYS[Math.min(niveau, ZANDOBOSS_REVIEW_DAYS.length - 1)] * 864e5;
export function zandobossView(rows = [], now = Date.now()) {
  const by = Object.fromEntries(rows.map(r => [r.lecon_id, r]));
  const lecons = ZANDOBOSS_LESSONS.map(l => {
    const r = by[l.id], acquise = !!(r && r.reussie_le);
    return { id: l.id, num: l.num, titre: l.titre, apprend: l.apprend, effet: l.effet, ouverte: !!l.quiz, gratuite: !!l.gratuite, acquise,
      valeur: lessonValue(r, now), revision: acquise ? { due: r.revision_due, aFaire: now >= r.revision_due, jours: Math.max(0, Math.ceil((r.revision_due - now) / 864e5)), niveau: r.niveau || 0 } : null };
  });
  return { lecons, complicite: Math.min(100, lecons.reduce((a, l) => a + l.valeur, 0)) };
}

export const ENERGY_PASS = { usd: 2, jours: 30, plancher: 20, bonusQuart: 3, offertJours: 30 };
// les joueurs déjà inscrits avant la règle ont aussi leur premier mois offert, compté depuis le jour de la règle
export const PASS_RULE_START = Date.UTC(2026, 11, 28);
export const passGraceEnd = arrivee => Math.max(arrivee || 0, PASS_RULE_START) + ENERGY_PASS.offertJours * DAY;
// ce qu'un personnage bloqué peut encore faire : payer son pass, déposer de l'argent, manger, lire ses messages
export const PASS_FREE_PATHS = ["/api/pass-energie", "/api/guichet/deposer", "/api/acheter", "/api/manger", "/api/connexion", "/api/support", "/api/push/abonner", "/api/push/desabonner", "/api/mots/lus", "/api/resume/vu", "/api/paiement/notification"];
export const PASS_BLOCK_TEXT = "Ton personnage est bloqué : son pass mensuel (2 $ pour 30 jours) est épuisé. Renouvelle-le dans le Portefeuille pour qu'il reprenne sa vie. En attendant, il peut seulement manger.";

// ---------------------------------------------------------------- horloge du jeu (règle du 26/11)
// Avant que l'administrateur appuie sur « Lancer le jeu », le temps est arrêté : personne ne vieillit, n'a faim,
// ne paie ni ne meurt. Les inscrits préparent seulement leur arrivée (dépôt, investissement, ouverture d'entreprise).
// Au lancement, toutes les règles s'appliquent : rien n'est gratuit, tout s'achète pour survivre et réussir.
export const CLOCK = { pause: false };
export const PRELAUNCH_OK = ["/api/inscription", "/api/connexion", "/api/beta", "/api/support", "/api/paiement/notification", "/api/push/abonner", "/api/push/desabonner",
  "/api/mots/lus", "/api/resume/vu", "/api/guichet/deposer", "/api/investir", "/api/entreprise/ouvrir", "/api/journal", "/api/voisins", "/api/pensee", "/api/stars", "/api/celebrites"];
export const PRELAUNCH_TEXT = "Le jeu n'a pas encore commencé : le temps est arrêté jusqu'au lancement. Ton personnage t'attend chez lui. En attendant, tu peux déposer de l'argent, investir ou ouvrir une entreprise.";
export function prelaunchBlocked(path, method) { return CLOCK.pause && method === "POST" && !path.startsWith("/api/admin/") && !PRELAUNCH_OK.includes(path) ? PRELAUNCH_TEXT : null; }

// ---------------------------------------------------------------- magasin
// prix en e-makuta ; les vêtements se portent et changent l'apparence 3D, la nourriture se mange tout de suite
export const SHOP = [
  // nourriture
  // 28/12 : chaque plat donne aussi des aptitudes (apt) : écoute (comprend tes consignes), force (tient au travail), esprit (apprend)
  { id: "eau", nom: "Sachet d'eau fraîche", type: "nourriture", prix: 2, effet: { faim: 3, bonheur: 1 }, apt: { ecoute: 3 } },
  { id: "beignets", nom: "Beignets et thé", type: "nourriture", prix: 10, effet: { faim: 20, bonheur: 2 }, apt: { esprit: 6 } },
  { id: "fruits", nom: "Mangues et bananes", type: "nourriture", prix: 8, effet: { faim: 12, bonheur: 3 }, apt: { esprit: 5, ecoute: 5 } },
  { id: "riz-haricots", nom: "Riz, haricots et sombe", type: "nourriture", prix: 20, effet: { faim: 40, bonheur: 3 }, apt: { force: 8, ecoute: 6 } },
  { id: "fufu", nom: "Fufu, poisson salé, pondu", type: "nourriture", prix: 25, effet: { faim: 45, bonheur: 4 }, apt: { force: 12, ecoute: 6 } },
  { id: "poulet", nom: "Poulet mayo et chikwangue", type: "nourriture", prix: 60, effet: { faim: 70, bonheur: 10 }, apt: { force: 10, esprit: 10, ecoute: 10 } },
  { id: "lait", nom: "Lait et bouillie pour bébé", type: "nourriture", prix: 15, effet: { faim: 40, bonheur: 3 }, maxAge: 4, apt: { esprit: 8 } },
  // vêtements (slot = partie du corps ; couleur = teinte du vêtement en 3D)
  { id: "tshirt-blanc", nom: "T-shirt blanc", type: "vetement", slot: "haut", prix: 60, couleur: "#f2efe9" },
  { id: "tshirt-leopards", nom: "Maillot des Léopards", type: "vetement", slot: "haut", prix: 120, couleur: "#1f8a4c" },
  { id: "chemise-bleue", nom: "Chemise bleu ciel", type: "vetement", slot: "haut", prix: 150, couleur: "#7fb2e5" },
  { id: "haut-rouge", nom: "Haut rouge", type: "vetement", slot: "haut", prix: 90, couleur: "#c8322f" },
  { id: "haut-jaune", nom: "Haut jaune soleil", type: "vetement", slot: "haut", prix: 90, couleur: "#f2c230" },
  { id: "jean", nom: "Jean bleu", type: "vetement", slot: "bas", prix: 120, couleur: "#33476b" },
  { id: "pantalon-noir", nom: "Pantalon noir", type: "vetement", slot: "bas", prix: 140, couleur: "#1d1d22" },
  { id: "pantalon-beige", nom: "Pantalon beige", type: "vetement", slot: "bas", prix: 130, couleur: "#c9b28c" },
  { id: "baskets-blanches", nom: "Baskets blanches", type: "vetement", slot: "pieds", prix: 180, couleur: "#eeeeee" },
  { id: "sandales", nom: "Sandales", type: "vetement", slot: "pieds", prix: 40, couleur: "#6b4a2f" },
  // maillots de bain (26/11) : obligatoires pour nager à la piscine
  { id: "maillot-bleu", nom: "Maillot de bain bleu", type: "vetement", slot: "bain", prix: 80, couleur: "#1f6fd1" },
  { id: "maillot-wax", nom: "Maillot de bain en wax", type: "vetement", slot: "bain", prix: 150, couleur: "#e8a317" },
  // téléphones
  { id: "tel-simple", nom: "Téléphone simple", type: "telephone", prix: 300, effet: { bonheur: 8 }, minAge: 10 },
  { id: "smartphone", nom: "Smartphone", type: "telephone", prix: 1500, effet: { bonheur: 15 }, minAge: 12 },
  { id: "smartphone-pro", nom: "Smartphone haut de gamme", type: "telephone", prix: 6000, effet: { bonheur: 25 }, minAge: 12 },
  // meubles et équipements (26/11) : ils apparaissent dans la maison 3D du personnage ; conso = électricité en plus par jour (makuta)
  { id: "lit-king", nom: "Grand lit 2 places (king size)", type: "meuble", prix: 2000, effet: { bonheur: 8 }, minAge: 16, desc: "Remplace le petit lit de la chambre." },
  { id: "tele-plasma", nom: "Télévision écran plat 55 pouces", type: "meuble", prix: 3000, effet: { bonheur: 10 }, minAge: 16, conso: 4, desc: "Grand écran au salon." },
  { id: "clim", nom: "Climatiseur", type: "meuble", prix: 6000, effet: { bonheur: 12 }, minAge: 16, conso: 15, desc: "Chambre fraîche : il dort mieux." },
  { id: "ventilo", nom: "Ventilateur sur pied", type: "meuble", prix: 600, effet: { bonheur: 4 }, minAge: 12, conso: 2, desc: "Un peu d'air pendant les fortes chaleurs." },
  { id: "canape-cuir", nom: "Canapé en cuir", type: "meuble", prix: 2500, effet: { bonheur: 6 }, minAge: 16, desc: "Remplace le vieux canapé du salon." },
  { id: "chauffe-eau", nom: "Chauffe-eau pour la douche", type: "meuble", prix: 1800, effet: { bonheur: 5 }, minAge: 16, conso: 6, desc: "Douche chaude le matin." },
  // pharmacie (26/11) : rien n'est gratuit, la santé et l'énergie s'achètent aussi (argent versé aux pharmacies des joueurs)
  { id: "boisson-energie", nom: "Boisson énergisante", type: "soin", prix: 30, effet: { energie: 20 }, minAge: 12, jetable: true, vers: "pharmacie", desc: "+20 d'énergie tout de suite." },
  { id: "paracetamol", nom: "Paracétamol (maux de tête, fièvre)", type: "soin", prix: 40, effet: { sante: 8 }, jetable: true, vers: "pharmacie", desc: "+8 de santé." },
  { id: "vitamines", nom: "Cure de vitamines", type: "soin", prix: 120, effet: { sante: 3, vitalite: 3 }, jetable: true, vers: "pharmacie", desc: "+3 de vitalité : il vivra plus longtemps." },
  { id: "antipaludeen", nom: "Traitement contre le paludisme", type: "soin", prix: 160, effet: { sante: 25 }, jetable: true, vers: "pharmacie", desc: "+25 de santé." },
  { id: "moustiquaire", nom: "Moustiquaire imprégnée", type: "soin", prix: 400, effet: { bonheur: 2 }, vers: "pharmacie", unique: true, desc: "Divise par trois le risque de paludisme." },
  // sport : entretient la vitalité (espérance de vie) et ouvre les carrières sportives
  { id: "seance-gym", nom: "Séance à la salle de sport", type: "sport", prix: 60, effet: { energie: -10, sante: 4, bonheur: 3, vitalite: 2 }, minAge: 14, jetable: true, desc: "+2 de vitalité, fatigue un peu." },
  { id: "terrain-foot", nom: "Match de foot sur terrain loué", type: "sport", prix: 40, effet: { energie: -15, sante: 2, bonheur: 6, vitalite: 1 }, minAge: 8, jetable: true, desc: "Entre amis, +1 de vitalité." },
  { id: "tenue-sport", nom: "Tenue et chaussures de sport", type: "sport", prix: 250, effet: { bonheur: 3 }, minAge: 8, unique: true, desc: "Demandée pour devenir footballeur." },
  // véhicules : plus de taxi à payer (seulement le carburant), et des métiers qui demandent un véhicule
  { id: "velo", nom: "Vélo", type: "vehicule", prix: 1200, effet: { bonheur: 4 }, minAge: 10, unique: true, trajet: 0, desc: "Gratuit à rouler, mais fatigant." },
  { id: "moto", nom: "Moto 125 cm³", type: "vehicule", prix: 9000, effet: { bonheur: 8 }, minAge: 18, unique: true, trajet: 50, permis: true, desc: "Carburant 2,5 e-makuta par trajet. Permis obligatoire." },
  { id: "voiture-occasion", nom: "Voiture d'occasion", type: "vehicule", prix: 40000, effet: { bonheur: 12 }, minAge: 18, unique: true, trajet: 120, permis: true, desc: "Carburant 6 e-makuta par trajet. Permis obligatoire." },
  { id: "voiture-neuve", nom: "Voiture neuve (SUV)", type: "vehicule", prix: 120000, effet: { bonheur: 20 }, minAge: 18, unique: true, trajet: 150, permis: true, desc: "Confort et prestige. Carburant 7,5 e-makuta par trajet. Permis obligatoire." },
];
// le meilleur véhicule que le personnage peut conduire (permis valide pour moto et voiture), sinon null = taxi
export function ownVehicle(ids = [], permisValide = false) {
  const v = SHOP.filter(x => x.type === "vehicule" && ids.includes(x.id) && (!x.permis || permisValide));
  return v.sort((a, b) => b.prix - a.prix)[0] || null;
}
export const BIKE_ENERGY = 12;   // un trajet à vélo fatigue plus que le taxi
// électricité consommée en plus par les équipements de la maison (makuta par jour)
export const homeConso = ids => [...new Set(ids || [])].reduce((t, id) => t + ((SHOP.find(x => x.id === id) || {}).conso || 0), 0);

// vérifie un achat : renvoie un message d'erreur ou null
export function cannotBuy(item, makuta, age, owned = []) {
  if (!item) return "Article inconnu.";
  if (item.type === "meuble" && owned.includes(item.id)) return "Tu l'as déjà dans ta maison.";
  if (item.unique && owned.includes(item.id)) return "Tu l'as déjà.";
  if (item.minAge && age < item.minAge) return `Réservé aux ${item.minAge} ans et plus.`;
  if (item.maxAge && age > item.maxAge) return "Cet article est pour les tout-petits.";
  return attemptTransaction({ cost: item.prix, makuta, category: item.type, label: item.nom });
}

// ---------------------------------------------------------------- garde économique centrale (audit du 30/11)
// Une seule règle pour tout ce qui se paie (nourriture, soins, habits, téléphone, études, sport, véhicules, services) :
// - avant le lancement (temps arrêté), rien ne se vend ni ne se consomme ;
// - après le lancement, rien n'est gratuit : le prix doit être > 0 et le solde suffisant.
// Le serveur applique ensuite le débit de façon atomique (débit conditionnel + garde-fou dans le même lot).
export const PAID_CATEGORIES = ["nourriture", "soin", "vetement", "telephone", "etudes", "sport", "vehicule", "meuble", "service", "logement"];
export function attemptTransaction({ cost, makuta, category = "service", label = "", paused = CLOCK.pause } = {}) {
  if (paused) return PRELAUNCH_TEXT;
  const c = Math.round(Number(cost));
  if (!(c > 0) && PAID_CATEGORIES.includes(category)) return "Rien n'est gratuit : prix invalide.";
  const m = Math.floor(Number(makuta) || 0);
  if (m < c) return `Pas assez d'e-makuta${label ? " pour " + label.toLowerCase() : ""} : il faut ${fmtMakuta(c)}, tu as ${fmtMakuta(m)} (il manque ${fmtMakuta(c - m)}). Fais un petit boulot ou travaille pour gagner le reste.`;
  return null;
}
// sortie de crise : un joueur blessé sans argent est soigné en urgence au dispensaire public, à crédit.
// La dette est remboursée toute seule sur ses gains suivants (la moitié de chaque gain), sans intérêts.
export const EMERGENCY_CARE = { sante: 15, retenue: 0.5 };
export function debtWithheld(gain, dette) { return Math.max(0, Math.min(Math.floor(Number(dette) || 0), Math.floor(gain * EMERGENCY_CARE.retenue))); }
// ce qu'un joueur à court d'argent peut faire tout de suite (affiché dans « Ma vie »)
export function recoveryPlan({ makuta = 0, energie = 0, age = 0, blesse = false, prison = false, dette = 0, lastStreet = null, now = Date.now() } = {}) {
  if (makuta >= 60 && !blesse) return null;
  const steps = [];
  if (prison) steps.push("Attendre la fin de la garde à vue (ou payer la caution).");
  if (blesse) steps.push(makuta >= CARE.prix ? "Se soigner au centre de santé." : "Aller au centre de santé : sans argent, il sera soigné en urgence à crédit.");
  const j = STREET_JOBS.filter(x => age >= x.minAge).sort((a, b) => a.energie - b.energie)[0];
  if (j && !blesse) {
    const wait = lastStreet && now - lastStreet < STREET_COOLDOWN_H * 36e5 ? Math.ceil((lastStreet + STREET_COOLDOWN_H * 36e5 - now) / 6e4) : 0;
    steps.push(energie < j.energie ? `Se reposer environ ${Math.ceil((j.energie - energie) / 12 * 60)} min (l'énergie remonte toute seule), puis faire un petit boulot (${j.nom.toLowerCase()}).`
      : wait ? `Petit boulot possible dans ${wait} min (${j.nom.toLowerCase()}).` : `Faire un petit boulot tout de suite : ${j.nom.toLowerCase()} (${fmtMakuta(j.gain[0])} à ${fmtMakuta(j.gain[1])}).`);
  }
  if (age < 10) steps.push("Trop petit pour travailler : ce sont les parents qui paient l'entretien.");
  steps.push(`Manger un repas simple (${fmtMakuta(food().prix)}) avant de dépenser pour autre chose.`);
  if (dette > 0) steps.push(`Dette au dispensaire : ${fmtMakuta(dette)}, remboursée sur la moitié de ses prochains gains.`);
  return { titre: blesse ? "Blessé et à court d'argent" : "Presque plus d'argent", etapes: steps };
}

// ---------------------------------------------------------------- argent réel (SIMULATION)
// Tant que REAL_MONEY est faux, aucun paiement n'est encaissé : les montants servent à présenter le modèle.
// L'activation demande l'avis d'un juriste, les autorisations (BCC, KYC, lutte anti-blanchiment) et un partenaire de paiement agréé.
export const REAL_MONEY = false;
// Taux validé : 1 $ = 5 e-makuta. Les montants sont stockés en « makuta » entiers (1 e-makuta = 20 makuta),
// ce qui permet des prix avec centimes (un beignet = 0,50 e-makuta) sans nombres à virgule en base.
export const USD_TO_MAKUTA = 5;            // affiché aux joueurs
export const UNITS_PER_MAKUTA = 20;        // makuta par e-makuta
export const USD_UNITS = USD_TO_MAKUTA * UNITS_PER_MAKUTA;   // makuta par dollar (100)
export const fmtMakuta = n => (n / UNITS_PER_MAKUTA).toLocaleString("fr-FR", { minimumFractionDigits: n % UNITS_PER_MAKUTA ? 2 : 0, maximumFractionDigits: 2 }) + " e-makuta";
// 27/12 : affichage en francs congolais (Ricky : 5 $ = 13 000 FC, soit 2 600 FC le dollar, 520 FC l'e-makuta)
// taux réglables dans l'administration (SETTINGS « taux_* ») ; 1 e-makuta = 520 FC par défaut (entrée 5 $ = 13 000 FC)
export const fmtFC = n => "≈ " + (Math.round(n / UNITS_PER_MAKUTA * (SET.taux_fc || 520) / 50) * 50).toLocaleString("fr-FR") + " FC";
// les mêmes montants dans les monnaies des joueurs africains et de la diaspora
export function moneyIn(n) {
  const usd = n / USD_UNITS, r = (x, step) => Math.round(x / step) * step;
  return [
    { code: "FC", txt: r(n / UNITS_PER_MAKUTA * (SET.taux_fc || 520), 50).toLocaleString("fr-FR") + " FC" },
    { code: "FCFA", txt: r(usd * (SET.taux_fcfa || 600), 25).toLocaleString("fr-FR") + " FCFA" },
    { code: "EUR", txt: (usd * (SET.taux_eur || .92)).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €" },
    { code: "ZMW", txt: r(usd * (SET.taux_zmw || 27), 1).toLocaleString("fr-FR") + " kwacha" },
    { code: "USD", txt: usd.toLocaleString("fr-FR", { maximumFractionDigits: 2 }) + " $" },
  ];
}
export const fmtMoneyIn = n => moneyIn(n).map(m => m.txt).join(" · ");
// relevé envoyé sur le téléphone : les mouvements d'argent depuis le dernier relevé, regroupés en un message
export function moneySummary(pid, rows, solde) {
  if (!rows.length) return null;
  let entre = 0, sort = 0;
  const lignes = rows.map(r => {
    const plus = r.vers_id === pid; (plus ? (entre += r.montant) : (sort += r.montant));
    return `${plus ? "＋" : "−"} ${fmtMakuta(r.montant)} : ${r.motif}`;
  });
  const titre = rows.length === 1 ? (rows[0].vers_id === pid ? "💰 Argent reçu" : "🛒 Paiement effectué") : `💰 ${rows.length} mouvements d'argent`;
  const max = 4, corps = lignes.slice(0, max).join("\n") + (lignes.length > max ? `\n… et ${lignes.length - max} autres` : "");
  return { titre, texte: `${corps}\nSolde : ${fmtMakuta(solde)} (${fmtFC(solde)})`, entre, sort };
}
export const WITHDRAW_FEE = 0.10;          // 10 % de frais au retrait (finance la ville et le service)
export const OFFERS = [
  { id: "bebe", nom: "Naissance (le jeu décide)", type: "entree", usd: BIRTH_USD, fraisAdmin: ADMIN_FEE_USD, desc: "Le jeu décide de ton arrivée : bébé dans une famille, ou jeune adulte qui doit d'abord grandir. Ta classe sociale et tes études de départ sont tirées au sort. Sur les 5 $, 2 $ font vivre le jeu et 3 $ (15 e-makuta) te sont confiés (à tes parents si tu nais bébé)." },
  { id: "parent", nom: "Naître parent", type: "entree", usd: 25, fraisAdmin: ADMIN_FEE_USD, desc: "Tu nais adulte (25 ans), tes talents sont déjà connus. Sur les 25 $, 2 $ font vivre le jeu et tu reçois 115 e-makuta d'épargne.", age: 25, epargne: 2300 },
  // 30/11 : trois parcours d'inscription. Individuel (bebe, parent), PME (petit) et Grande entreprise (grand).
  // Une entreprise naît avec ses employés : de vrais personnages du jeu, chacun avec son logement, ses besoins et son salaire.
  { id: "petit", nom: "PME (petite et moyenne entreprise)", type: "investissement", usd: 300, age: 30, employes: 3, secteur: "boutique", desc: "300 $ convertis en e-makuta. Ton entreprise ouvre avec 3 employés créés par le jeu : chacun a son logement, ses besoins et vit de son salaire." },
  { id: "grand", nom: "Grande entreprise", type: "investissement", usd: 2000, age: 35, employes: 10, secteur: "maquis", desc: "2 000 $ convertis en e-makuta. Ton entreprise ouvre avec 10 employés créés par le jeu : chacun a son logement, ses besoins et vit de son salaire." },
];
export const ACCOUNT_KINDS = [
  { id: "individuel", nom: "Joueur individuel", offres: ["bebe", "parent"], employes: 0 },
  { id: "pme", nom: "PME", offres: ["petit"], employes: 3 },
  { id: "grande", nom: "Grande entreprise", offres: ["grand"], employes: 10 },
];
export const kindOfOffer = id => (ACCOUNT_KINDS.find(k => k.offres.includes(id)) || ACCOUNT_KINDS[0]).id;

// ---- logement public de départ : le serveur l'attribue au hasard, dans une commune qui correspond au budget de départ.
// Loyer social = moitié du loyer de la commune, première semaine offerte. On peut ensuite louer ou acheter ailleurs.
export const PUBLIC_RENT_RATE = .5;
const HOUSING_BAND = { pauvre: [0, 400], modeste: [0, 400], moyenne: [350, 700], aisee: [600, 900], riche: [700, 900] };
export function publicHousing(classe, r = Math.random) {
  const [lo, hi] = HOUSING_BAND[classe] || HOUSING_BAND.modeste;
  const ok = COMMUNES.filter(c => c.loyer >= lo && c.loyer <= hi), list = ok.length ? ok : COMMUNES;
  const c = list[Math.floor(r() * list.length)];
  return { quartier: c.nom, loyer: Math.max(1, Math.round(c.loyer * PUBLIC_RENT_RATE)), statut: "public" };
}

// ---- réussite : 50 % hasard du serveur, 50 % consignes du joueur, pondérées par les atouts du personnage
// atouts : tenue (présence physique), comportement (réputation), études, téléphone (accès aux offres et aux réseaux)
export function opportunity({ tenue = 50, reputation = 0, edu = "aucun", telephone = false, smartphone = false, aptitudes = null, complicite = 0 } = {}) {
  const a = aptitudes || {};
  const parts = {
    alimentation: ((a.ecoute || 0) * .10 + (a.force || 0) * .05 + (a.esprit || 0) * .05) / 100,   // 28/12 : bien nourri, il comprend et suit mieux tes consignes
    tenue: tenue >= 70 ? .15 : tenue >= 50 ? .05 : tenue < 30 ? -.15 : 0,
    comportement: reputation >= REP_GOOD ? .15 : reputation >= 10 ? .05 : reputation <= REP_BAD ? -.25 : 0,
    etudes: [0, .03, .1, .2, .25][Math.max(0, eduRank(edu))] || 0,
    telephone: smartphone ? .15 : telephone ? .07 : -.05,
    complicite: Math.max(0, Math.min(100, complicite)) / 100 * .2,   // 29/12 : leçons du centre Zandoboss (jusqu'à +0,2)
  };
  const m = 1 + Object.values(parts).reduce((a, b) => a + b, 0);
  return { multiplicateur: Math.round(Math.max(.5, Math.min(1.8, m)) * 100) / 100, parts };
}
// consignes : part des consignes du jour données par le joueur (0 à 3) ; hasard : tirage du serveur (0 à 1)
export const EMPLOI_LESSON_BONUS = .05;   // 29/12 : leçon Zandoboss « Chercher un emploi » acquise = +5 points de score
export const PARLER_LESSON_BONUS = 1.05;  // 29/12 : leçon Zandoboss « Parler et convaincre » acquise = petits boulots +5 %
export const MARCHE_LESSON_BONUS = 1.10;  // 29/12 : leçon Zandoboss « Vendre au marché » acquise = revente d'objets +10 %
export function hybridSuccess(hasard, consignes, mult = 1, seuil = .5, bonus = 0) {
  const c = Math.max(0, Math.min(1, (consignes || 0) / 3));
  const score = (.5 * hasard + .5 * c) * mult + bonus;
  return { ok: score >= seuil, score: Math.round(score * 100) / 100, hasard: Math.round(hasard * 100) / 100, consignes: Math.round(c * 100) / 100 };
}

// âge réel (ms) à soustraire à la date de naissance pour naître à un âge donné
export function birthShiftMs(years) {
  const d = years <= CHILD_YEARS ? years / CHILD_YEARS * CHILD_REAL_DAYS : CHILD_REAL_DAYS + (years - CHILD_YEARS) / ADULT_YEARS_PER_REAL_DAY;
  return d * DAY;
}

// état du portefeuille : quand le retrait devient possible et combien on recevrait
// Retrait : chaque fin de mois (les derniers jours du mois, heure de Kinshasa), une fois par mois, à tout âge.
export const WITHDRAW_WINDOW_DAYS = 3;
const KIN_MS = 36e5;   // Kinshasa = UTC+1
export function withdrawWindow(now = Date.now()) {
  const k = new Date(now + KIN_MS), y = k.getUTCFullYear(), m = k.getUTCMonth();
  const startOf = (yy, mm) => Date.UTC(yy, mm, new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate() - WITHDRAW_WINDOW_DAYS + 1) - KIN_MS;
  const start = startOf(y, m), end = Date.UTC(y, m + 1, 1) - KIN_MS;
  return { start, end, open: now >= start && now < end, next: now < start ? start : startOf(y, m + 1) };
}
export function walletInfo(deposits, makuta, now = Date.now(), retraits = []) {
  const win = withdrawWindow(now), done = retraits.some(r => r.le >= win.start && r.le < win.end);
  const ok = win.open && !done;
  return {
    simulation: !REAL_MONEY, taux: USD_TO_MAKUTA, frais: WITHDRAW_FEE, fenetreJours: WITHDRAW_WINDOW_DAYS, dejaRetireCeMois: done,
    deposeUsd: deposits.reduce((s, d) => s + d.usd, 0),
    retraitPossibleLe: ok ? win.start : win.open ? win.next : win.start, retraitPossible: ok,
    valeurUsd: Math.floor(makuta / USD_UNITS * (1 - WITHDRAW_FEE) * 100) / 100,
  };
}

// vue envoyée au joueur : catalogue, inventaire, portefeuille (même forme côté serveur et mode démo)
export function shopView(inv, dep, ret, makuta, now, gui = []) {
  return {
    boutique: SHOP,
    inventaire: inv.map(x => ({ id: x.id, objet: x.objet_id, porte: !!x.porte, le: x.acquis_le })),
    portefeuille: { ...walletInfo(dep, makuta, now, ret), offres: OFFERS, depots: dep, retraits: ret,
      moyens: PAY_METHODS, guichet: gui, depot: DEPOSIT_USD },
  };
}


// ---------------------------------------------------------------- famille et maison
// Tirées de la graine d'apparence : toujours la même famille pour un personnage, sans rien stocker de plus.
const JOBS_M = ["Enseignant", "Chauffeur de taxi", "Mécanicien", "Fonctionnaire", "Électricien", "Commerçant", "Pharmacien", "Maçon"];
const JOBS_F = ["Commerçante au marché", "Infirmière", "Couturière", "Enseignante", "Vendeuse de pagnes", "Coiffeuse", "Comptable", "Restauratrice"];
const HOUSES = [
  { type: "Maison en briques", pieces: 3, desc: "une parcelle avec une cour, un manguier et un portail bleu", mur: "#d9a066", toit: "#8a8f96", porte: "#2f5d8a" },
  { type: "Maison familiale", pieces: 4, desc: "une grande parcelle partagée avec les oncles, une cour en terre et un puits", mur: "#e6cf9f", toit: "#9b4a2c", porte: "#3c6e47" },
  { type: "Petite maison", pieces: 2, desc: "deux chambres et un salon, une petite cour avec des pots de fleurs", mur: "#c98b62", toit: "#7d8288", porte: "#7a3b2e" },
  { type: "Maison à étage", pieces: 5, desc: "une maison à étage avec un balcon et une clôture blanche", mur: "#efe6d6", toit: "#6b6f75", porte: "#1f4f7a", etage: true },
];
export function familyOf(c, age) {
  const r = rng((c.look ^ 0x5bd1e995) >>> 0);
  const pick = a => a[Math.floor(r() * a.length)];
  const fa = Math.floor(age + 26 + r() * 10), ma = Math.floor(age + 22 + r() * 8);
  const n = Math.floor(r() * 4);  // 0 à 3 frères et sœurs
  const sib = [];
  for (let i = 0; i < n; i++) {
    const f = r() < .5, d = Math.round((r() * 12 - 4) * 10) / 10;
    sib.push({ prenom: pick(f ? FIRST_F : FIRST_M), sexe: f ? "F" : "M", age: Math.max(0, Math.floor(age + (d === 0 ? 2 : d))), aine: d > 0 });
  }
  return {
    pere: { nom: c.father, age: fa, metier: pick(JOBS_M) },
    mere: { nom: c.mother, age: ma, metier: pick(JOBS_F) },
    fratrie: sib.sort((a, b) => b.age - a.age),
    maison: { ...pick(HOUSES), quartier: c.quartier },
  };
}

// ---------------------------------------------------------------- travail et salaires
// salaire = e-makuta par journée de travail ; une journée par tranche de 8 h réelles, elle fatigue.
// Un talent découvert dans le domaine du métier ajoute TALENT_BONUS au salaire.
export const SHIFT_HOURS = 8;
export const SHIFT_ENERGY = 35;
export const JOBS = [
  { id: "vendeur", nom: "Vendeur au marché de la Liberté", talent: "commerce", salaire: 120, minAge: 16 },
  { id: "taxi-moto", nom: "Chauffeur de taxi-moto", talent: "sport", salaire: 150, minAge: 18, besoin: "moto" },
  { id: "livreur", nom: "Livreur à moto ou à vélo", talent: "commerce", salaire: 130, minAge: 16, besoin: "deux-roues" },
  { id: "chauffeur-prive", nom: "Chauffeur de taxi avec sa voiture", talent: "technique", salaire: 260, minAge: 18, besoin: "voiture" },
  { id: "cuisinier", nom: "Cuisinier dans un maquis", talent: "cuisine", salaire: 140, minAge: 16 },
  { id: "aide-soignant", nom: "Aide-soignant au centre de santé", talent: "soin", salaire: 160, minAge: 18, etudesMin: "secondaire" },
  { id: "musicien", nom: "Musicien dans un orchestre", talent: "art", salaire: 130, minAge: 16 },
  { id: "mecanicien", nom: "Mécanicien au garage", talent: "technique", salaire: 170, minAge: 18, etudesMin: "primaire" },
  { id: "animateur", nom: "Animateur à la radio", talent: "parole", salaire: 150, minAge: 18, etudesMin: "secondaire", besoin: "telephone" },
  { id: "repetiteur", nom: "Répétiteur (cours du soir)", talent: "etudes", salaire: 140, minAge: 16, etudesMin: "secondaire" },
  // vie religieuse (25/11) : métiers d'église ouverts aux joueurs ; les plus connus deviennent des célébrités
  { id: "chef-chorale", nom: "Chef de chorale à l'église", talent: "art", salaire: 150, minAge: 16, religion: true },
  { id: "pasteur", nom: "Pasteur d'une église de quartier", talent: "parole", salaire: 240, minAge: 25, etudesMin: "secondaire", religion: true },
  // carrières qui demandent des études (ouvertes avec l'école et l'université)
  { id: "medecin", nom: "Médecin", talent: "soin", salaire: 600, minAge: 24, formation: "medecine", diplome: "Doctorat en médecine" },
  { id: "ingenieur", nom: "Ingénieur", talent: "technique", salaire: 500, minAge: 22, formation: "ingenieur", diplome: "Diplôme d'ingénieur civil" },
  { id: "avocat", nom: "Avocat", talent: "parole", salaire: 550, minAge: 22, formation: "droit", diplome: "Licence en droit", besoin: "telephone" },
  { id: "enseignant", nom: "Enseignant au secondaire", talent: "etudes", salaire: 260, minAge: 18, formation: "secondaire", diplome: "Diplôme d'État" },
  // carrières de talent : réservées à ceux dont le talent a été découvert par leurs parents
  { id: "footballeur", nom: "Footballeur professionnel", talent: "sport", salaire: 420, minAge: 17, talentRequis: true, besoin: "tenue-sport" },
  { id: "star-rumba", nom: "Chanteur de rumba (vedette)", talent: "art", salaire: 450, minAge: 18, talentRequis: true },
  { id: "chef", nom: "Grand chef cuisinier", talent: "cuisine", salaire: 340, minAge: 18, talentRequis: true },
  { id: "grossiste", nom: "Commerçant grossiste", talent: "commerce", salaire: 380, minAge: 20, talentRequis: true, besoin: "telephone" },
  { id: "journaliste", nom: "Journaliste vedette à la télé", talent: "parole", salaire: 380, minAge: 20, talentRequis: true, besoin: "telephone" },
  { id: "inventeur", nom: "Inventeur (atelier d'innovation)", talent: "technique", salaire: 400, minAge: 20, talentRequis: true },
  { id: "chercheur", nom: "Chercheur à l'université", talent: "etudes", salaire: 420, minAge: 22, talentRequis: true },
  { id: "infirmier-chef", nom: "Infirmier chef", talent: "soin", salaire: 360, minAge: 20, talentRequis: true },
  { id: "grand-pasteur", nom: "Pasteur d'une grande église (vedette)", talent: "parole", salaire: 420, minAge: 28, talentRequis: true, religion: true },
];
const NEEDS = {
  telephone: [ids => SHOP.some(x => x.type === "telephone" && ids.includes(x.id)), "Il faut un téléphone pour ce métier (boutique, onglet Téléphones)."],
  moto: [ids => ids.includes("moto"), "Il faut acheter une moto pour ce métier (boutique, onglet Véhicules)."],
  "deux-roues": [ids => ids.includes("moto") || ids.includes("velo"), "Il faut une moto ou un vélo pour livrer (boutique, onglet Véhicules)."],
  voiture: [ids => ids.includes("voiture-occasion") || ids.includes("voiture-neuve"), "Il faut sa propre voiture pour ce métier (boutique, onglet Véhicules)."],
  "tenue-sport": [ids => ids.includes("tenue-sport"), "Il faut une tenue de sport (boutique, onglet Sport)."],
};
// owned = identifiants des objets possédés (null = ne pas vérifier, pour les anciens appels)
export function cannotApply(job, age, diplomas, talents = [], owned = null) {
  if (!job) return "Métier inconnu.";
  if (job.besoin && owned && NEEDS[job.besoin] && !NEEDS[job.besoin][0](owned)) return NEEDS[job.besoin][1];
  if (job.besoin && owned && (job.besoin === "moto" || job.besoin === "voiture") && !diplomas.includes("permis")) return "Il faut d'abord le permis de conduire (auto-école).";
  if (job.talentRequis && !talents.includes(job.talent)) return `Carrière réservée aux talents découverts : ${(TALENTS.find(t => t.id === job.talent) || {}).label || job.talent}.`;
  if (job.elu) return "Ce poste s'obtient par élection.";
  if (job.formation && !diplomas.includes(job.formation)) return `Il faut d'abord le diplôme : ${job.diplome}.`;
  if (job.etudesMin && eduRank(eduLevel(diplomas)) < eduRank(job.etudesMin)) return `Niveau d'études demandé : ${eduLabel(job.etudesMin)}.`;
  if (age < job.minAge) return `Ce métier est ouvert dès ${job.minAge} ans.`;
  return null;
}
export function payFor(job, talents, diplomas = []) {
  const t = talents.find(x => x.talent === job.talent && x.discovered), e = EDU_LEVELS[eduRank(eduLevel(diplomas))];
  return { montant: Math.round(job.salaire * (t ? 1 + TALENT_BONUS : 1) * (1 + e.bonus)), bonus: !!t, etudes: e.bonus };
}
export function cannotWork(job, age, energy, lastShift, now = Date.now()) {
  if (!job) return "Choisis d'abord un métier.";
  if (age < job.minAge) return `Ce métier est ouvert dès ${job.minAge} ans.`;
  if (lastShift && now - lastShift < SHIFT_HOURS * 36e5) return `Prochaine journée de travail dans ${Math.ceil((lastShift + SHIFT_HOURS * 36e5 - now) / 36e5)} h.`;
  if (energy < SHIFT_ENERGY) return "Trop fatigué pour travailler : repose-toi ou mange.";
  return null;
}
export function workView(jobId, lastShift, now = Date.now()) {
  return { metiers: JOBS, metier: jobId || null, prochainTravail: lastShift ? lastShift + SHIFT_HOURS * 36e5 : null, fatigueTravail: SHIFT_ENERGY };
}

// ---------------------------------------------------------------- école et diplômes
// Une année d'études = un nombre de cours. Un cours toutes les STUDY_HOURS heures réelles, il fatigue un peu.
// En fin d'année, la moyenne des cours doit atteindre PASS_MARK, sinon on redouble.
// Primaire et secondaire : payés par les parents. Université : frais par année, payés par cours.
export const STUDY_HOURS = 4;
export const STUDY_ENERGY = 15;
export const PASS_MARK = 55;
export const FORMATIONS = [
  { id: "primaire", nom: "École primaire", diplome: "Certificat d'études primaires", annees: 6, coursParAn: 6, minAge: 6, requis: null, fraisAn: 0, parents: true },
  { id: "secondaire", nom: "École secondaire (humanités)", diplome: "Diplôme d'État", annees: 6, coursParAn: 6, minAge: 11, requis: "primaire", fraisAn: 0, parents: true },
  { id: "medecine", nom: "Faculté de médecine (UNIKIN)", diplome: "Doctorat en médecine", annees: 7, coursParAn: 10, minAge: 17, requis: "secondaire", fraisAn: 2000, talent: "soin" },
  { id: "ingenieur", nom: "Polytechnique", diplome: "Diplôme d'ingénieur civil", annees: 5, coursParAn: 10, minAge: 17, requis: "secondaire", fraisAn: 1800, talent: "technique" },
  { id: "droit", nom: "Faculté de droit", diplome: "Licence en droit", annees: 5, coursParAn: 10, minAge: 17, requis: "secondaire", fraisAn: 1500, talent: "parole" },
  { id: "commerce", nom: "Institut de commerce", diplome: "Graduat en gestion", annees: 3, coursParAn: 10, minAge: 17, requis: "secondaire", fraisAn: 1200, talent: "commerce" },
  { id: "permis", nom: "Auto-école (code de la route et conduite)", diplome: "Permis de conduire", annees: 1, coursParAn: 4, minAge: 18, requis: null, fraisAn: 1000 },
];
export const courseFee = f => Math.ceil(f.fraisAn / f.coursParAn);
// 28/12 : formations courtes (métiers manuels) : un an, 4 cours, et le métier qualifié qui va avec
FORMATIONS.push(
  { id: "f-securite", nom: "Formation d'agent de sécurité", diplome: "Certificat d'agent de sécurité", annees: 1, coursParAn: 4, minAge: 18, requis: null, fraisAn: 200, talent: "sport" },
  { id: "f-couture", nom: "Atelier de couture", diplome: "Certificat de couture", annees: 1, coursParAn: 4, minAge: 16, requis: null, fraisAn: 400, talent: "art" },
  { id: "f-coiffure", nom: "École de coiffure", diplome: "Certificat de coiffure", annees: 1, coursParAn: 4, minAge: 16, requis: null, fraisAn: 400, talent: "art" },
  { id: "f-cuisine", nom: "École hôtelière (cuisine)", diplome: "Certificat de cuisine", annees: 1, coursParAn: 4, minAge: 16, requis: null, fraisAn: 500, talent: "cuisine" },
  { id: "f-mecanique", nom: "Centre de formation en mécanique", diplome: "Certificat de mécanique auto", annees: 1, coursParAn: 4, minAge: 17, requis: "primaire", fraisAn: 600, talent: "technique" },
  { id: "f-electricite", nom: "Centre de formation en électricité", diplome: "Certificat d'électricien", annees: 1, coursParAn: 4, minAge: 17, requis: "primaire", fraisAn: 600, talent: "technique" },
  { id: "f-telephones", nom: "Atelier de réparation de téléphones", diplome: "Certificat de réparateur", annees: 1, coursParAn: 4, minAge: 16, requis: "primaire", fraisAn: 700, talent: "technique" },
);
JOBS.push(
  { id: "agent-securite", nom: "Agent de sécurité", talent: "sport", salaire: 130, minAge: 18, formation: "f-securite", diplome: "Certificat d'agent de sécurité" },
  { id: "couturier", nom: "Couturier dans un atelier", talent: "art", salaire: 160, minAge: 16, formation: "f-couture", diplome: "Certificat de couture" },
  { id: "coiffeur", nom: "Coiffeur dans un salon", talent: "art", salaire: 160, minAge: 16, formation: "f-coiffure", diplome: "Certificat de coiffure" },
  { id: "cuisinier-qualifie", nom: "Cuisinier qualifié au restaurant", talent: "cuisine", salaire: 200, minAge: 17, formation: "f-cuisine", diplome: "Certificat de cuisine" },
  { id: "mecanicien-qualifie", nom: "Mécanicien qualifié", talent: "technique", salaire: 220, minAge: 18, formation: "f-mecanique", diplome: "Certificat de mécanique auto" },
  { id: "electricien", nom: "Électricien", talent: "technique", salaire: 220, minAge: 18, formation: "f-electricite", diplome: "Certificat d'électricien" },
  { id: "reparateur-tel", nom: "Réparateur de téléphones", talent: "technique", salaire: 240, minAge: 17, formation: "f-telephones", diplome: "Certificat de réparateur", besoin: "telephone" },
);
// 28/12 : aptitudes données par la nourriture (0 à 100). Elles s'usent : 10 points par jour réel sans manger ce qu'il faut.
export const APTITUDES = [
  { id: "ecoute", nom: "Écoute", icone: "👂", aide: "Il comprend et suit mieux tes consignes." },
  { id: "force", nom: "Force", icone: "💪", aide: "Il tient mieux au travail." },
  { id: "esprit", nom: "Esprit", icone: "🧠", aide: "Il apprend et réfléchit mieux." },
];
export const APT_DECAY_PER_DAY = 10, APT_DECAY_LESSON = 7;   // 29/12 : leçon Zandoboss « Bien manger » acquise = 7 points par jour
export function aptitudesAt(row, now = Date.now(), lecon = false) {
  const d = row && row.maj_le ? Math.max(0, (now - row.maj_le) / DAY * (lecon ? APT_DECAY_LESSON : APT_DECAY_PER_DAY)) : 0;
  return Object.fromEntries(APTITUDES.map(a => [a.id, Math.max(0, Math.round(((row && row[a.id]) || 0) - d))]));
}
export function aptitudesAfterMeal(row, item, now = Date.now(), lecon = false) {
  const cur = aptitudesAt(row, now, lecon), g = (item && item.apt) || {};
  return Object.fromEntries(APTITUDES.map(a => [a.id, Math.min(100, cur[a.id] + (g[a.id] || 0))]));
}
// arrivee : date d'arrivée du personnage (le premier mois est offert). Sans arrivée connue (démo), jamais bloqué.
export function energyPassView(fin, now = Date.now(), arrivee = null) {
  const offertFin = arrivee ? passGraceEnd(arrivee) : null;
  const finEff = Math.max(fin || 0, offertFin || 0), actif = !!fin && fin > now, couvert = finEff > now;
  return { ...ENERGY_PASS, makuta: ENERGY_PASS.usd * USD_UNITS, actif, fin: actif ? fin : null, joursRestants: couvert ? Math.ceil((finEff - now) / DAY) : 0,
    offert: !actif && couvert, bloque: !!arrivee && !couvert, finCouverture: finEff || null, prixLocal: moneyIn(ENERGY_PASS.usd * USD_UNITS) };
}
export function passBlocked(path, method, pass) { return pass && pass.bloque && method === "POST" && !path.startsWith("/api/admin/") && !PASS_FREE_PATHS.includes(path) ? PASS_BLOCK_TEXT : null; }

export function cannotEnroll(f, age, diplomas, current) {
  if (!f) return "Formation inconnue.";
  if (current) return "Termine d'abord ta formation en cours.";
  if (diplomas.includes(f.id)) return "Tu as déjà ce diplôme.";
  if (age < f.minAge) return `Inscription possible dès ${f.minAge} ans.`;
  if (f.requis && !diplomas.includes(f.requis)) return `Il faut d'abord : ${FORMATIONS.find(x => x.id === f.requis).diplome}.`;
  return null;
}

// un cours : renvoie la nouvelle inscription et, éventuellement, la fin d'année ou le diplôme
export function attendCourse(f, enr, talents, makuta, energy, now, r, aide = LAWS.budget.ecole) {
  if (enr.dernier && now - enr.dernier < STUDY_HOURS * 36e5) return { error: `Prochain cours dans ${Math.ceil((enr.dernier + STUDY_HOURS * 36e5 - now) / 36e5)} h.` };
  if (energy < STUDY_ENERGY) return { error: "Trop fatigué pour aller en cours : repose-toi ou mange." };
  const brut = f.parents ? 0 : courseFee(f), etat = stateShare(brut, aide), fee = brut - etat;   // une part payée par l'État si le budget voté le prévoit
  if (makuta < fee) return { error: `Pas assez d'argent pour les frais du cours (${fmtMakuta(fee)}).` };
  const has = id => talents.some(t => t.talent === id && t.discovered);
  const note = Math.min(100, Math.round(42 + r() * 40 + (has("etudes") ? 14 : 0) + (f.talent && has(f.talent) ? 8 : 0)));
  const e = { ...enr, cours: enr.cours + 1, points: enr.points + note, dernier: now };
  let message = `Cours suivi : note ${note}/100.`, fin = null;
  if (e.cours >= f.coursParAn) {
    const moy = Math.round(e.points / e.cours);
    if (moy >= PASS_MARK) {
      if (e.annee >= f.annees) { fin = { diplome: f.id, note: moy }; message = `Diplôme obtenu : ${f.diplome} (moyenne ${moy}/100) !`; }
      else { message = `Année ${e.annee} réussie avec ${moy}/100. Passage en année ${e.annee + 1}.`; e.annee++; }
    } else message = `Année ${e.annee} ratée (${moy}/100) : il faut redoubler.`;
    e.cours = 0; e.points = 0;
  }
  return { enr: e, fee, etat, note, message, fin };
}

export function schoolView(enr, diplomas, now = Date.now()) {
  return {
    formations: FORMATIONS.map(f => ({ ...f, fraisCours: f.parents ? 0 : courseFee(f) })),
    diplomes: diplomas,
    enCours: enr ? { ...enr, prochainCours: enr.dernier ? enr.dernier + STUDY_HOURS * 36e5 : null } : null,
    fatigueCours: STUDY_ENERGY, moyenneRequise: PASS_MARK,
  };
}

// ---------------------------------------------------------------- familles de joueurs
// Un bébé naît chez un parent joueur qui accepte d'accueillir des enfants (sinon dans une famille du jeu).
// Jusqu'à 18 ans, le parent verse chaque jour l'entretien de l'enfant ; s'il ne peut pas payer, l'enfant en souffre.
// Devenu adulte, l'enfant reverse FAMILY_SHARE de chaque salaire à ses parents.
export const SUPPORT_PER_DAY = 60;      // makuta par jour réel (3 e-makuta)
export const FAMILY_SHARE = 0.10;
export const HOST_MIN_AGE = 20;
export const MAX_CHILDREN = 4;
export function supportDue(lastPaid, bornAt, now = Date.now()) {
  const from = lastPaid || bornAt, days = Math.floor((now - from) / DAY);
  return { days, due: days * SUPPORT_PER_DAY, next: from + (days + 1) * DAY };
}
// effet d'un entretien impayé : bonheur et santé baissent
export function unpaidEffect(days) { return { bonheur: 12 * days, sante: 4 * days }; }
// L'enfant se souvient d'avoir été négligé : devenu adulte, il reverse moins à ses parents (10 % → 2 % après 7 jours de négligence).
export function familyShareRate(neglectDays = 0) { return FAMILY_SHARE - 0.08 * Math.min(1, neglectDays / NEGLECT_DANGER_DAYS); }
export function familyShare(amount, neglectDays = 0) { return Math.round(amount * familyShareRate(neglectDays)); }
// Un enfant dont on ne s'occupe pas (entretien impayé, faim) peut voler pour survivre, dès NEGLECT_STEAL_AGE ans.
// C'est au joueur réel responsable de s'assurer qu'il ne manque de rien.
// ---------------------------------------------------------------- réputation et mariage
// La réputation (−100 à +100) : le quartier se souvient de ce que fait le personnage.
export const REP = { crimeAttrape: -15, crimeRumeur: -5, prison: -20, travail: 1, mariage: 10, divorce: -5, negligence: -5 };
export const REP_BAD = -30, REP_GOOD = 40;
export function repLabel(r) { return r >= REP_GOOD ? "respecté" : r >= 10 ? "bien vu" : r > REP_BAD ? "inconnu" : r > -60 ? "mal vu" : "réputé voleur"; }
export const repDiscount = r => r >= REP_GOOD ? 0.8 : 1;   // les gens respectés ont des prix au maquis
// Mariage entre deux joueurs adultes : la dot est payée par la famille du marié (ses parents joueurs s'ils le peuvent, sinon lui-même)
// et versée aux parents de la mariée (sinon à la mariée).
export const DOT_MAKUTA = 1200;   // 60 e-makuta
export const MARRY_MIN_AGE = 18;
export function cannotMarry(a, b, ageA, ageB) {
  if (!b) return "Joueur introuvable (vérifie son pseudo).";
  if (a.id === b.id) return "Tu ne peux pas t'épouser toi-même.";
  if (b.mort_le) return "Ce personnage est mort.";
  if (ageA < MARRY_MIN_AGE || ageB < MARRY_MIN_AGE) return `Le mariage est possible à partir de ${MARRY_MIN_AGE} ans.`;
  if (a.conjoint_id || b.conjoint_id) return "L'un de vous est déjà marié.";
  if (a.sexe === b.sexe) return "La dot se verse entre la famille du marié et celle de la mariée : il faut un homme et une femme.";
  if (a.pere_id && (a.pere_id === b.pere_id || a.mere_id === b.mere_id)) return "Vous êtes de la même famille.";
  return null;
}
// ---------------------------------------------------------------- vague 4 : petits boulots, logement, annonces
// Petits boulots de rue : sans patron ni diplôme, payés tout de suite. Personne n'est bloqué sans revenu.
export const STREET_JOBS = [
  { id: "cireur", nom: "Cireur de chaussures", icone: "👞", gain: [30, 70], minAge: 10, energie: 15 },
  { id: "eau", nom: "Vendeur d'eau en sachet", icone: "💧", gain: [40, 80], minAge: 10, energie: 20 },
  { id: "porteur", nom: "Porteur au marché", icone: "📦", gain: [60, 110], minAge: 14, energie: 30 },
  { id: "lavage", nom: "Laveur de voitures", icone: "🚿", gain: [50, 100], minAge: 14, energie: 25 },
];
export const STREET_COOLDOWN_H = 3;   // un petit boulot toutes les 3 heures réelles
export function cannotStreetJob(j, age, energy, last, now = Date.now()) {
  if (!j) return "Petit boulot inconnu.";
  if (age < j.minAge) return `Possible dès ${j.minAge} ans.`;
  if (energy < j.energie) return "Trop fatigué : repose-toi d'abord.";
  if (last && now - last < STREET_COOLDOWN_H * 36e5) return `Prochain petit boulot dans ${Math.ceil((last + STREET_COOLDOWN_H * 36e5 - now) / 6e4)} min.`;
  return null;
}
// Logement : à partir de 18 ans on loue (loyer prélevé chaque semaine réelle) ou on achète sa parcelle.
// Un loyer impayé = expulsion (retour chez les parents) et réputation en baisse.
// RENT (loyer par commune) est défini plus bas, avec COMMUNES
export const HOUSE_WEEKS = 40;          // une parcelle coûte 40 semaines de loyer
export const HOUSING_MIN_AGE = 18;
export const rentOf = q => RENT[q] || 350;
export const houseOf = q => rentOf(q) * HOUSE_WEEKS;
export function rentDue(paidUntil, now = Date.now()) {
  if (!paidUntil || now < paidUntil) return 0;
  return 1 + Math.floor((now - paidUntil) / (7 * DAY));   // semaines dues
}
// Marché aux annonces : les joueurs se vendent leurs objets ; 5 % de taxe sur la vente pour la ville.
export const SALE_TAX = 0.05;
// ---------------------------------------------------------------- vague 5 : le destin
// Une fois par jour réel, le destin peut frapper : maladie, pluie, cadeau... (montants en makuta)
export const LIFE_EVENTS = [
  { id: "paludisme", icone: "🦟", texte: "a attrapé le paludisme : il faut se soigner au centre de santé", sante: -35, energie: -30, p: .16 },
  { id: "inondation", icone: "🌧️", texte: "la pluie a inondé la maison, il a fallu réparer", bonheur: -10, makuta: [-150, -50], p: .12 },
  { id: "coupure", icone: "🔌", texte: "coupure de courant toute la soirée dans le quartier", bonheur: -5, p: .14 },
  { id: "accident", icone: "🛵", texte: "petit accident de moto-taxi, quelques bleus", sante: -20, p: .06 },
  { id: "oncle", icone: "🎁", texte: "un oncle de Mbandaka a envoyé un cadeau", makuta: [100, 400], bonheur: 8, p: .08 },
  { id: "fete", icone: "🎉", texte: "grande fête dans le quartier, tout le monde a dansé", bonheur: 12, p: .12 },
  { id: "dette", icone: "🤝", texte: "un ami a remboursé une vieille dette", makuta: [60, 200], p: .06 },
  { id: "vol", icone: "👜", texte: "s'est fait voler son argent dans la rue", makuta: [-200, -60], bonheur: -6, p: .05 },
  { id: "entraide", icone: "🫶", texte: "a aidé un voisin dans le besoin, le quartier en parle en bien", bonheur: 8, rep: 3, p: .08, camp: "bon" },
  { id: "arnaque", icone: "🃏", texte: "a arnaqué un passant au marché, sa réputation en prend un coup", makuta: [80, 250], rep: -4, p: .08, camp: "mauvais" },
];
export const EVENT_EVERY_H = 20;
export function drawEvent(r = Math.random, ctx = {}) {
  if (!(SET.destin > 0)) return null;
  const Q = communeOf(ctx.quartier), mult = { ...((Q && Q.risques) || {}) };
  if (ctx.moustiquaire) mult.paludisme = (mult.paludisme || 1) / 3;   // moustiquaire achetée à la pharmacie
  // le quartier change QUELS événements arrivent, pas leur fréquence totale
  const list = LIFE_EVENTS.filter(e => !e.camp || e.camp === ctx.camp);
  const base = list.reduce((t, e) => t + e.p, 0), w = list.map(e => e.p * (mult[e.id] || 1)), k = base / w.reduce((t, v) => t + v, 0);
  let x = r() / SET.destin;
  for (let i = 0; i < list.length; i++) { const pe = w[i] * k; if (x < pe) return list[i]; x -= pe; }
  return null;   // journée calme
}
export function eventMoney(e, r = Math.random) { return e.makuta ? Math.round(e.makuta[0] + r() * (e.makuta[1] - e.makuta[0])) : 0; }
// Album de vie : le résumé d'une vie, montré à la mort et partageable
export function lifeAlbum(a) {
  const L = [];
  L.push(`${a.prenom} ${a.nom}, ${a.age} an${a.age > 1 ? "s" : ""}, ${a.quartier && a.quartier !== "Kinshasa" ? "de " + a.quartier + ", " : "de "}Kinshasa.`);
  if (a.metier) L.push(`Métier : ${a.metier}.`);
  if (a.diplomes) L.push(`${a.diplomes} diplôme${a.diplomes > 1 ? "s" : ""} obtenu${a.diplomes > 1 ? "s" : ""}.`);
  if (a.talents && a.talents.length) L.push(`Talents découverts : ${a.talents.join(", ")}.`);
  L.push(a.conjoint ? `Marié${a.sexe === "F" ? "e" : ""} à ${a.conjoint}.` : "Jamais marié" + (a.sexe === "F" ? "e" : "") + ".");
  L.push(a.enfants ? `${a.enfants} enfant${a.enfants > 1 ? "s" : ""}.` : "Pas d'enfant.");
  if (a.entreprises) L.push(`${a.entreprises} entreprise${a.entreprises > 1 ? "s" : ""} fondée${a.entreprises > 1 ? "s" : ""}.`);
  if (a.crimes) L.push(`${a.crimes} infraction${a.crimes > 1 ? "s" : ""} à la police.`);
  L.push(`Réputation : ${repLabel(a.reputation || 0)}. Fortune laissée : ${fmtMakuta(a.fortune || 0)}.`);
  L.push(`Cause de la mort : ${a.cause}.`);
  return L;
}
export const NEGLECT_STEAL_AGE = 8;
// Après 7 jours réels de négligence (cumulés), l'enfant est en danger de mort : sa santé chute vite.
export const NEGLECT_DANGER_DAYS = 7, NEGLECT_DANGER_HEALTH = 15;

// ---------------------------------------------------------------- mort et héritage
// La mort est définitive. Quand la santé tombe à 0, le personnage meurt et sa fortune est partagée :
// 20 % gardés par le joueur pour sa prochaine vie, 10 % de frais de succession pour la ville,
// 70 % aux héritiers (enfants et parents vivants à parts égales ; sinon le conjoint ; sinon la ville).
export const ESTATE = { report: 0.20, ville: 0.10, heritiers: 0.70 };
export function splitEstate(total, heirs) {
  const report = Math.floor(total * ESTATE.report), ville = Math.floor(total * ESTATE.ville);
  const pot = total - report - ville, each = heirs > 0 ? Math.floor(pot / heirs) : 0;
  return { report, ville: ville + (pot - each * heirs), each, heritiers: each * heirs };
}
export function deathCause(needs, neglectDays = 0, vieux = false) {
  if (needs.health > 0) return null;
  if (vieux) return "vieillesse";
  if (neglectDays >= NEGLECT_DANGER_DAYS) return "négligé par sa famille";
  return needs.hunger < 15 ? "mort de faim" : "maladie non soignée";
}
export function neglectStealChance(unpaidDays, hunger) {
  if (unpaidDays < 1) return 0;
  return Math.min(0.9, (0.12 * unpaidDays + (hunger < 30 ? 0.15 : 0)) * SET.vol);
}

// ---------------------------------------------------------------- lancement du jeu
// Règle du 26/11 : le jeu démarre quand l'administrateur appuie sur « Lancer le jeu ». Le bouton n'est cliquable
// qu'une fois 100 personnages réels inscrits par de vraies personnes et au moins 10 entreprises ouvertes (pas de démarrage automatique).
// Pour ajouter une condition plus tard : une ligne ici, et son compteur côté serveur (launchCounts).
export const LAUNCH_RULES = [
  { id: "joueurs", label: "Personnages réels inscrits par de vraies personnes", min: 100 },
  { id: "entreprises", label: "Entreprises ouvertes", min: 10 },
];
// counts : { parents, investisseurs, entreprises } ; openingDate : date fixée par l'administrateur (ms) ou null
export function launchStatus(counts, startedAt, openingDate = null, now = Date.now()) {
  const c = { ...counts };
  const conditions = LAUNCH_RULES.map(r => ({ ...r, actuel: c[r.id] || 0, ok: (c[r.id] || 0) >= r.min }));
  return { demarre: !!startedAt, demarreLe: startedAt || null, dateOuverture: openingDate || null, pret: conditions.every(x => x.ok), manuel: true, conditions };
}
// avant le lancement, tout le monde peut s'inscrire (pré-inscription) : il faut 100 vrais inscrits pour pouvoir lancer
export function canSignupBeforeLaunch(formule) { return OFFERS.some(o => o.id === formule); }

// ---------------------------------------------------------------- entreprises
// prix en makuta (20 makuta = 1 e-makuta). Les recettes et les embauches viendront à l'étape suivante.
// recette : ce que la caisse gagne seule par jour réel ; job/salaire : le poste proposé aux autres joueurs ; places : employés maximum
export const COMPANY_TYPES = [
  { id: "salon", nom: "Salon de coiffure", icone: "💇🏾", prix: 16000, recette: 480, job: "coiffeur", poste: "Coiffeur", talent: "art", salaire: 160, places: 2, desc: "Coiffure et tresses dans ton quartier." },
  { id: "boutique", nom: "Boutique", icone: "🏪", prix: 20000, recette: 600, job: "vendeur", poste: "Vendeur en boutique", talent: "commerce", salaire: 150, places: 2, desc: "Vente de produits de tous les jours." },
  { id: "maquis", nom: "Maquis", icone: "🍲", prix: 30000, recette: 900, job: "cuisinier", poste: "Cuisinier", talent: "cuisine", salaire: 170, places: 3, desc: "Restaurant populaire : les joueurs viennent y manger." },
  { id: "taxi", nom: "Taxi", icone: "🚕", prix: 50000, recette: 1500, job: "chauffeur", poste: "Chauffeur de taxi", talent: "sport", salaire: 190, places: 2, desc: "Les joueurs paient leurs courses en ville à ton taxi." },
  { id: "pharmacie", nom: "Pharmacie", icone: "💊", prix: 100000, recette: 3000, job: "pharmacien", poste: "Vendeur en pharmacie", talent: "soin", salaire: 220, places: 3, desc: "Médicaments pour soigner les joueurs malades." },
  { id: "ecole", nom: "École privée", icone: "🏫", prix: 400000, recette: 12000, job: "professeur", poste: "Professeur", talent: "etudes", salaire: 300, places: 6, desc: "Accueille des élèves et emploie des enseignants." },
  { id: "supermarche", nom: "Supermarché", icone: "🛒", prix: 800000, recette: 24000, job: "caissier", poste: "Caissier", talent: "commerce", salaire: 240, places: 8, desc: "Grand magasin qui approvisionne la ville." },
  { id: "hotel", nom: "Hôtel", icone: "🏨", prix: 1600000, recette: 48000, job: "receptionniste", poste: "Réceptionniste", talent: "parole", salaire: 260, places: 10, desc: "Chambres, restaurant et salles de fête." },
  // 30/11 : activités ajoutées, ouvertes seulement quand l'administrateur active « Nouvelles règles des entreprises »
  { id: "boulangerie", nouveau: true, nom: "Boulangerie", icone: "🥖", prix: 24000, recette: 720, job: "boulanger", poste: "Boulanger", talent: "cuisine", salaire: 160, places: 3, desc: "Pain et beignets chaque matin pour le quartier." },
  { id: "couture", nouveau: true, nom: "Atelier de couture", icone: "🧵", prix: 14000, recette: 420, job: "couturier", poste: "Couturier", talent: "art", salaire: 150, places: 3, desc: "Pagnes, costumes et retouches sur mesure." },
  { id: "mobilemoney", nouveau: true, nom: "Kiosque mobile money et crédit", icone: "📲", prix: 12000, recette: 380, job: "agent-mm", poste: "Agent mobile money", talent: "commerce", salaire: 140, places: 2, desc: "Dépôts, retraits et unités pour tout le quartier." },
  { id: "garage", nouveau: true, nom: "Garage mécanique", icone: "🔧", prix: 40000, recette: 1200, job: "mecanicien", poste: "Mécanicien", talent: "technique", salaire: 200, places: 4, desc: "Répare voitures, motos et taxis." },
  { id: "quincaillerie", nouveau: true, nom: "Quincaillerie", icone: "🧱", prix: 60000, recette: 1800, job: "vendeur-quinc", poste: "Vendeur en quincaillerie", talent: "commerce", salaire: 180, places: 3, desc: "Ciment, tôles, outils : tout pour construire." },
  { id: "menuiserie", nouveau: true, nom: "Menuiserie", icone: "🪚", prix: 35000, recette: 1050, job: "menuisier", poste: "Menuisier", talent: "technique", salaire: 180, places: 4, desc: "Meubles, portes et fenêtres pour les maisons." },
  { id: "agriculture", nouveau: true, nom: "Ferme et élevage", icone: "🌾", prix: 45000, recette: 1350, job: "agriculteur", poste: "Agriculteur", talent: "sport", salaire: 150, places: 6, desc: "Maïs, manioc, poulets et porcs pour nourrir la ville." },
  { id: "transport", nouveau: true, nom: "Transport en commun", icone: "🚌", prix: 150000, recette: 4500, job: "chauffeur-bus", poste: "Chauffeur de bus", talent: "sport", salaire: 200, places: 8, desc: "Bus et fula-fula sur les grandes lignes de Kinshasa." },
  { id: "construction", nouveau: true, nom: "Entreprise de construction", icone: "🏗️", prix: 300000, recette: 9000, job: "macon", poste: "Maçon", talent: "technique", salaire: 220, places: 12, desc: "Construit maisons et immeubles pour les joueurs." },
  { id: "clinique", nouveau: true, nom: "Clinique privée", icone: "🏥", prix: 500000, recette: 15000, job: "infirmier", poste: "Infirmier", talent: "soin", salaire: 280, places: 10, desc: "Consultations, maternité et urgences." },
  { id: "securite", nouveau: true, nom: "Société de gardiennage", icone: "🛡️", prix: 80000, recette: 2400, job: "gardien", poste: "Agent de sécurité", talent: "sport", salaire: 170, places: 10, desc: "Protège maisons, magasins et bureaux." },
  { id: "station", nouveau: true, nom: "Station-service", icone: "⛽", prix: 400000, recette: 12000, job: "pompiste", poste: "Pompiste", talent: "commerce", salaire: 190, places: 6, desc: "Carburant pour voitures, motos et camions." },
  { id: "imprimerie", nouveau: true, nom: "Imprimerie et cybercafé", icone: "🖨️", prix: 30000, recette: 900, job: "imprimeur", poste: "Opérateur d'imprimerie", talent: "etudes", salaire: 160, places: 3, desc: "Impressions, photocopies et internet." },
  { id: "nettoyage", nouveau: true, nom: "Société de nettoyage", icone: "🧹", prix: 18000, recette: 540, job: "agent-nettoyage", poste: "Agent d'entretien", talent: "sport", salaire: 130, places: 8, desc: "Nettoie bureaux, hôtels et marchés." },
];
// secteurs proposés à l'inscription d'une PME ou d'une grande entreprise (l'ouverture coûte au plus la moitié de l'investissement)
export function sectorsFor(offer, actif) {
  if (!offer || !offer.employes) return [];
  const budget = offer.usd * USD_UNITS / 2;
  return COMPANY_TYPES.filter(t => t.prix <= budget && (actif || !t.nouveau)).map(t => ({ id: t.id, nom: t.nom, icone: t.icone, prix: t.prix, desc: t.desc }));
}
// la caisse se remplit seule pendant 7 jours au plus : au-delà, le patron doit passer encaisser
export const COMPANY_CAP_DAYS = 7;
// chaque journée d'un employé rapporte à la caisse son salaire + 60 % (le salaire est payé par la caisse)
export const EMPLOYEE_YIELD = 1.6;
export const RESELL_RATE = 0.5;      // revendre un objet : la moitié de son prix
export const TAXI_FARE = 200;        // course en taxi dans Kinshasa (10 e-makuta)
export const TAXI_ENERGY = 5;
// KINSHASA_QUARTIERS est défini plus bas, avec COMMUNES
export const OTHER_CITIES = ["Lubumbashi", "Goma", "Kisangani", "Matadi"];
export function companyAccrue(e, now = Date.now()) {
  const t = COMPANY_TYPES.find(x => x.id === e.type), since = e.maj_le || e.cree_le;
  const days = Math.max(0, now - since) / 864e5, capped = Math.min(days, COMPANY_CAP_DAYS);
  const gain = Math.floor((t ? t.recette : 0) * capped);
  return { caisse: (e.caisse || 0) + gain, maj_le: now, plein: days >= COMPANY_CAP_DAYS };
}
// un emploi dans l'entreprise d'un joueur, au format des métiers
export function companyJob(e) {
  const t = COMPANY_TYPES.find(x => x.id === e.type);
  return t && { id: t.job, nom: `${t.poste} · ${e.nom}`, talent: t.talent, salaire: t.salaire, minAge: 18, entreprise: e.id };
}
export const COMPANY_MIN_AGE = 18;
export function cannotOpenCompany(type, age, makuta) {
  if (!type) return "Type d'entreprise inconnu.";
  if (age < COMPANY_MIN_AGE) return `Il faut avoir ${COMPANY_MIN_AGE} ans pour ouvrir une entreprise.`;
  if (makuta < type.prix) return `Il te faut ${fmtMakuta(type.prix)} pour ouvrir ce commerce.`;
  return null;
}
export function companyName(type, ownerLastName, name) {
  const n = String(name || "").trim().slice(0, 40);
  return n.length >= 2 ? n : `${type.nom} ${ownerLastName}`;
}
export function companyView(list, extra = {}, now = Date.now()) {
  const deco = e => { const t = COMPANY_TYPES.find(x => x.id === e.type) || {}; return { ...e, typeNom: t.nom, icone: t.icone }; };
  return {
    types: COMPANY_TYPES, plafondJours: COMPANY_CAP_DAYS,
    miennes: list.map(e => { const a = companyAccrue(e, now); return { ...deco(e), caisse: a.caisse, plein: a.plein }; }),
    aVendre: (extra.aVendre || []).map(deco),
    offres: (extra.offres || []).map(e => ({ ...deco(e), emploi: companyJob(e) })),
  };
}

// ---------------------------------------------------------------- l'État et les services publics
// Les institutions sont celles d'un État comme la RDC ; les banques, assureurs et opérateurs sont des noms inventés pour le jeu.
export const STATE_ID = "etat";                    // compte du Trésor public dans le grand livre
export const TAX = { salaire: 0.05, recettes: 0.10, douane: 0.10 };   // IPR sur salaires, impôt sur les recettes, droits de douane
export const INSTITUTIONS = [
  { id: "presidence", nom: "Présidence de la République", icone: "🏛️", role: "Le Président est élu par les joueurs. Il nomme le gouvernement et fixe les grandes règles de la ville." },
  { id: "assemblee", nom: "Assemblée nationale", icone: "🗳️", role: "Les députés élus votent les lois du jeu : impôts, salaires publics, amendes." },
  { id: "senat", nom: "Sénat", icone: "📜", role: "Les sénateurs relisent les lois et représentent les villes." },
  { id: "gouvernement", nom: "Gouvernement et ministères", icone: "🏢", role: "Santé, éducation, transports : ils gèrent le budget payé par les impôts." },
  { id: "police", nom: "Police nationale", icone: "🚓", role: "Elle protège les joueurs, dresse les amendes et peut envoyer en prison. Elle recrute des policiers." },
  { id: "justice", nom: "Cours et tribunaux", icone: "⚖️", role: "Ils jugent les litiges entre joueurs et les infractions." },
  { id: "dgi", nom: "DGI (Direction générale des impôts)", icone: "🧾", role: "Elle prélève 5 % sur chaque salaire et 10 % sur les recettes des entreprises." },
  { id: "dgda", nom: "DGDA (douanes et accises)", icone: "🛃", role: "Elle prélève 10 % sur les produits importés, comme les téléphones, et plus tard sur les marchandises entre villes." },
  { id: "banque-centrale", nom: "Banque centrale", icone: "🏦", role: "Elle émet l'e-makuta, fixe le taux (1 $ = 5 e-makuta) et surveille les banques." },
];
// postes électifs : candidatures ouvertes, élections après le lancement
export const POSTS = [
  { id: "president", nom: "Président de la République", places: 1, minAge: 30 },
  { id: "senateur", nom: "Sénateur", places: 109, minAge: 30 },
  { id: "depute", nom: "Député national", places: 500, minAge: 25 },
];
// métiers publics, payés par le Trésor
export const PUBLIC_JOBS = [
  { id: "policier", nom: "Policier", talent: "sport", salaire: 200, minAge: 18, institution: "police" },
  { id: "agent-dgi", nom: "Agent des impôts (DGI)", talent: "commerce", salaire: 220, minAge: 21, institution: "dgi", formation: "commerce", diplome: "Licence en commerce" },
  { id: "douanier", nom: "Douanier (DGDA)", talent: "commerce", salaire: 220, minAge: 21, institution: "dgda" },
  { id: "agent-bc", nom: "Agent de la Banque centrale", talent: "etudes", salaire: 320, minAge: 23, institution: "banque-centrale", formation: "commerce", diplome: "Licence en commerce" },
];
JOBS.push(...PUBLIC_JOBS);
// banques commerciales : l'épargne rapporte des intérêts chaque jour réel
export const BANKS = [
  { id: "fleuve", nom: "Banque du Fleuve", icone: "🏦", taux: 0.002, desc: "Grande banque de la Gombe. 0,2 % d'intérêts par jour." },
  { id: "equateur", nom: "Banque de l'Équateur", icone: "🏦", taux: 0.0015, desc: "Agences dans tous les quartiers. 0,15 % par jour." },
  { id: "likelemba", nom: "Coopérative Likelemba", icone: "🤝", taux: 0.003, plafond: 200000, desc: "Épargne de quartier, 0,3 % par jour, jusqu'à 10 000 e-makuta." },
];
export function bankAccrue(acc, now = Date.now()) {
  const b = BANKS.find(x => x.id === acc.banque), days = Math.max(0, now - (acc.maj_le || now)) / 864e5;
  return Math.floor(acc.solde * (1 + (b ? b.taux : 0) * days));
}
// assurances : une semaine de couverture santé, les soins coûtent alors 20 %
export const INSURERS = [
  { id: "kongo-sante", nom: "Kongo Santé", icone: "🩺", prime: 1400, jours: 7, couverture: 0.8, desc: "Assurance santé : 70 e-makuta la semaine, 80 % des soins remboursés." },
  { id: "mutuelle", nom: "Mutuelle des Travailleurs", icone: "🛡️", prime: 1000, jours: 7, couverture: 0.6, desc: "Moins chère : 50 e-makuta la semaine, 60 % des soins remboursés." },
];
export const CARE = { prix: 2000, sante: 40 };
// accident de la route (règle validée le 25/11) : un choc fort dans la ville 3D blesse le personnage. La blessure compte
// dans sa santé côté serveur, et il ne peut plus travailler ni faire de petits boulots tant qu'il n'est pas soigné (soins payants).
export const ACCIDENT = { minKmh: 25, maxKmh: 300, sante: 25, bonheur: 8, santeMin: 5, attenteMin: 10 };
export const injuredBlocks = blessure => blessure ? "Tu es blessé (accident de la route) : va d'abord te soigner au centre de santé." : null;
export function accidentText(prenom, kmh, fem) { const e = fem ? "e" : ""; return `Accident : ${prenom} a été renversé${e} par une voiture à ${kmh} km/h. Blessé${e}, ${fem ? "elle" : "il"} doit se soigner au centre de santé avant de reprendre le travail.`; }    // consultation et médicaments au centre de santé
export function careCost(insuredUntil, insurerId, now = Date.now(), aide = LAWS.budget.sante) {
  const ins = insuredUntil && insuredUntil > now && INSURERS.find(x => x.id === insurerId);
  const brut = Math.round(CARE.prix * (ins ? 1 - ins.couverture : 1)), etat = stateShare(brut, aide);   // part de l'État votée au budget (santé)
  return { prix: brut - etat, etat, assure: !!ins };
}
// réseaux de communication : on achète du crédit chez un opérateur, un appel coûte 1 e-makuta et rend heureux
export const OPERATORS = [
  { id: "mbote", nom: "Mbote Télécom", couleur: "#e0603a" },
  { id: "kinnet", nom: "KinNet Mobile", couleur: "#2d7bff" },
  { id: "lisanga", nom: "Lisanga", couleur: "#4fc58a" },
];
export const RECHARGES = [200, 1000, 2000];         // en makuta (10, 50, 100 e-makuta)
export const CALL = { prix: 20, bonheur: 6 };
export function stateView(me, pub, now = Date.now()) {
  return {
    institutions: INSTITUTIONS, postes: POSTS.map(x => ({ ...x, caution: ELECTION_FEE[x.id], candidats: (pub.candidats || {})[x.id] || 0 })), campagneElec: ELECTION_CAMPAIGN, programmeMax: PROGRAMME_MAX, impots: TAX,
    tresor: pub.tresor || 0, masse: pub.masse || 0, tauxUsd: USD_TO_MAKUTA,
    banques: BANKS.map(b => { const a = (me.comptes || []).find(x => x.banque === b.id); return { ...b, solde: a ? bankAccrue(a, now) : 0 }; }),
    assureurs: INSURERS, assurance: me.assureJusqu && me.assureJusqu > now ? { id: me.assureur, jusqua: me.assureJusqu } : null,
    soins: { ...CARE, ...careCost(me.assureJusqu, me.assureur, now) },
    operateurs: OPERATORS, operateur: me.operateur || null, credit: me.credit || 0, recharges: RECHARGES, appel: CALL,
    candidature: me.candidature || null, metiersPublics: PUBLIC_JOBS, tva: LAWS.tva,
  };
}

// ---------------------------------------------------------------- élections
// Un vote tous les 6 mois réels après le démarrage du jeu. Le vote dure 7 jours et se termine à la date de l'élection.
export const ELECTION_EVERY = 182.5 * 864e5;
export const VOTE_DAYS = 7;
export const VOTER_MIN_AGE = 18;
export const ELECTED_PAY = { president: 1200, senateur: 600, depute: 500 };   // indemnité par journée de travail, payée par le Trésor
POSTS.forEach(x => JOBS.push({ id: "elu-" + x.id, nom: x.nom + " (élu)", talent: "parole", salaire: ELECTED_PAY[x.id], minAge: x.minAge, elu: true }));
// calendrier : la prochaine élection est enregistrée (date, numéro du cycle) ; le vote ouvre 7 jours avant
export function electionCalendar(nextDate, cycle, now = Date.now()) {
  if (!nextDate) return { cycle: 0, prochaine: null, ouvertureVote: null, voteOuvert: false };
  const open = nextDate - VOTE_DAYS * 864e5;
  return { cycle, prochaine: nextDate, ouvertureVote: open, voteOuvert: now >= open && now < nextDate };
}
// dépouillement : pour chaque poste, les candidats ayant le plus de voix prennent les sièges
export function tally(votes, candidates) {
  const out = {};
  for (const po of POSTS) {
    const c = candidates.filter(x => x.poste === po.id).map(x => ({ ...x, voix: votes.filter(v => v.poste === po.id && v.candidat_id === x.personnage_id).length }));
    out[po.id] = c.filter(x => x.voix > 0).sort((a, b) => b.voix - a.voix || a.le - b.le).slice(0, po.places);
  }
  return out;
}

// ---- campagne électorale (vague « élections », 25/11) : comme dans la vraie vie
// caution non remboursable versée à la CENI (Trésor), programme en une phrase, casier propre, réputation correcte
export const ELECTION_FEE = { president: 100000, senateur: 40000, depute: 20000 };   // 5 000, 2 000 et 1 000 e-makuta
export const PROGRAMME_MAX = 140;
export function cannotRun({ poste, age, makuta, prison, infractionsRecentes, reputation, programme, dejaCandidat } = {}) {
  const po = POSTS.find(x => x.id === poste); if (!po) return "Poste inconnu.";
  if (dejaCandidat) return "Tu es déjà candidat : retire-toi d'abord (la caution n'est pas rendue).";
  if (age < po.minAge) return `Il faut avoir ${po.minAge} ans pour être candidat au poste de ${po.nom.toLowerCase()}.`;
  if (prison) return "Impossible de se présenter depuis la prison.";
  if (infractionsRecentes > 0) return `Casier récent : il faut ${RECIDIVE.jours} jours sans infraction pour se présenter.`;
  if (reputation <= REP_BAD) return "Ta réputation est trop mauvaise : la CENI refuse ta candidature.";
  const t = String(programme || "").trim();
  if (t.length < 10 || t.length > PROGRAMME_MAX) return `Écris ton programme en une phrase (10 à ${PROGRAMME_MAX} caractères).`;
  if (/https?:|www\.|\d{6,}/i.test(t)) return "Pas de lien ni de numéro de téléphone dans le programme.";
  if (makuta < ELECTION_FEE[po.id]) return `La caution électorale de la CENI coûte ${fmtMakuta(ELECTION_FEE[po.id])} (non remboursable).`;
  return null;
}
// une fois par jour : meeting et affiches dans les quartiers (payés à la Régie). Le talent « parole » découvert aide.
export const ELECTION_CAMPAIGN = { cout: 2000, energie: 20, soutien: 10, bonusParole: 5, maxSoutien: 100 };
export function cannotCampaignElec({ candidat, energie, makuta, dejaAujourdhui, prison, voteFini } = {}) {
  if (!candidat) return "Il faut d'abord être candidat.";
  if (prison) return "Impossible de faire campagne depuis la prison.";
  if (voteFini) return "L'élection est passée.";
  if (dejaAujourdhui) return "Tu as déjà fait campagne aujourd'hui. Reviens demain.";
  if (energie < ELECTION_CAMPAIGN.energie) return "Trop fatigué pour un meeting : repose-toi ou mange.";
  if (makuta < ELECTION_CAMPAIGN.cout) return `Un meeting avec affiches coûte ${fmtMakuta(ELECTION_CAMPAIGN.cout)}.`;
  return null;
}
// les habitants du jeu (non joueurs) votent aussi, selon la campagne et la réputation du candidat
export const CITIZEN_WEIGHT = { president: 3, senateur: 2, depute: 1 };
export const citizenVotes = (c, poste) => Math.round((4 + (c.soutien || 0) * 2 + Math.max(0, c.rep || 0)) * (CITIZEN_WEIGHT[poste] || 1));
// résultat complet : voix des joueurs + voix des habitants, pourcentage par poste, élus
export function electionScores(votes, candidates) {
  const out = [];
  for (const po of POSTS) {
    const list = candidates.filter(x => x.poste === po.id).map(x => {
      const vj = votes.filter(v => v.poste === po.id && v.candidat_id === x.personnage_id).length;
      return { ...x, voixJoueurs: vj, voix: vj + citizenVotes(x, po.id) };
    }).sort((a, b) => b.voix - a.voix || a.le - b.le);
    const tot = list.reduce((t, x) => t + x.voix, 0) || 1;
    list.forEach((x, i) => { x.pct = Math.round(x.voix * 1000 / tot) / 10; x.elu = i < po.places; });
    out.push(...list);
  }
  return out;
}
export function resultLine(r, posteNom) { const e = r.sexe === "F" ? "e" : ""; return `${r.nom} ${r.elu ? "élu" + e : "battu" + e} (${posteNom.toLowerCase()}) avec ${r.voix} voix, soit ${String(r.pct).replace(".", ",")} %`; }

// ---------------------------------------------------------------- pouvoirs des élus et Parlement (validé le 25/11)
// Comme dans la vraie vie : le Président fixe la TVA par décret (dans des limites, au plus une fois par mois) et son
// gouvernement dépose le budget ; les députés (et les sénateurs) le votent. Les élus proposent aussi des lois (amendes,
// salaires publics). Un élu doit siéger : chaque journée de travail d'un député ou d'un sénateur est une séance au Parlement.
// Règle assouplie (25/11) : alerte à 30 % d'absences, mandat perdu au-delà de la moitié des séances, après 14 jours de mandat.
export const VAT_LIMITS = { min: 10, max: 20, delaiJours: 30 };
export function cannotSetVat({ president, taux, actuel, dernier, now = Date.now() } = {}) {
  if (!president) return "Seul le Président de la République fixe la TVA.";
  if (!Number.isInteger(taux) || taux < VAT_LIMITS.min || taux > VAT_LIMITS.max) return `La TVA doit rester entre ${VAT_LIMITS.min} et ${VAT_LIMITS.max} %.`;
  if (taux === actuel) return `La TVA est déjà de ${taux} %.`;
  if (dernier && now - dernier < VAT_LIMITS.delaiJours * 864e5) return `Un seul décret sur la TVA par mois : prochain possible le ${new Date(dernier + VAT_LIMITS.delaiJours * 864e5).toLocaleDateString("fr-FR")}.`;
  return null;
}
export const BUDGET_LINES = [
  { id: "sante", nom: "Santé publique", icone: "🏥", desc: "Part du prix des soins payée par l'État", unite: "%", min: 0, max: 50, pas: 10 },
  { id: "ecole", nom: "Éducation", icone: "📚", desc: "Part des frais de cours payée par l'État", unite: "%", min: 0, max: 50, pas: 10 },
  { id: "voirie", nom: "Routes et propreté", icone: "🚧", desc: "Versé chaque jour à l'Office de la voirie", unite: "makuta", min: 0, max: 4000, pas: 500 },
];
export const stateShare = (prix, pct) => Math.min(prix, Math.round(prix * Math.max(0, pct || 0) / 100));
export function cleanBudget(b = {}) {
  const out = {};
  for (const l of BUDGET_LINES) {
    const v = Number(b[l.id] ?? 0);
    if (!Number.isFinite(v) || v < l.min || v > l.max || v % l.pas) return { erreur: `${l.nom} : entre ${l.min} et ${l.max}${l.unite === "%" ? " %" : ""}, par pas de ${l.pas}.` };
    out[l.id] = v;
  }
  return { budget: out };
}
export const budgetLine = (l, v) => l.unite === "%" ? `${v} %` : `${fmtMakuta(v)} par jour`;
export const budgetText = b => BUDGET_LINES.map(l => `${l.nom.toLowerCase()} ${budgetLine(l, b[l.id] || 0)}`).join(", ");
export const PARLIAMENT = { voteJours: 2, quorum: 0.5, absenceMax: 0.5, alerte: 0.3, fenetreJours: 28, graceJours: 14, repDechu: 20 };
// lois que l'on peut voter : le budget (déposé par le gouvernement) et des lois simples (proposées par le Président ou un élu)
export const LAW_TYPES = [
  { id: "budget", titre: "La loi de finances", nom: "Budget de l'État", icone: "💰", auteurs: ["president"] },
  { id: "amendes", titre: "La loi sur les amendes", nom: "Niveau des amendes", icone: "🚓", desc: "Toutes les amendes de la police et de la route", unite: "%", min: 50, max: 200, pas: 25, defaut: 100, auteurs: ["president", "depute", "senateur"] },
  { id: "salaires", titre: "La loi sur les salaires publics", nom: "Salaires des agents publics", icone: "🎖️", desc: "Policiers, agents de l'État et des sociétés publiques (pas les élus)", unite: "%", min: 80, max: 150, pas: 10, defaut: 100, auteurs: ["president", "depute", "senateur"] },
];
export function cleanLaw(type, c = {}) {
  const t = LAW_TYPES.find(x => x.id === type); if (!t) return { erreur: "Type de loi inconnu." };
  if (t.id === "budget") { const b = cleanBudget(c); return b.erreur ? b : { contenu: b.budget }; }
  const v = Number(c.niveau);
  if (!Number.isFinite(v) || v < t.min || v > t.max || (v - t.min) % t.pas) return { erreur: `${t.nom} : entre ${t.min} et ${t.max} %, par pas de ${t.pas}.` };
  if (v === LAWS[t.id]) return { erreur: `${t.nom} : c'est déjà ${v} %.` };
  return { contenu: { niveau: v } };
}
export const lawText = (type, c) => type === "budget" ? budgetText(c) : `${(LAW_TYPES.find(x => x.id === type) || {}).nom.toLowerCase()} à ${c.niveau} % (aujourd'hui ${LAWS[type]} %)`;
export const lawTitle = type => (LAW_TYPES.find(x => x.id === type) || {}).titre || "La loi";
// pour la démo : ce que « coûte » une loi aux yeux des élus simulés (0 = facile à voter)
export const lawCost = (type, c) => type === "budget" ? c.sante / 50 + c.ecole / 50 + c.voirie / 4000 : type === "salaires" ? (c.niveau - 80) / 35 : Math.abs(c.niveau - 100) / 50;
// une amende est multipliée par le niveau voté par le Parlement
export const fineOf = base => Math.round(base * (LAWS.amendes || 100) / 100);
export const PARLIAMENT_SEATS = ["depute", "senateur"];
export function cannotProposeLaw({ type, poste, enCours } = {}) {
  const t = LAW_TYPES.find(x => x.id === type); if (!t) return "Type de loi inconnu.";
  if (!t.auteurs.includes(poste)) return t.id === "budget" ? "Seul le gouvernement du Président dépose le projet de budget." : "Seuls le Président, les députés et les sénateurs proposent des lois.";
  if (enCours) return "Un projet de loi est déjà en cours de vote au Parlement : attends la fin du vote.";
  return null;
}
export function cannotVoteBill({ siege, loi, deja, now = Date.now() } = {}) {
  if (!PARLIAMENT_SEATS.includes(siege)) return "Seuls les députés et les sénateurs votent les lois.";
  if (!loi || loi.statut !== "vote" || loi.fin_vote <= now) return "Aucun projet de loi en cours de vote.";
  if (deja) return "Tu as déjà voté ce projet de loi.";
  return null;
}
// résultat d'un vote : à l'Assemblée, la moitié des députés en fonction doit voter (quorum) et le « oui » doit l'emporter ;
// au Sénat, si des sénateurs ont voté, le « oui » doit au moins égaler le « non ». Sans aucun député élu, la loi passe par ordonnance.
export function billOutcome(votes = [], sieges = {}) {
  const ch = c => ({ oui: votes.filter(v => v.chambre === c && v.choix === "oui").length, non: votes.filter(v => v.chambre === c && v.choix === "non").length });
  const A = ch("depute"), S = ch("senateur"), quorum = Math.max(1, Math.ceil((sieges.depute || 0) * PARLIAMENT.quorum));
  if (!sieges.depute) return { adoptee: true, raison: "ordonnance du Président (aucun député en fonction)", assemblee: { ...A, quorum: 0 }, senat: S };
  if (A.oui + A.non < quorum) return { adoptee: false, raison: `rejetée, quorum non atteint (${A.oui + A.non} votants sur ${quorum} nécessaires)`, assemblee: { ...A, quorum }, senat: S };
  if (A.oui <= A.non) return { adoptee: false, raison: `rejetée par l'Assemblée (${A.oui} pour, ${A.non} contre)`, assemblee: { ...A, quorum }, senat: S };
  if (S.oui + S.non > 0 && S.oui < S.non) return { adoptee: false, raison: `rejetée par le Sénat (${S.oui} pour, ${S.non} contre)`, assemblee: { ...A, quorum }, senat: S };
  return { adoptee: true, raison: `adoptée (Assemblée : ${A.oui} pour, ${A.non} contre${S.oui + S.non ? ` · Sénat : ${S.oui} pour, ${S.non} contre` : ""})`, assemblee: { ...A, quorum }, senat: S };
}
// présence au Parlement : séances des jours passés (pas celle d'aujourd'hui) dans une fenêtre de 28 jours
export function attendance(debut, joursPresents = [], now = Date.now()) {
  const today = dayKey(now), start = Math.max(debut, now - PARLIAMENT.fenetreJours * 864e5), days = new Set();
  for (let t = start; dayKey(t) !== today && t < now; t += 864e5) days.add(dayKey(t));
  const seances = days.size, presences = [...new Set(joursPresents)].filter(j => days.has(j)).length, absences = seances - presences;
  const taux = seances ? absences / seances : 0, actif = now - debut >= PARLIAMENT.graceJours * 864e5;
  return { seances, presences, absences, taux: Math.round(taux * 100), alerte: actif && taux > PARLIAMENT.alerte, dechu: actif && taux > PARLIAMENT.absenceMax };
}
export const dechuText = (nom, poste, a) => `Le bureau du Parlement constate la déchéance de ${nom} (${poste.toLowerCase()}) : ${a.absences} absences sur ${a.seances} séances, plus de la moitié.`;

// ---------------------------------------------------------------- police, amendes et prison
export const CRIMES = [
  { id: "vol-marche", nom: "Voler au marché", gain: [400, 1600], risque: 0.4, amende: 2000, desc: "Rapporte de 20 à 80 e-makuta, mais la police attrape 4 voleurs sur 10." },
  { id: "fraude-taxi", nom: "Partir sans payer le taxi", gain: [200, 200], risque: 0.3, amende: 1000, desc: "Économise une course, mais 3 fois sur 10 la police te verbalise." },
];
export const PRISON_HOURS = 24;          // une journée réelle en prison
export const BAIL = 10000;               // caution pour sortir plus tôt (500 e-makuta)
export const RECIDIVE = { fois: 3, jours: 30 };   // 3 infractions en 30 jours = prison
export const POLICE_BONUS = 0.05;        // chaque policier joueur augmente le risque d'être attrapé (80 % au plus)
export function catchChance(crime, policiers) { return Math.min(0.95, (crime.risque + POLICE_BONUS * (policiers || 0)) * SET.police); }
// que se passe-t-il quand on est attrapé ?
export function sentence(crime, makuta, recentOffences) {
  const prison = recentOffences + 1 >= RECIDIVE.fois || makuta < crime.amende;
  return { amende: Math.min(makuta, crime.amende), prison, heures: prison ? PRISON_HOURS : 0 };
}
// fautes de conduite dans la ville 3D (règle validée le 25/11 : « tout ce qui est logique dans la vraie vie »).
// Piéton blessé : amende au Trésor + frais médicaux de la victime + casier (compte pour la prison après 3 infractions en 30 jours).
// Piéton bousculé : pas d'amende, mais les gens le voient (réputation).
export const ROAD_FAULTS = [
  { id: "accident-pieton", nom: "Piéton blessé en conduisant", amende: 3000, soins: 2000, rep: -10, casier: true },
  { id: "bousculade-pieton", nom: "Piéton bousculé en conduisant", amende: 0, soins: 0, rep: -2, casier: false },
];
export function roadFaultText(f, kmh, r) {
  if (!f.casier) return `Bousculade : un piéton a été poussé par ta voiture (${kmh} km/h). Les passants n'ont pas aimé (réputation ${f.rep}).`;
  return `Accident : tu as blessé un piéton en conduisant à ${kmh} km/h. Amende ${fmtMakuta(r.amende)} et frais médicaux de la victime ${fmtMakuta(r.soins)}` + (r.prison ? `. Récidive ou impayé : ${PRISON_HOURS} h de prison.` : ".");
}
// code de la route (règle du 26/11 : « que les voitures, bus et camions ne soient pas conduits n'importe comment »).
// En ville : 50 km/h. Feu rouge grillé, excès de vitesse vu par la police, contrôle du permis.
// Ce sont des contraventions : amende au Trésor et points retirés du permis, pas de casier judiciaire.
// Permis à points : 12 points, chaque point perdu revient au bout d'un an. À 0, le permis est suspendu :
// conduire quand même compte comme une conduite sans permis.
export const SPEED_LIMIT = 50;
export const PERMIS = { points: 12, recuperationJours: 365, minAge: 18 };
export const TRAFFIC_TICKETS = [
  { id: "feu-rouge", nom: "Feu rouge grillé", amende: 1000, points: 4, rep: -3 },
  { id: "exces-vitesse", nom: "Excès de vitesse", amende: 0, points: 0, rep: -2 },
  { id: "controle", nom: "Contrôle de police", amende: 0, points: 0, rep: 0 },
];
export const NO_PERMIT_FINE = 2000;
export function speedTicket(kmh, limit = SPEED_LIMIT) {
  const over = Math.round(kmh) - limit;
  if (over < 6) return null;   // marge de tolérance
  if (over < 20) return { amende: 600, points: 1 };
  if (over < 40) return { amende: 1500, points: 3 };
  return { amende: 3000, points: 6 };
}
export function permitStatus(diplomas = [], pts = [], now = Date.now()) {
  const a = diplomas.includes("permis");
  const lost = pts.filter(x => x.le > now - PERMIS.recuperationJours * 864e5).reduce((t, x) => t + (x.points || 0), 0);
  const points = a ? Math.max(0, PERMIS.points - lost) : 0;
  return { a, points, max: PERMIS.points, valide: a && points > 0, suspendu: a && points <= 0, limite: SPEED_LIMIT };
}
// calcule la contravention ; null si l'événement est invalide (vitesse sous la limite…)
export function trafficTicket(faute, kmh, st) {
  const t = TRAFFIC_TICKETS.find(x => x.id === faute); if (!t) return null;
  const base = faute === "exces-vitesse" ? speedTicket(kmh) : { amende: t.amende, points: t.points };
  if (!base) return null;
  const sans = !st.valide, amende = base.amende + (sans ? NO_PERMIT_FINE : 0), points = st.valide ? base.points : 0;
  const reste = Math.max(0, st.points - points), rep = t.rep + (sans ? -5 : 0);
  const permisTxt = sans ? (st.suspendu ? " Ton permis est suspendu (0 point) : conduite sans permis valable, amende en plus." : " Tu n'as pas de permis de conduire : amende en plus. Passe-le à l'auto-école.")
    : points ? ` −${points} point${points > 1 ? "s" : ""} : il te reste ${reste}/${PERMIS.points}.${reste === 0 ? " Ton permis est suspendu." : ""}` : "";
  let texte;
  if (faute === "controle") texte = sans ? `👮 Contrôle de police : pas de permis valable. Amende ${fmtMakuta(amende)}.` : `👮 Contrôle de police : permis en règle (${st.points}/${PERMIS.points} points). Bonne route !`;
  else if (faute === "feu-rouge") texte = `🚦 Feu rouge grillé, vu par l'agent de la circulation. Amende ${fmtMakuta(amende)}.` + permisTxt;
  else texte = `📸 Excès de vitesse : ${Math.round(kmh)} km/h au lieu de ${SPEED_LIMIT}, vu par la police. Amende ${fmtMakuta(amende)}.` + permisTxt;
  return { id: faute, nom: sans && faute === "controle" ? "Conduite sans permis" : t.nom, amende, points, rep, texte };
}
export function inPrison(until, now = Date.now()) { return !!until && until > now; }
// en prison : pas de travail, d'école, de voyage, de magasin (sauf manger), ni d'affaires
export const PRISON_BLOCKED = ["/api/travailler", "/api/ecole/cours", "/api/ecole/inscription", "/api/voyager", "/api/entreprise/ouvrir", "/api/entreprise/acheter", "/api/postuler", "/api/crime", "/api/telephone/appeler"];
export function policeView(me, now = Date.now()) {
  return {
    crimes: CRIMES.map(c => ({ ...c, chance: catchChance(c, me.policiers) })), caution: BAIL, prisonHeures: PRISON_HOURS, recidive: RECIDIVE,
    prisonJusqu: inPrison(me.prisonJusqu, now) ? me.prisonJusqu : null, casier: me.casier || [], policiers: me.policiers || 0,
  };
}

// ---------------------------------------------------------------- consignes du jour
// Le joueur réel parle à son personnage par des consignes. Elles s'appliquent toute la journée,
// même quand il n'est pas connecté. Le nombre de consignes par jour est limité, et une consigne
// donnée ne peut plus être retirée avant le lendemain.
export const ORDERS = [
  { id: "travailler", icone: "🛠️", nom: "Aller travailler dès que possible", desc: "Fait sa journée de travail dès que l'énergie le permet." },
  { id: "manger", icone: "🍲", nom: "Manger au maquis quand j'ai faim", desc: "Dès que la faim descend sous 40." },
  { id: "etudier", icone: "🎓", nom: "Aller en cours dès que possible", desc: "Suit le prochain cours de sa formation." },
  { id: "soigner", icone: "🩺", nom: "Me soigner si ma santé baisse", desc: "Va au centre de santé sous 50 de santé." },
  { id: "encaisser", icone: "💰", nom: "Encaisser les recettes de mes entreprises", desc: "Vide les caisses pleines une fois par jour." },
  { id: "appeler", icone: "📱", nom: "Appeler ma famille si je suis triste", desc: "Sous 50 de bonheur, avec un téléphone et du crédit." },
  { id: "epargner", icone: "🏦", nom: "Épargner à la banque", desc: "Garde 100 e-makuta sur soi et place le reste dans la banque qui rapporte le plus." },
  { id: "enfants", icone: "👶", nom: "M'occuper de mes enfants", desc: "Donne à manger à chaque enfant mineur qui a faim (sous 50)." },
];
export const ORDER_DONE = { travailler: "Journée de travail faite.", manger: "A mangé au maquis.", etudier: "A suivi un cours.", soigner: "S'est soigné au centre de santé.", encaisser: "A encaissé les recettes.", appeler: "A appelé sa famille.", epargner: "A placé son argent à la banque.", enfants: "A donné à manger aux enfants." };
export const SAVE_KEEP = 2000;   // l'épargne automatique laisse 100 e-makuta sur soi
export const ORDERS_PER_DAY = 3;
export const ORDERS_CHECK_MS = 10 * 60e3;   // les consignes sont vérifiées toutes les 10 minutes au plus
// jour de Kinshasa (UTC+1) : les consignes repartent à zéro à minuit
export const dayKey = (now = Date.now()) => new Date(now + 36e5).toISOString().slice(0, 10);
// à partir de l'écran du personnage (même forme côté serveur et démo), quelles actions lancer maintenant ?
export function ordersToRun(orders, v, now = Date.now(), doneToday = []) {
  const p = v.perso, n = p.besoins, out = [];
  if (v.police && v.police.prisonJusqu) return out.concat(orders.includes("manger") && n.hunger < 40 ? [["manger", "/api/manger", {}]] : []);
  for (const id of orders) {
    if (id === "manger" && n.hunger < 40) out.push([id, "/api/manger", {}]);
    if (id === "soigner" && (n.health < 50 || v.blessure)) out.push([id, "/api/soigner", {}]);
    if (id === "appeler" && n.happiness < 50 && v.etat && v.etat.credit >= 20) out.push([id, "/api/telephone/appeler", {}]);
    if (id === "travailler" && (v.travail.metier || v.travail.emploiEntreprise) && (!v.travail.prochainTravail || v.travail.prochainTravail <= now) && n.energy >= v.travail.fatigueTravail) out.push([id, "/api/travailler", {}]);
    if (id === "etudier" && v.ecole.enCours && (!v.ecole.enCours.prochainCours || v.ecole.enCours.prochainCours <= now) && n.energy >= v.ecole.fatigueCours) out.push([id, "/api/ecole/cours", {}]);
    if (id === "epargner" && p.age >= 16 && p.makuta - SAVE_KEEP >= 20 && v.etat) {
      let reste = p.makuta - SAVE_KEEP;
      for (const b of [...v.etat.banques].sort((x, y) => y.taux - x.taux)) {
        const m = Math.min(reste, b.plafond ? b.plafond - b.solde : reste);
        if (m >= 20) { out.push([id, "/api/banque/deposer", { banque: b.id, montant: m }]); reste -= m; }
        if (reste < 20) break;
      }
    }
    if (id === "enfants") {
      const repas = (v.boutique || []).filter(x => x.type === "nourriture" && (x.effet || {}).faim >= 40).sort((a, b) => a.prix - b.prix)[0];
      for (const k of v.enfants || []) if (repas && k.age < 18 && k.besoins.hunger < 50) out.push([id, "/api/enfant/nourrir", { enfant: k.id, objet: repas.id }]);
    }
    if (id === "encaisser" && !doneToday.includes("encaisser")) for (const e of (v.entreprises && v.entreprises.miennes) || []) if (e.caisse > 0) out.push([id, "/api/entreprise/encaisser", { entreprise: e.id }]);
  }
  return out;
}
export function cannotGiveOrder(id, today) {
  if (!ORDERS.some(o => o.id === id)) return "Consigne inconnue.";
  if (today.includes(id)) return "Cette consigne est déjà dans ton programme du jour.";
  if (today.length >= ORDERS_PER_DAY) return `Tu as déjà donné tes ${ORDERS_PER_DAY} consignes aujourd'hui. Reviens demain.`;
  return null;
}

// ---------------------------------------------------------------- mouvements du personnage
// Chaque action réussie (faite par le joueur ou par une consigne) est inscrite dans le journal des mouvements.
export function describeAction(path, body = {}, r = {}) {
  const nm = (list, id) => (list.find(x => x.id === id) || {}).nom || (list.find(x => x.id === id) || {}).label || id;
  const pay = r.paie ? fmtMakuta(r.paie.montant - (r.paie.famille || 0) - (r.paie.impot || 0)) : "";
  const kid = r.enfants && (r.enfants.find(k => k.id === body.enfant) || {}).prenom;
  const D = {
    "/api/activite": () => ["🎲", "Activité : " + nm(ACTIVITIES, body.activite)],
    "/api/manger": () => ["🍲", "A mangé au maquis"],
    "/api/zandoboss": () => r.resultat && r.resultat.reussi && r.resultat.change ? ["🏫", (r.resultat.revision ? "A révisé la leçon « " : "A réussi la leçon « ") + ((ZANDOBOSS_LESSONS.find(l => l.id === body.lecon) || {}).titre || "") + " » au centre Zandoboss"] : null,
    "/api/missions": () => body.action === "semaine" ? ["🏆", "A réussi ses missions de la semaine"] : ["🏅", "A réussi ses missions du jour"],
    "/api/tutoriel": () => body.action === "finir" ? ["🎓", "A fait ses premiers pas à Kinshasa (tutoriel terminé)"] : null,
    "/api/acheter": () => ["🛍️", "A acheté : " + nm(SHOP, body.objet)],
    "/api/porter": () => ["👕", "A changé de tenue : " + nm(SHOP, body.objet)],
    "/api/revendre": () => ["🏷️", `A revendu ${r.vendu || "un objet"}${r.gain ? " pour " + fmtMakuta(r.gain) : ""}`],
    "/api/postuler": () => ["💼", body.entreprise ? "Embauché dans une entreprise" : "Nouveau métier : " + nm(JOBS, body.metier)],
    "/api/travailler": () => r.paie && r.paie.arriere ? ["⏳", `Journée de travail : salaire de ${fmtMakuta(r.paie.arriere)} dû par l'État (caisse vide)`] : ["🛠️", `Journée de travail${pay ? " : +" + pay : ""}`],
    "/api/promouvoir": () => ["📣", "Promotion lancée pour son entreprise"],
    "/api/train": () => ["🧺", "Nouveau train de vie : " + (body.niveau === "auto" ? "automatique (selon ses moyens)" : nm(LIFESTYLES, body.niveau))],
    "/api/campagne": () => ["📣", `Campagne publicitaire avec ${r.ambassadeur || "un ambassadeur"} (${fmtMakuta(r.cout || 0)})`],
    "/api/club/recruter": () => ["⚽", `A recruté ${r.recrue || "un joueur"} pour son club`],
    "/api/objectif": () => body.action === "abandonner" ? null : ["🎯", "Nouvel objectif de vie : " + nm(GOALS, body.id)],
    "/api/ecole/inscription": () => ["🎓", "Inscrit à l'école : " + nm(FORMATIONS, body.formation)],
    "/api/ecole/cours": () => ["📚", "A suivi un cours"],
    "/api/entreprise/ouvrir": () => ["🏪", "A ouvert l'entreprise " + (r.ouverte || "")],
    "/api/entreprise/encaisser": () => ["💰", "A encaissé les recettes" + (r.encaisse ? " : +" + fmtMakuta(r.encaisse) : "")],
    "/api/entreprise/vendre": () => ["🤝", body.prix == null ? "A retiré son entreprise de la vente" : "A mis son entreprise en vente pour " + fmtMakuta(body.prix)],
    "/api/entreprise/acheter": () => ["🤝", "A racheté l'entreprise " + (r.achetee || "")],
    "/api/voyager": () => ["🚕", "Taxi jusqu'à " + (r.arrive || body.quartier)],
    "/api/banque/deposer": () => ["🏦", `Dépôt de ${fmtMakuta(body.montant)} à ${nm(BANKS, body.banque)}`],
    "/api/banque/retirer": () => ["🏦", `Retrait de ${fmtMakuta(body.montant)} à ${nm(BANKS, body.banque)}`],
    "/api/assurance": () => ["🩺", "Assurance santé : " + nm(INSURERS, body.assureur)],
    "/api/soigner": () => ["🩺", "S'est soigné au centre de santé" + (r.soins ? " (" + fmtMakuta(r.soins.prix) + ")" : "")],
    "/api/telephone/recharger": () => ["📶", `Recharge de ${fmtMakuta(body.montant)} chez ${nm(OPERATORS, body.operateur)}`],
    "/api/telephone/appeler": () => ["📱", "A appelé sa famille"],
    "/api/candidature": () => ["🗳️", body.poste ? "Candidat au poste de " + nm(POSTS, body.poste).toLowerCase() : "A retiré sa candidature"],
    "/api/voter": () => ["🗳️", "A voté (vote secret)"],
    "/api/crime": () => ["🚨", r.crime && r.crime.attrape ? `Attrapé par la police : amende de ${fmtMakuta(r.crime.amende)}${r.crime.prison ? " et prison" : ""}` : `${nm(CRIMES, body.crime)} : +${fmtMakuta((r.crime || {}).gain || 0)}`],
    "/api/caution": () => ["🔓", "A payé la caution et quitté la prison"],
    "/api/accueil": () => ["🏠", body.actif ? "Accepte d'accueillir des enfants" : "N'accueille plus d'enfants"],
    "/api/enfant/nourrir": () => ["👶", `A donné à manger à ${kid || "son enfant"}`],
    "/api/investir": () => ["💼", "Investissement (simulé)"],
    "/api/retirer": () => ["💵", "Retrait vers l'argent réel (simulé)"],
    "/api/consigne": () => ["📋", "Consigne du jour : " + nm(ORDERS, body.ordre)],
    "/api/mariage/demander": () => ["💍", "Demande en mariage envoyée à " + (body.pseudo || "un joueur")],
    "/api/mariage/repondre": () => body.accepte ? ["💒", "A dit oui : mariage célébré"] : ["🙅", "A refusé une demande en mariage"],
    "/api/divorce": () => ["💔", "A demandé le divorce"],
    "/api/petitboulot": () => ["🧹", r.boulot ? `Petit boulot (${r.boulot.nom}) : +${fmtMakuta(r.boulot.gain)}` : "Petit boulot"],
    "/api/logement/louer": () => ["🏠", "A loué un logement à " + body.quartier],
    "/api/logement/acheter": () => ["🏡", "A acheté sa parcelle à " + body.quartier],
    "/api/logement/quitter": () => ["🧳", "A quitté son logement"],
    "/api/annonce/publier": () => ["🏷️", "A mis un objet en vente pour " + fmtMakuta(Number(body.prix) || 0)],
    "/api/annonce/retirer": () => ["🏷️", "A retiré une annonce"],
    "/api/annonce/acheter": () => ["🤝", "A acheté à un joueur : " + (r.achete || "un objet")],
  };
  const f = D[path]; if (!f) return null;
  const o = f(); if (!o) return null;
  const [icone, texte] = o; return { icone, texte };
}

// ---------------------------------------------------------------- réglages en direct (page admin)
// Des multiplicateurs : 1 = valeur normale. L'admin les change sans redéployer le jeu.
export const SETTINGS = [
  { id: "prix", label: "Prix (boutique, maquis)", aide: "Tous les prix d'achat.", min: 0.5, max: 3 },
  { id: "salaires", label: "Salaires", aide: "Paie d'une journée de travail.", min: 0.5, max: 3 },
  { id: "faim", label: "Vitesse de la faim", aide: "Plus haut = le personnage a faim plus vite.", min: 0.25, max: 3 },
  { id: "vol", label: "Risque de vol", aide: "Chance qu'un enfant négligé vole.", min: 0, max: 3 },
  { id: "police", label: "Efficacité de la police", aide: "Chance d'être attrapé après un délit.", min: 0.25, max: 3 },
  { id: "destin", label: "Fréquence des événements", aide: "Paludisme, pluie, cadeaux… 0 = aucun.", min: 0, max: 3 },
  { id: "ia", label: "Pensées écrites par l'IA", aide: "0 = textes écrits à la main seulement. 1 = une petite IA écrit la pensée du jour (elle ne décide rien).", min: 0, max: 1 },
  { id: "regles_entreprises", label: "Nouvelles règles des entreprises (30/11)", aide: "0 = désactivées. 1 = actives : PME avec 3 employés et grandes entreprises avec 10, logement public à l'arrivée, réussite 50 % hasard / 50 % consignes, nouvelles activités et choix du secteur. Réservé à l'administrateur.", min: 0, max: 1, def: 0 },
  { id: "depots", label: "Dépôts simulés après le lancement", aide: "0 = après le lancement, on ne peut plus créer d'e-makuta gratuitement au guichet (tant que l'argent réel n'est pas branché). 1 = autorisés (tests).", min: 0, max: 1, def: 0 },
  // 28/12 : taux de change affichés (nombres, pas des multiplicateurs)
  { id: "taux_fc", label: "Taux : francs congolais pour 1 e-makuta", aide: "Sert à afficher les prix et les soldes en FC. 520 = entrée de 5 $ à 13 000 FC.", min: 100, max: 5000, def: 520, unite: "FC", pas: 10 },
  { id: "taux_fcfa", label: "Taux : FCFA pour 1 $", aide: "Affichage pour les joueurs d'Afrique centrale et de l'Ouest.", min: 300, max: 1200, def: 600, unite: "FCFA", pas: 5 },
  { id: "taux_eur", label: "Taux : euros pour 1 $", aide: "Affichage pour la diaspora.", min: 0.5, max: 1.5, def: 0.92, unite: "€", pas: 0.01 },
  { id: "taux_zmw", label: "Taux : kwacha pour 1 $", aide: "Affichage pour les joueurs de Zambie.", min: 5, max: 100, def: 27, unite: "kwacha", pas: 0.5 },
];
export const SET = Object.fromEntries(SETTINGS.map(s => [s.id, s.def ?? 1]));
// argent créé sans paiement réel : possible avant le lancement (préinscription), bloqué après sauf si l'admin l'autorise
export function simulatedDepositBlocked() { return !REAL_MONEY && !CLOCK.pause && !SET.depots ? "Le jeu est lancé : on ne peut plus ajouter d'e-makuta sans vrai paiement. Le paiement réel (Mobile Money) arrive bientôt ; en attendant, gagne ton argent en travaillant." : null; }
const BASE = { shop: SHOP.map(x => x.prix) };
export function applySettings(o = {}) {
  for (const s of SETTINGS) { const v = o[s.id] == null ? NaN : Number(o[s.id]); SET[s.id] = Number.isFinite(v) ? Math.min(s.max, Math.max(s.min, v)) : (s.def ?? 1); }
  SHOP.forEach((x, i) => { x.prix = Math.max(1, Math.round(BASE.shop[i] * SET.prix)); });
  JOBS.forEach(j => { if (j.base == null) j.base = j.salaire; j.salaire = Math.max(1, Math.round(j.base * SET.salaires)); });   // base gardée sur chaque métier (des métiers sont ajoutés plus bas)
  return { ...SET };
}
export const FOOD_BASE = { prix: 25, faim: 45 };
export const food = () => ({ prix: Math.max(1, Math.round(FOOD_BASE.prix * SET.prix)), faim: FOOD_BASE.faim });

// ---------------------------------------------------------------- arrivée, classes sociales, études, maturité
// Le joueur ne choisit plus : le jeu décide s'il naît bébé ou s'il arrive jeune adulte.
export const ADULT_ENTRY_CHANCE = 0.45;
export const SOCIAL_CLASSES = [
  { id: "pauvre", label: "Pauvre", p: .35, epargne: [0, 400], seuil: 0 },
  { id: "modeste", label: "Modeste", p: .33, epargne: [400, 1500], seuil: 1400 },
  { id: "moyenne", label: "Classe moyenne", p: .22, epargne: [1500, 5000], seuil: 2500 },
  { id: "aisee", label: "Aisée", p: .08, epargne: [5000, 15000], seuil: 6000 },
  { id: "riche", label: "Riche", p: .02, epargne: [15000, 50000], seuil: 16000 },
];
export const classLabel = id => (SOCIAL_CLASSES.find(c => c.id === id) || SOCIAL_CLASSES[0]).label;
// la classe d'aujourd'hui suit la fortune totale (makuta) : on peut monter ou descendre
export function classOfWealth(total) { let c = SOCIAL_CLASSES[0]; for (const x of SOCIAL_CLASSES) if (total >= x.seuil) c = x; return c.id; }
export function drawClass(r = Math.random) { let x = r(); for (const c of SOCIAL_CLASSES) { if (x < c.p) return c.id; x -= c.p; } return "pauvre"; }
// niveaux d'études : déduits des diplômes, ils ouvrent des métiers et augmentent la paie
export const EDU_LEVELS = [
  { id: "aucun", label: "Sans diplôme", bonus: 0 },
  { id: "primaire", label: "Primaire", bonus: .05 },
  { id: "secondaire", label: "Secondaire (Diplôme d'État)", bonus: .10 },
  { id: "superieur", label: "Supérieur (graduat, licence)", bonus: .20 },
  { id: "doctorat", label: "Doctorat ou ingénieur", bonus: .30 },
];
export const eduRank = id => Math.max(0, EDU_LEVELS.findIndex(e => e.id === id));
export const eduLabel = id => EDU_LEVELS[eduRank(id)].label;
export function eduLevel(diplomas = []) {
  if (diplomas.includes("medecine") || diplomas.includes("ingenieur")) return "doctorat";
  if (diplomas.includes("droit") || diplomas.includes("commerce")) return "superieur";
  if (diplomas.includes("secondaire")) return "secondaire";
  if (diplomas.includes("primaire")) return "primaire";
  return "aucun";
}
// arrivée décidée par le jeu : bébé, ou jeune adulte (18 à 28 ans) avec des études qui dépendent de sa classe
export function drawEntry(r = Math.random) {
  const classe = drawClass(r), adulte = r() < ADULT_ENTRY_CHANCE;
  if (!adulte) return { adulte: false, age: 0, classe, diplomes: [], epargne: 0 };
  const C = SOCIAL_CLASSES.find(c => c.id === classe), k = SOCIAL_CLASSES.indexOf(C), x = r();
  const diplomes = [];
  if (k >= 1 || x < .7) diplomes.push("primaire");
  if (diplomes.length && (k >= 2 || x < .25 * (k + 1))) diplomes.push("secondaire");
  if (diplomes.includes("secondaire") && (k >= 3 || x < .08 * (k + 1))) diplomes.push(["commerce", "droit"][Math.floor(r() * 2)]);
  return { adulte: true, age: 18 + Math.floor(r() * 11), classe, diplomes, epargne: Math.round(C.epargne[0] + r() * (C.epargne[1] - C.epargne[0])) };
}
// maturité : un adulte qui vient d'arriver doit d'abord grandir avant les grandes décisions
export const MATURE_AT = 100, MATURITY_PER_DAY = 10;
export const MATURITY_GAIN = { travail: 8, cours: 10, petitboulot: 4 };
export const BIG_DECISIONS = ["/api/mariage/demander", "/api/logement/acheter", "/api/entreprise/ouvrir", "/api/entreprise/acheter", "/api/candidature"];
export function maturityOf(o, now = Date.now()) {
  if (!o || !o.adulte) return MATURE_AT;
  return Math.min(MATURE_AT, Math.round((o.maturite || 0) + (now - o.arrive_le) / DAY * MATURITY_PER_DAY));
}
export function cannotDecide(o, prenom, now = Date.now()) {
  const m = maturityOf(o, now);
  return m >= MATURE_AT ? null : `${prenom} vient d'arriver dans la vie adulte et doit d'abord grandir avant les grandes décisions (maturité ${m}/${MATURE_AT}). Le temps, le travail et les études font mûrir.`;
}
// tableau de bord : richesse, flux d'argent, part du propriétaire réel
export function dashboard({ makuta, banque = 0, biens = 0, entreprises = 0, maison = 0, flux = {}, depots = [], origine = null, diplomas = [], now = Date.now(), quartier = null, seed = 1 }) {
  const total = makuta + banque + biens + entreprises + maison;
  const naissances = depots.filter(d => d.offre === "bebe").length, depose = depots.reduce((s, d) => s + d.usd, 0);
  return {
    richesse: { poche: makuta, banque, biens, entreprises, maison, total },
    argent: { recu: flux.recu || 0, depense: flux.depense || 0, famille: flux.famille || 0, impots: flux.impots || 0, recuFamille: flux.recuFamille || 0 },
    proprietaire: { deposeUsd: depose, fraisAdminUsd: naissances * ADMIN_FEE_USD, confieUsd: depose - naissances * ADMIN_FEE_USD,
      valeurUsd: Math.floor(total / USD_UNITS * (1 - WITHDRAW_FEE) * 100) / 100, simulation: !REAL_MONEY },
    classe: { naissance: origine ? origine.classe : null, naissanceLabel: origine ? classLabel(origine.classe) : null, actuelle: classOfWealth(total), actuelleLabel: classLabel(classOfWealth(total)) },
    etudes: { niveau: eduLevel(diplomas), label: eduLabel(eduLevel(diplomas)), bonus: EDU_LEVELS[eduRank(eduLevel(diplomas))].bonus },
    maturite: { points: maturityOf(origine, now), max: MATURE_AT, arriveAdulte: !!(origine && origine.adulte) },
    role: roleOf(origine, seed),
    quartier: communeView(quartier),
  };
}

// atouts pour réussir sa vie (26/11) : ce qui s'achète (études, téléphone, véhicule, tenue, sport) ouvre des portes
export function opportunities({ ids = [], diplomas = [], tenue = 40, vitalite = 50, reputation = 0 } = {}) {
  const has = t => SHOP.some(x => x.type === t && ids.includes(x.id));
  const atouts = [
    { id: "etudes", icone: "🎓", label: "Études", ok: eduRank(eduLevel(diplomas)) >= 2, aide: "Diplôme d'État ou plus : métiers mieux payés." },
    { id: "telephone", icone: "📱", label: "Téléphone", ok: has("telephone"), aide: "Demandé pour les métiers de contact (radio, commerce, droit)." },
    { id: "vehicule", icone: "🛵", label: "Véhicule", ok: has("vehicule"), aide: "Plus de taxi à payer, métiers de chauffeur et de livreur." },
    { id: "permis", icone: "🪪", label: "Permis", ok: diplomas.includes("permis"), aide: "Obligatoire pour conduire moto et voiture." },
    { id: "tenue", icone: "👔", label: "Belle tenue", ok: tenue >= 60, aide: "Les bons employeurs regardent la présentation." },
    { id: "forme", icone: "💪", label: "En forme", ok: vitalite >= 60, aide: "Sport, vitamines et bon train de vie : vie plus longue." },
    { id: "reputation", icone: "⭐", label: "Réputation", ok: reputation >= 10, aide: "Les gens respectés trouvent plus facilement." },
  ];
  return { score: Math.round(100 * atouts.filter(a => a.ok).length / atouts.length), atouts };
}

// ---------------------------------------------------------------- guichet : dépôt et retrait d'argent
// SIMULATION tant que REAL_MONEY est faux : rien n'est encaissé ni versé. Plus tard, un partenaire de paiement agréé
// (Banque Centrale du Congo, vérification d'identité) fera le vrai transfert. Noms en texte seulement, sans logo.
export const PAY_METHODS = [
  { id: "mpesa", nom: "M-Pesa", type: "mobile", icone: "📱" },
  { id: "orange", nom: "Orange Money", type: "mobile", icone: "📱" },
  { id: "airtel", nom: "Airtel Money", type: "mobile", icone: "📱" },
  { id: "carte", nom: "Carte bancaire", type: "carte", icone: "💳" },
  { id: "agent", nom: "Espèces chez un agent", type: "especes", icone: "💵", depotSeulement: true },
];
export const DEPOSIT_USD = { min: 1 };   // pas de plafond (décision du propriétaire, 25/11)
// on ne garde jamais le numéro complet : seulement les 3 derniers chiffres pour l'historique
export function maskPhone(s) { const d = String(s || "").replace(/\D/g, ""); return d.length >= 9 && d.length <= 12 ? "•••• " + d.slice(-3) : null; }
export const withdrawUsd = mk => Math.floor(mk / USD_UNITS * (1 - WITHDRAW_FEE) * 100) / 100;
export function cannotDeposit(moyen, usd, phone) {
  const m = PAY_METHODS.find(x => x.id === moyen);
  if (!m) return "Choisis un moyen de paiement.";
  if (!Number.isFinite(usd) || usd < DEPOSIT_USD.min) return `Dépôt minimum : ${DEPOSIT_USD.min} $.`;
  if (m.type === "mobile" && !maskPhone(phone)) return "Numéro de téléphone invalide (9 à 12 chiffres).";
  return null;
}
export function cannotWithdraw(w, makuta, mk, moyen, phone) {
  const m = PAY_METHODS.find(x => x.id === moyen);
  if (!w.retraitPossible) return w.dejaRetireCeMois ? `Tu as déjà retiré ton dû ce mois-ci. Prochain retrait à partir du ${new Date(w.retraitPossibleLe).toLocaleDateString("fr-FR", { timeZone: "Africa/Kinshasa" })}.`
    : `Le retrait se fait en fin de mois : à partir du ${new Date(w.retraitPossibleLe).toLocaleDateString("fr-FR", { timeZone: "Africa/Kinshasa" })}.`;
  if (!m || m.depotSeulement) return "Choisis où recevoir l'argent.";
  if (!(mk >= USD_UNITS)) return `Minimum ${USD_TO_MAKUTA} e-makuta (1 $).`;
  if (mk > makuta) return "Tu n'as pas assez d'e-makuta en poche.";
  if (m.type === "mobile" && !maskPhone(phone)) return "Numéro de téléphone invalide (9 à 12 chiffres).";
  return null;
}

// ---------------------------------------------------------------- les communes de Kinshasa (ville et province)
// Chaque environnement a ses bons et ses mauvais côtés. « risques » multiplie la chance des événements du destin.
export const COMMUNES = [
  { nom: "Gombe", zone: "Centre-ville", loyer: 900, bon: ["Quartier d'affaires, banques et ministères", "Rues sûres, beaucoup de policiers", "Courant et eau presque tout le temps"], mauvais: ["Tout est cher", "Embouteillages chaque jour"], risques: { vol: .5, coupure: .4, inondation: .5, paludisme: .7 } },
  { nom: "Lingwala", zone: "Centre", loyer: 400, bon: ["Proche du centre-ville", "Radio, télé et culture"], mauvais: ["Quartier bruyant", "Ruelles serrées"], risques: { vol: 1.1, coupure: 1 } },
  { nom: "Kinshasa", zone: "Centre", loyer: 400, bon: ["À côté du Grand Marché : beaucoup de commerce"], mauvais: ["Foule et pickpockets", "Embouteillages"], risques: { vol: 1.4, fete: 1.1 } },
  { nom: "Barumbu", zone: "Centre", loyer: 350, bon: ["Vieux quartier plein d'histoire", "Proche du fleuve et du port"], mauvais: ["Maisons serrées", "Inondations à la saison des pluies"], risques: { inondation: 1.4, vol: 1.2 } },
  { nom: "Kintambo", zone: "Ouest", loyer: 400, bon: ["Grand marché de Kintambo Magasin", "Bien desservi par les bus"], mauvais: ["Bruit et circulation"], risques: { vol: 1.1 } },
  { nom: "Ngaliema", zone: "Ouest", loyer: 700, bon: ["Quartiers résidentiels calmes", "Vue sur le fleuve, collines vertes"], mauvais: ["Loin du centre pour les petits budgets", "Érosions sur certaines pentes"], risques: { vol: .7, inondation: .8, fete: .8 } },
  { nom: "Bandalungwa", zone: "Cité", loyer: 350, bon: ["« Bandal » : ambiance et musique", "Bonne entente entre voisins"], mauvais: ["Soirées bruyantes", "Coupures de courant"], risques: { fete: 1.4, coupure: 1.2 } },
  { nom: "Kasa-Vubu", zone: "Cité", loyer: 350, bon: ["Commerces et marchés proches", "Animé de jour comme de nuit"], mauvais: ["Embouteillages", "Petits vols"], risques: { vol: 1.2, fete: 1.2 } },
  { nom: "Kalamu", zone: "Cité", loyer: 350, bon: ["Stade Tata Raphaël, sport et loisirs", "Ambiance de quartier"], mauvais: ["La rivière Kalamu déborde parfois"], risques: { inondation: 1.4, fete: 1.2 } },
  { nom: "Matonge", zone: "Cité (Kalamu)", loyer: 300, bon: ["Cœur de la rumba et des nuits de Kinshasa", "Maquis et terrasses partout"], mauvais: ["Bruit la nuit", "Pickpockets dans la foule"], risques: { fete: 1.6, vol: 1.4 } },
  { nom: "Ngiri-Ngiri", zone: "Cité", loyer: 300, bon: ["Quartier populaire et solidaire", "Loyers abordables"], mauvais: ["Ruelles inondées quand il pleut"], risques: { inondation: 1.3 } },
  { nom: "Makala", zone: "Cité", loyer: 250, bon: ["Loyers bas", "Petits commerces partout"], mauvais: ["Quartier très peuplé", "Insécurité la nuit"], risques: { vol: 1.4, paludisme: 1.1 } },
  { nom: "Bumbu", zone: "Cité", loyer: 220, bon: ["Loyers très bas"], mauvais: ["Inondations fréquentes", "Routes en mauvais état"], risques: { inondation: 1.6, paludisme: 1.2 } },
  { nom: "Selembao", zone: "Cité", loyer: 220, bon: ["Collines et grand air", "Loyers bas"], mauvais: ["Érosions dangereuses", "Peu de transport"], risques: { inondation: 1.5, vol: 1.2 } },
  { nom: "Ngaba", zone: "Est", loyer: 280, bon: ["Proche de l'université (UNIKIN)", "Beaucoup d'étudiants"], mauvais: ["Rond-point Ngaba toujours bouché"], risques: { vol: 1.1 } },
  { nom: "Lemba", zone: "Est", loyer: 300, bon: ["Université et écoles : on étudie bien ici", "Quartier vivant"], mauvais: ["Coupures d'eau et de courant"], risques: { coupure: 1.3 } },
  { nom: "Limete", zone: "Est", loyer: 500, bon: ["Zone industrielle : beaucoup d'emplois", "Grand boulevard Lumumba"], mauvais: ["Pollution des usines", "Circulation lourde"], risques: { accident: 1.4, vol: .9 } },
  { nom: "Matete", zone: "Est", loyer: 280, bon: ["Grand marché de Matete", "Ambiance populaire"], mauvais: ["Inondations", "Petits vols au marché"], risques: { inondation: 1.3, vol: 1.2 } },
  { nom: "Kisenso", zone: "Est", loyer: 200, bon: ["Loyers parmi les plus bas", "Vie de quartier simple"], mauvais: ["Érosions et routes coupées", "Loin de tout"], risques: { inondation: 1.6, paludisme: 1.2 } },
  { nom: "Masina", zone: "Est", loyer: 250, bon: ["Très animé, marché de la Liberté", "Proche de l'aéroport de Ndjili"], mauvais: ["Inondations", "Quartier surpeuplé"], risques: { inondation: 1.4, vol: 1.2, fete: 1.1 } },
  { nom: "Ndjili", zone: "Est", loyer: 260, bon: ["Aéroport international tout près", "Quartiers bien tracés"], mauvais: ["Bruit des avions", "Coupures de courant"], risques: { coupure: 1.3 } },
  { nom: "Kimbanseke", zone: "Est", loyer: 200, bon: ["Commune la plus peuplée : beaucoup de clients", "Terrains pas chers"], mauvais: ["Peu de routes goudronnées", "Insécurité la nuit"], risques: { vol: 1.4, paludisme: 1.2, inondation: 1.2 } },
  { nom: "Mont-Ngafula", zone: "Province (sud)", loyer: 450, bon: ["Collines vertes et air frais", "Grandes parcelles"], mauvais: ["Loin du centre", "Érosions"], risques: { vol: .8, inondation: 1.2, paludisme: 1.1 } },
  { nom: "Nsele", zone: "Province (est)", loyer: 220, bon: ["Champs et élevage : on peut cultiver", "Calme et nature, bord du fleuve"], mauvais: ["Très loin du centre", "Moustiques et paludisme"], risques: { paludisme: 1.5, vol: .6, coupure: 1.3 } },
  { nom: "Maluku", zone: "Province (rurale)", loyer: 150, bon: ["Plus grande commune : nature, fleuve et pêche", "Vie très bon marché"], mauvais: ["Presque pas de transport", "Peu d'hôpitaux et beaucoup de paludisme"], risques: { paludisme: 1.6, vol: .5, coupure: 1.5, fete: .7 } },
];
export const RENT = Object.fromEntries(COMMUNES.map(c => [c.nom, c.loyer]));
export const KINSHASA_QUARTIERS = COMMUNES.map(c => c.nom);
export const communeOf = q => COMMUNES.find(c => c.nom === q) || null;
export function communeView(q) {
  const c = communeOf(q); if (!c) return null;
  return { nom: c.nom, zone: c.zone, loyer: c.loyer, bon: c.bon, mauvais: c.mauvais };
}

// ---------------------------------------------------------------- caractère et rôle (donnés par le serveur à l'inscription)
export const CARACTERES = [
  { id: "honnete", nom: "Honnête", camp: "bon" }, { id: "travailleur", nom: "Travailleur", camp: "bon" }, { id: "genereux", nom: "Généreux", camp: "bon" },
  { id: "courageux", nom: "Courageux", camp: "bon" }, { id: "patient", nom: "Patient", camp: "bon" }, { id: "loyal", nom: "Loyal", camp: "bon" },
  { id: "menteur", nom: "Menteur", camp: "mauvais" }, { id: "paresseux", nom: "Paresseux", camp: "mauvais" }, { id: "avare", nom: "Avare", camp: "mauvais" },
  { id: "colerique", nom: "Colérique", camp: "mauvais" }, { id: "jaloux", nom: "Jaloux", camp: "mauvais" }, { id: "ruse", nom: "Rusé et malhonnête", camp: "mauvais" },
];
export const ROLES = [
  { id: "voisin", nom: "Bon voisin", camp: "bon", desc: "Aide les gens de son quartier. Sa réputation monte avec le temps.", rep: 10 },
  { id: "entrepreneur", nom: "Entrepreneur honnête", camp: "bon", desc: "Veut créer des emplois et faire grandir le quartier.", rep: 5 },
  { id: "protecteur", nom: "Protecteur du quartier", camp: "bon", desc: "Défend les plus faibles et respecte la loi.", rep: 10 },
  { id: "educateur", nom: "Éducateur", camp: "bon", desc: "Aime apprendre et transmettre aux plus jeunes.", rep: 5 },
  { id: "soignant", nom: "Soignant de cœur", camp: "bon", desc: "S'occupe des malades et des anciens.", rep: 5 },
  { id: "escroc", nom: "Petit escroc", camp: "mauvais", desc: "Cherche l'argent facile en trompant les autres.", rep: -10 },
  { id: "pickpocket", nom: "Voleur à la tire", camp: "mauvais", desc: "Profite de la foule des marchés. La police le surveille.", rep: -10 },
  { id: "trafiquant", nom: "Trafiquant", camp: "mauvais", desc: "Fait des affaires louches dans l'ombre.", rep: -5 },
  { id: "bagarreur", nom: "Fauteur de troubles", camp: "mauvais", desc: "Se dispute facilement et cherche la bagarre.", rep: -5 },
  { id: "usurier", nom: "Usurier", camp: "mauvais", desc: "Prête de l'argent à des taux injustes.", rep: -5 },
];
export const GOOD_ROLE_CHANCE = 0.7;
export function drawRole(r = Math.random) {
  const camp = r() < GOOD_ROLE_CHANCE ? "bon" : "mauvais", pick = a => a[Math.floor(r() * a.length)];
  return { camp, caractere: pick(CARACTERES.filter(c => c.camp === camp)).id, role: pick(ROLES.filter(x => x.camp === camp)).id };
}
// un personnage né avant cette règle reçoit quand même un rôle, toujours le même (tiré de son apparence)
export function roleOf(o, seed) {
  const d = o && o.role ? { camp: o.camp, caractere: o.caractere, role: o.role } : drawRole(rng((seed || 1) ^ 0x5bd1e995));
  const c = CARACTERES.find(x => x.id === d.caractere) || CARACTERES[0], R = ROLES.find(x => x.id === d.role) || ROLES[0];
  return { camp: d.camp, caractere: c.id, caractereNom: c.nom, role: R.id, roleNom: R.nom, roleDesc: R.desc };
}

// ---------------------------------------------------------------- fidélité : série de jours, résumé de la nuit, réveil du matin
// Une journée compte dans la série quand le joueur donne au moins une consigne (heure de Kinshasa).
export const STREAK_BONUS = [{ jours: 3, makuta: 2 * 20 }, { jours: 7, makuta: 10 * 20 }, { jours: 14, makuta: 15 * 20 }, { jours: 30, makuta: 50 * 20 }];
export const STREAK_EVERY = 7, STREAK_EVERY_MAKUTA = 10 * 20;   // après 30 jours : +10 e-makuta chaque semaine
export function streakBonusFor(n) {
  const b = STREAK_BONUS.find(x => x.jours === n); if (b) return b.makuta;
  return n > 30 && n % STREAK_EVERY === 0 ? STREAK_EVERY_MAKUTA : 0;
}
export const prevDayKey = jour => new Date(Date.parse(jour + "T00:00:00Z") - 864e5).toISOString().slice(0, 10);
export const kinHour = (now = Date.now()) => new Date(now + 36e5).getUTCHours();
// une consigne donnée aujourd'hui : la série continue (hier) ou recommence à 1
export function streakStep(f, jour) {
  f = f || {};
  if (f.dernier_jour === jour) return { serie: f.serie || 0, meilleure: f.meilleure || 0, dernier_jour: jour, bonus: 0, nouveau: false };
  const serie = f.dernier_jour === prevDayKey(jour) ? (f.serie || 0) + 1 : 1;
  return { serie, meilleure: Math.max(f.meilleure || 0, serie), dernier_jour: jour, bonus: streakBonusFor(serie), nouveau: true };
}
export function streakView(f, now = Date.now()) {
  f = f || {};
  const jour = dayKey(now), fait = f.dernier_jour === jour, vivante = fait || f.dernier_jour === prevDayKey(jour);
  const serie = vivante ? (f.serie || 0) : 0;
  let n = serie + 1; while (!streakBonusFor(n)) n++;
  return { serie, meilleure: f.meilleure || 0, aujourdhui: fait, enDanger: !fait && serie > 0, perdue: !vivante && (f.serie || 0) > 1 ? f.serie : 0,
    prochainBonus: { jours: n, dans: n - serie, makuta: streakBonusFor(n) }, paliers: STREAK_BONUS };
}
// ce qui s'est passé depuis la dernière visite du joueur (au plus 36 h en arrière)
export const SUMMARY_MAX_MS = 36 * 36e5;
export function nightSummary({ prenom, fem = false, mouvements = [], vuLe = null, makutaVu = null, makuta = 0, besoins = {}, now = Date.now() }) {
  const depuis = Math.max(vuLe || 0, now - SUMMARY_MAX_MS);
  const M = mouvements.filter(m => m.le > depuis).sort((a, b) => b.le - a.le);
  const gain = vuLe && makutaVu != null ? makuta - makutaVu : null;
  const alertes = [];
  if (besoins.hunger !== undefined && besoins.hunger < 30) alertes.push(`🍲 ${prenom} a très faim.`);
  if (besoins.health !== undefined && besoins.health < 40) alertes.push(`🏥 ${prenom} est malade : soigne-le.`);
  if (besoins.energy !== undefined && besoins.energy < 20) alertes.push(`😴 ${prenom} est épuisé${fem ? "e" : ""}.`);
  if (besoins.happiness !== undefined && besoins.happiness < 25) alertes.push(`😟 ${prenom} n'a pas le moral.`);
  return { depuis, premiereVisite: !vuLe, nb: M.length, liste: M.slice(0, 6), gain, alertes,
    nouveau: M.length > 0 || (gain !== null && gain !== 0) };
}
export function morningText(prenom, R, S, fem = false) {
  const bits = [];
  if (R && R.nb) bits.push(`${R.nb} action${R.nb > 1 ? "s" : ""} depuis ta dernière visite`);
  if (R && R.gain) bits.push(`${R.gain > 0 ? "+" : "−"}${fmtMakuta(Math.abs(R.gain))}`);
  return `☀️ ${prenom} s'est réveillé${fem ? "e" : ""}${bits.length ? " (" + bits.join(", ") + ")" : ""}. Donne-lui ses consignes avant 10 h.` + (S && S.serie > 1 ? ` 🔥 Série : ${S.serie} jours.` : "");
}
export function reminderText(prenom, S) {
  return `⏳ Plus qu'une heure pour donner ses consignes à ${prenom} et garder ta série de ${S.serie} jour${S.serie > 1 ? "s" : ""} 🔥.`;
}

// ---------------------------------------------------------------- vie sociale : journal de Kinshasa, voisins, petits mots
const hashStr = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
export const JOURNAL_START = "2026-11-24";
// faits réels (requêtes du serveur ou de la démo) + la vie de la ville, la même pour tous ce jour-là
export function newspaper(facts = {}, now = Date.now(), quartier = null) {
  const jour = dayKey(now), r = rng(hashStr("journal" + jour)), pick = a => a[Math.floor(r() * a.length)];
  const items = [], add = (icone, poids, titre, texte, commune, le, reel = true) => items.push({ icone, poids, titre, texte, commune: commune || null, le: le || now, reel });
  for (const d of facts.deces || []) add("🕯️", 90, `Deuil à ${d.quartier || "Kinshasa"}`, `${d.prenom} ${d.nom} nous a quittés à ${d.age} ans${d.cause ? " (" + d.cause + ")" : ""}. Ses héritiers se partagent ses biens.`, d.quartier, d.le);
  for (const m of facts.mariages || []) add("💍", 80, "Mariage", `${m.a} et ${m.b} se sont dit oui. La dot a été versée, les deux familles sont en fête.`, m.quartier, m.le);
  for (const e of facts.entreprises || []) add((COMPANY_TYPES.find(t => t.id === e.type) || {}).icone || "🏪", 70, `Nouveau à ${e.quartier || "Kinshasa"} : ${e.nom}`, `${e.proprio} ouvre un${e.type === "boutique" ? "e" : ""} ${((COMPANY_TYPES.find(t => t.id === e.type) || {}).nom || "commerce").toLowerCase()}. Allez y faire un tour !`, e.quartier, e.le);
  for (const n of facts.naissances || []) add("👶", 60, `Bienvenue à ${n.prenom}`, `${n.prenom} ${n.nom} est arrivé${n.sexe === "F" ? "e" : ""} à ${n.quartier || "Kinshasa"}. Nouvelle vie, nouveau destin.`, n.quartier, n.le);
  for (const m of facts.elus || []) add("🗳️", 85, "Résultat des élections", `${m.nom} est élu${m.sexe === "F" ? "e" : ""} ${((POSTS.find(x => x.id === m.poste) || {}).nom || m.poste).toLowerCase()} avec ${m.voix} voix.`, null, m.le);
  for (const o of facts.offrandes || []) add("🙏", 45, "Reçu d'église", o.texte, o.quartier, o.le);
  for (const a of facts.arrestations || []) if (a.n) add("🚔", 40, `Police : ${a.n} arrestation${a.n > 1 ? "s" : ""} à ${a.quartier}`, `Les patrouilles ont été actives à ${a.quartier} ces dernières 24 heures. Restez prudents.`, a.quartier);
  // la vie de la ville
  const C = pick(COMMUNES), C2 = pick(COMMUNES);
  const meteo = pick([["☀️", "Grand soleil sur Kin", "Journée chaude : pensez à boire de l'eau et à manger au maquis."], ["🌧️", "Grosse pluie attendue", `Risque d'inondation à ${C.nom} : les taxis augmentent leurs prix.`], ["⛅", "Temps doux", "Une belle journée pour se promener au bord du fleuve."], ["🌩️", "Orage ce soir", "Rentrez tôt : coupures de courant possibles dans plusieurs communes."]]);
  const vie = [
    { icone: meteo[0], titre: meteo[1], texte: meteo[2] },
    pick([{ icone: "⚽", titre: "Football : derby à Kin", texte: `AS ${C.nom} ${Math.floor(r() * 4)} – ${Math.floor(r() * 4)} FC ${C2.nom === C.nom ? "Lingwala" : C2.nom}. Ambiance de fête dans les deux communes.` },
      { icone: "🎶", titre: "Rumba ce soir", texte: `Concert au maquis de ${C.nom} à partir de 20 h. Entrée libre, sapeurs bienvenus.` },
      { icone: "🧺", titre: "Marché de la Gombe", texte: `Le prix du manioc ${r() < .5 ? "baisse" : "monte"} cette semaine. Les vendeuses parlent d'un ${pick(["bon", "mauvais", "drôle de"])} arrivage.` }]),
    pick([{ icone: "🚌", titre: "Transport", texte: "La ligne 1 du bus circule toute la journée : 2 e-makuta le ticket, et le guide raconte la ville." },
      { icone: "🚧", titre: "Embouteillages", texte: `Gros bouchons vers ${C2.nom} en fin de journée. Prévoyez le bus ou la marche.` },
      { icone: "🏛️", titre: "Hôtel de ville", texte: "La mairie rappelle que les impôts financent les écoles et les hôpitaux de la ville." }]),
  ];
  items.sort((a, b) => b.poids - a.poids || b.le - a.le);
  const reel = items.filter(x => x.reel);
  const une = reel[0] || { ...vie[0], reel: false };
  const ma = quartier ? reel.filter(x => x.commune === quartier) : [];
  const numero = Math.max(1, Math.round((Date.parse(jour) - Date.parse(JOURNAL_START)) / 864e5) + 1);
  const pubs = (facts.pubs || []).slice().sort((a, b) => (b.commune === quartier) - (a.commune === quartier));
  const annonces = pubs.map(a => ({ icone: "📣", titre: `${a.titre} · ${a.annonceur}`, texte: [a.texte, a.commune && `(${a.commune})`].filter(Boolean).join(" "), annonce: true, couleur: a.couleur }));
  return { titre: "Le Journal de Kinshasa", date: jour, numero, une, sponsor: annonces[0] || null,
    rubriques: [
      { id: "commune", titre: quartier ? `Dans ta commune · ${quartier}` : "Dans ta commune", items: ma.slice(0, 12), vide: "Rien de neuf dans ta commune aujourd'hui. Et si ton personnage faisait parler de lui ?" },
      { id: "ville", titre: "Kinshasa", items: reel.slice(0, 20), vide: "La ville se réveille : les premières nouvelles arrivent avec les premiers joueurs." },
      { id: "vie", titre: "La vie à Kin", items: vie, vide: "" },
      { id: "annonces", titre: "Annonces", items: annonces, vide: "Commerçant ? Ton annonce ici : écris au bureau Zboss Sarlu (rubrique Publicité)." },
    ],
    chiffres: facts.chiffres || null };
}
// petits mots entre joueurs : courts, sans lien ni numéro (contre les arnaques), 10 par jour
export const WORD_MAX = 200, WORDS_PER_DAY = 10;
export const GREETINGS = ["👋 Mbote ! On est voisins.", "🍲 On se retrouve au maquis ?", "💼 Tu cherches du travail ? Mon entreprise embauche.", "🙏 Merci pour ton aide !", "⚽ Match ce soir au terrain, tu viens ?"];
export function cannotSendWord(texte, sentToday, toSelf) {
  const t = String(texte || "").trim();
  if (toSelf) return "Tu ne peux pas t'écrire à toi-même.";
  if (!t) return "Écris quelques mots.";
  if (t.length > WORD_MAX) return `${WORD_MAX} caractères au plus.`;
  if (/https?:\/\/|www\.|\.(com|net|org|cd|io)\b/i.test(t)) return "Les liens ne sont pas autorisés dans les mots.";
  if (/(\+?\d[\s.-]?){8,}/.test(t)) return "Pas de numéro de téléphone : pour ta sécurité, garde tes échanges dans le jeu.";
  if (sentToday >= WORDS_PER_DAY) return `Tu as déjà envoyé ${WORDS_PER_DAY} mots aujourd'hui. Reviens demain.`;
  return null;
}
export function neighborView(n, now = Date.now()) {
  const age = ageYears(n.ne_le, now);
  return { id: n.id, prenom: n.prenom, nom: n.nom, sexe: n.sexe, pseudo: n.pseudo || null, quartier: n.quartier, age: Math.floor(age), etape: stageOf(age).label,
    metier: n.metier ? (JOBS.find(j => j.id === n.metier) || {}).nom || n.metier : null, reputation: repLabel(n.reputation || 0), memeCommune: !!n.memeCommune, pionnier: n.rang > 0 && n.rang <= PIONEERS,
    pnj: !!n.pnj, replique: n.pnj ? forgeLine(n, now) : null };
}

// ---------------------------------------------------------------- PNJ de la Forge de personnages
// Les PNJ exportés par la Forge deviennent des voisins. Leur réplique change chaque jour.
export { PNJ_FORGE };
export function forgeNeighbors(quartier, now = Date.now()) {
  return PNJ_FORGE.filter(p => p && p.pnj && p.prenom).map(p => ({ id: p.id, prenom: p.prenom, nom: p.nom || "", sexe: p.sexe === "F" ? "F" : "M", pseudo: null,
    quartier: p.quartier || null, ne_le: now - realMsUntil(0, Math.max(0, +p.age || 25) + 0.02, 0), metier: p.metier || p.job || null, reputation: +p.rep || 0,
    memeCommune: !!quartier && p.quartier === quartier, pnj: true, pensees: Array.isArray(p.pensees) ? p.pensees.slice(0, 6) : [] }));
}
export function forgeLine(n, now = Date.now()) { const L = n.pensees || []; return L.length ? L[hashStr(dayKey(now) + n.id) % L.length] : "Mbote !"; }

// ---------------------------------------------------------------- annonces payantes des commerçants partenaires
// Comme dans la vraie vie : le commerçant paie (hors jeu pour l'instant), l'administrateur publie l'annonce.
// Nom réel d'un commerce seulement avec un accord écrit signé (case obligatoire).
export const AD_SPOTS = [
  { id: "journal", nom: "Journal de Kinshasa", prixJourUsd: 2, prixMoisUsd: 50 },
  { id: "panneau", nom: "Panneaux LED de la ville 3D", prixJourUsd: 3, prixMoisUsd: 75 },
  { id: "bandeau", nom: "Bandeau défilant en bas de l'écran", prixJourUsd: 1, prixMoisUsd: 25 },
  { id: "tous", nom: "Journal + panneaux LED + bandeau", prixJourUsd: 5, prixMoisUsd: 95 },
];
// onglet des logos à côté de « EN DIRECT » : vendu à part. Avec « tous », cela fait le Pack Partenaire (6 $/jour, 120 $/mois),
// les mêmes tarifs que la lettre de proposition envoyée aux entreprises.
export const LOGO_SPOT = { id: "logo", nom: "Onglet des logos (à côté de « EN DIRECT »)", prixJourUsd: 1, prixMoisUsd: 25 };
// où chaque emplacement est montré
export const AD_SHOWN = { journal: ["journal", "tous"], panneau: ["panneau", "tous"], bandeau: ["bandeau", "tous"] };
export const adShownIn = (a, support) => (AD_SHOWN[support] || []).includes(a.emplacement);
// prix : chaque bloc de 30 jours au tarif mensuel (moins cher), les jours restants au tarif du jour, jamais plus que le mois suivant
const spotPrice = (s, jours) => { const j = Math.max(1, Math.round(jours || 1)), mois = Math.floor(j / 30); return mois * s.prixMoisUsd + Math.min((j % 30) * s.prixJourUsd, s.prixMoisUsd); };
export function adPrice(emplacement, jours) { const s = AD_SPOTS.find(x => x.id === emplacement); return s ? spotPrice(s, jours) : 0; }
export const logoPrice = jours => spotPrice(LOGO_SPOT, jours);
export const AD_COLORS = ["#ffd23f", "#18e0ff", "#ff5a1f", "#7dff8a", "#ff2bd6", "#3fa9ff"];
export function cannotCreateAd(a = {}) {
  const t = k => String(a[k] ?? "").trim();
  if (t("annonceur").length < 2 || t("annonceur").length > 40) return "Nom du commerçant : 2 à 40 caractères.";
  if (t("titre").length < 2 || t("titre").length > 24) return "Titre (panneau) : 2 à 24 caractères.";
  if (t("texte").length > 90) return "Texte : 90 caractères au plus.";
  if (!AD_SPOTS.some(s => s.id === a.emplacement)) return "Choisis un emplacement.";
  const j = Number(a.jours); if (!Number.isInteger(j) || j < 1 || j > 365) return "Durée : 1 à 365 jours.";
  if (t("commune") && !COMMUNES.some(c => c.nom === t("commune"))) return "Commune inconnue.";
  if (!a.accord) return "Coche « Accord écrit signé » : pas de nom de commerce réel sans contrat.";
  return null;
}
export const adActive = (a, now = Date.now()) => !!a.actif && a.debut <= now && a.fin > now;
export function adView(a) { return { id: a.id, annonceur: a.annonceur, titre: a.titre, texte: a.texte || "", commune: a.commune || null, emplacement: a.emplacement, couleur: a.couleur || AD_COLORS[0], fin: a.fin }; }

// ---------------------------------------------------------------- sociétés publiques
// Entreprises de l'État (noms inventés, inspirés des secteurs publics du Congo). Elles encaissent des recettes,
// embauchent des personnages et paient leurs agents ; au-delà de leur réserve, le surplus va au Trésor.
export const PUBLIC_COMPANIES = [
  { id: "sp-mwinda", nom: "Mwinda, électricité publique", icone: "💡", tutelle: "Ministère de l'Énergie", recette: "Factures d'électricité des logements (1 e-makuta par jour)" },
  { id: "sp-mai", nom: "Mai ya Kin, eau potable", icone: "🚰", tutelle: "Ministère des Ressources hydrauliques", recette: "Factures d'eau des logements (0,5 e-makuta par jour)" },
  { id: "sp-regie", nom: "Régie publicitaire de Kinshasa", icone: "📣", tutelle: "Ministère de la Communication", recette: "Promotions achetées par les entreprises du jeu" },
  { id: "sp-voirie", nom: "Office de la voirie et de la propreté", icone: "🚧", tutelle: "Ministère des Infrastructures", recette: "Budget de l'État (routes, propreté des marchés)" },
];
export const BILLS = { "sp-mwinda": 20, "sp-mai": 10 };    // makuta par jour et par logement
export const SOE_RESERVE = 100000;                          // 5 000 e-makuta gardés en caisse, le reste va au Trésor
export const STATE_SEED = 400000;                           // budget de départ de l'État (20 000 e-makuta, une seule fois)
export const VAT = 0.16;                                    // TVA de départ (DGI), comprise dans les prix des magasins et des maquis
// lois en vigueur (TVA fixée par le Président, budget voté par le Parlement) : chargées par le serveur ou la démo
export const LAWS = { tva: 16, budget: { sante: 0, ecole: 0, voirie: 0 }, amendes: 100, salaires: 100 };
export const vatOf = (prix, taux = LAWS.tva) => Math.round(prix * taux / (100 + taux));
const SOE_JOBS = [
  { id: "electricien", nom: "Électricien (Mwinda)", talent: "technique", salaire: 210, minAge: 18, societe: "sp-mwinda" },
  { id: "agent-eau", nom: "Agent d'eau potable (Mai ya Kin)", talent: "technique", salaire: 190, minAge: 18, societe: "sp-mai" },
  { id: "commercial-regie", nom: "Commercial de la Régie publicitaire", talent: "parole", salaire: 230, minAge: 20, societe: "sp-regie" },
  { id: "cantonnier", nom: "Cantonnier (Office de la voirie)", talent: "sport", salaire: 160, minAge: 18, societe: "sp-voirie" },
];
PUBLIC_JOBS.push(...SOE_JOBS); JOBS.push(...SOE_JOBS);
// qui paie un agent public : sa société publique (si elle a l'argent), sinon le Trésor ; sinon le salaire est dû (arriéré)
export function publicPayer(job, soldes = {}) {
  const amount = job.salaire, soe = job.societe;
  if (soe && (soldes[soe] || 0) >= amount) return { payeur: soe, ok: true };
  if ((soldes[STATE_ID] || 0) >= amount) return { payeur: STATE_ID, ok: true, subvention: !!soe };
  return { payeur: soe || STATE_ID, ok: false };
}
export function billsFor(makuta, conso = 0) {   // factures du jour : on paie ce qu'on peut, l'électricité d'abord (+ clim, télé… achetés)
  let left = makuta; const out = [];
  for (const [id, m0] of Object.entries(BILLS)) { const m = m0 + (id === "sp-mwinda" ? conso : 0); const paid = Math.max(0, Math.min(left, m)); left -= paid; out.push({ societe: id, du: m, paye: paid }); }
  return out;
}
export function soeView(soldes = {}, agents = {}) {
  return PUBLIC_COMPANIES.map(c => ({ ...c, solde: soldes[c.id] || 0, agents: agents[c.id] || 0, metiers: SOE_JOBS.filter(j => j.societe === c.id) }));
}

// ---------------------------------------------------------------- promotion des entreprises du jeu (payée en e-makuta)
export const PROMO_PRICE = { bandeau: 400, journal: 600, panneau: 800, tous: 1400 };   // makuta par jour
export const PROMO_MAX_DAYS = 7;
export function promoPrice(emplacement, jours) { return (PROMO_PRICE[emplacement] || 0) * Math.max(1, Math.round(jours || 1)); }
export function cannotPromote(a = {}, makuta = 0, owns = false, active = false) {
  if (!owns) return "Seul le propriétaire peut promouvoir son entreprise.";
  if (active) return "Cette entreprise a déjà une promotion en cours.";
  const t = k => String(a[k] ?? "").trim();
  if (t("titre").length < 2 || t("titre").length > 24) return "Titre : 2 à 24 caractères.";
  if (t("texte").length > 90) return "Texte : 90 caractères au plus.";
  if (/https?:|www\.|\d{8,}/i.test(t("titre") + " " + t("texte"))) return "Pas de lien ni de numéro de téléphone dans une promotion.";
  if (!PROMO_PRICE[a.emplacement]) return "Choisis où passer la promotion.";
  const j = Number(a.jours); if (!Number.isInteger(j) || j < 1 || j > PROMO_MAX_DAYS) return `Durée : 1 à ${PROMO_MAX_DAYS} jours.`;
  if (makuta < promoPrice(a.emplacement, j)) return `Il faut ${fmtMakuta(promoPrice(a.emplacement, j))} pour cette promotion.`;
  return null;
}

// ---------------------------------------------------------------- bandeau défilant (bas de l'écran)
export function tickerItems({ pubs = [], tresor = 0, impotsJour = 0, salairesJour = 0, arrieres = 0, elec = null, une = null, communiques = [], campagnes = [], matchs = [] } = {}, now = Date.now()) {
  const out = [];
  pubs.forEach(a => out.push({ type: "pub", icone: "📣", texte: `${a.titre} · ${a.annonceur}${a.texte ? " : " + a.texte : ""}`, couleur: a.couleur }));
  campagnes.forEach(c => out.push({ type: "pub", icone: "🌟", texte: `${c.entreprise} : ${c.ambassadeur} ${c.fem ? "est la nouvelle ambassadrice" : "est le nouvel ambassadeur"}${c.slogan ? " · « " + c.slogan + " »" : ""}`, couleur: "#7dff8a" }));
  if (matchs.length) out.push({ type: "sport", icone: "⚽", texte: `${LEAGUE_NAME} : ` + matchs.slice(0, 6).map(m => `${m.dom_nom} ${m.buts_dom}-${m.buts_ext} ${m.ext_nom}`).join(" · ") });
  communiques.forEach(c => out.push({ type: "communique", icone: "📢", texte: `${c.auteur} : ${c.texte}` }));
  out.push({ type: "etat", icone: "🏛️", texte: `Trésor public : ${fmtMakuta(tresor)} · impôts et taxes du jour : ${fmtMakuta(impotsJour)} · salaires publics payés : ${fmtMakuta(salairesJour)}` });
  if (arrieres > 0) out.push({ type: "etat", icone: "⚠️", texte: `${arrieres} agent${arrieres > 1 ? "s" : ""} de l'État attend${arrieres > 1 ? "ent" : ""} leur salaire : le Trésor manque d'impôts.` });
  out.push({ type: "etat", icone: "🧾", texte: `Décision de l'État : TVA de ${LAWS.tva} % comprise dans les prix, 5 % d'IPR sur les salaires, 10 % sur les recettes des entreprises. Ces impôts paient les agents publics.` });
  if (elec && elec.prochaine) {
    const d = Math.ceil((elec.prochaine - now) / 864e5);
    out.push({ type: "etat", icone: "🗳️", texte: elec.voteOuvert ? "Le vote est ouvert : chaque habitant de 18 ans et plus choisit ses élus." : `Prochaine élection dans ${d} jour${d > 1 ? "s" : ""}. Les candidatures sont ouvertes.` });
  }
  if (une) out.push({ type: "journal", icone: une.icone || "📰", texte: `À la une : ${une.titre}. ${une.texte || ""}`.trim() });
  return out.slice(0, 30);
}
export const COMMUNIQUE_MAX = 140;
export function cannotCreateCommunique(c = {}) {
  const t = k => String(c[k] ?? "").trim();
  if (t("auteur").length < 2 || t("auteur").length > 40) return "Auteur : 2 à 40 caractères.";
  if (t("texte").length < 5 || t("texte").length > COMMUNIQUE_MAX) return `Texte : 5 à ${COMMUNIQUE_MAX} caractères.`;
  const j = Number(c.jours); if (!Number.isInteger(j) || j < 1 || j > 60) return "Durée : 1 à 60 jours.";
  const inst = INSTITUTIONS.some(i => i.nom === t("auteur")) || PUBLIC_COMPANIES.some(i => i.nom === t("auteur")) || t("auteur") === "Mairie de Kinshasa";
  if (!inst && !c.accord) return "Un partenaire réel (banque, opérateur, brasserie…) n'apparaît qu'avec un accord écrit signé : coche la case.";
  return null;
}

// ---------------------------------------------------------------- objectifs de vie
export const GOALS = [
  { id: "entrepreneur", nom: "Fonder une entreprise", icone: "🏪", prog: f => Math.min(1, f.entreprises) },
  { id: "proprietaire", nom: "Acheter sa maison", icone: "🏠", prog: f => (f.proprio ? 1 : 0) },
  { id: "mariage", nom: "Se marier", icone: "💍", prog: f => (f.marie ? 1 : 0) },
  { id: "parent", nom: "Avoir un enfant", icone: "👶", prog: f => Math.min(1, f.enfants) },
  { id: "fortune", nom: "Réunir 5 000 e-makuta", icone: "💰", prog: f => Math.min(1, f.fortune / 100000) },
  { id: "diplome", nom: "Obtenir un diplôme", icone: "🎓", prog: f => Math.min(1, f.diplomes) },
  { id: "talents", nom: "Découvrir 3 talents", icone: "✨", prog: f => Math.min(1, f.talents / 3) },
  { id: "service", nom: "Servir l'État (emploi public)", icone: "🏛️", prog: f => (f.public ? 1 : 0) },
  { id: "elu", nom: "Être élu par les habitants", icone: "🗳️", prog: f => (f.elu ? 1 : 0) },
  { id: "star", nom: "Devenir une star (réputation 60)", icone: "⭐", prog: f => Math.max(0, Math.min(1, f.rep / 60)) },
];
export const GOALS_MAX = 3, GOAL_REP = 15;
export function goalsView(rows = [], f = {}) {
  const mine = rows.map(r => { const g = GOALS.find(x => x.id === r.objectif_id); if (!g) return null; const pr = g.prog(f); return { id: g.id, nom: g.nom, icone: g.icone, progres: Math.round(pr * 100), atteint: r.atteint_le || null, choisi: r.choisi_le }; }).filter(Boolean);
  return { mes: mine, catalogue: GOALS.map(g => ({ id: g.id, nom: g.nom, icone: g.icone, choisi: mine.some(m => m.id === g.id) })), max: GOALS_MAX, recompense: GOAL_REP };
}
export function newlyReached(rows = [], f = {}) { return rows.filter(r => !r.atteint_le && (GOALS.find(g => g.id === r.objectif_id) || { prog: () => 0 }).prog(f) >= 1).map(r => r.objectif_id); }
export function cannotChooseGoal(id, rows = []) {
  if (!GOALS.some(g => g.id === id)) return "Objectif inconnu.";
  if (rows.some(r => r.objectif_id === id)) return "Cet objectif est déjà choisi.";
  if (rows.filter(r => !r.atteint_le).length >= GOALS_MAX) return `${GOALS_MAX} objectifs en cours au plus : abandonne-en un d'abord.`;
  return null;
}

// ---------------------------------------------------------------- les stars de la ville (choisies par le serveur chaque jour)
export const STAR_DOMAINS = [
  { id: "sport", nom: "Sport", icone: "⚽", talent: "sport", titres: [["Footballeur", "Footballeuse"], ["Basketteur", "Basketteuse"], ["Boxeur", "Boxeuse"]] },
  { id: "musique", nom: "Musique", icone: "🎤", talent: "art", titres: [["Chanteur de rumba", "Chanteuse de rumba"], ["Guitariste", "Guitariste"], ["Danseur", "Danseuse"]] },
  { id: "affaires", nom: "Affaires", icone: "💼", titres: [["Entrepreneur", "Entrepreneuse"], ["Commerçant", "Commerçante"], ["Patron", "Patronne"]] },
  { id: "politique", nom: "Politique", icone: "🏛️", titres: [["Homme politique", "Femme politique"], ["Candidat", "Candidate"]] },
  { id: "cuisine", nom: "Cuisine", icone: "🍲", talent: "cuisine", titres: [["Chef de maquis", "Cheffe de maquis"], ["Cuisinier", "Cuisinière"]] },
];
const STAR_NEWS = {
  sport: ["a gagné son dernier match devant tout le quartier", "s'entraîne chaque matin au terrain de la Gombe", "a signé avec un nouveau club du jeu", "a offert des ballons aux enfants du quartier"],
  musique: ["a rempli la salle de concert hier soir", "prépare un nouvel album de rumba", "a chanté au mariage d'un habitant", "tourne un clip au bord du fleuve"],
  affaires: ["ouvre une nouvelle boutique", "a embauché trois habitants cette semaine", "investit dans les transports", "a payé ses impôts en avance"],
  politique: ["a visité le marché pour écouter les commerçants", "défend une loi sur les salaires publics", "a inauguré une route réparée par la voirie", "fait campagne dans sa commune"],
  cuisine: ["sert le meilleur liboke de la ville", "a gagné le concours de cuisine du quartier", "ouvre son maquis jusqu'à minuit", "apprend la cuisine aux jeunes"],
};
// choisit une star par domaine parmi les meilleurs candidats ; le choix change chaque jour
export function pickStars(cands = {}, now = Date.now(), seedNames = null) {
  const day = dayKey(now), used = new Set();
  return STAR_DOMAINS.map(d => {
    const list = (cands[d.id] || []).slice(0, 3);
    const h = hashStr(day + d.id);
    let s = list.length ? list[h % list.length] : null;
    if (!s && seedNames) { let n = seedNames(h, d.id), k = 1; while (used.has(n.prenom) && k < 6) n = seedNames(h + k++ * 7919, d.id); used.add(n.prenom); s = { id: "pnj-" + d.id + "-" + day, prenom: n.prenom, nom: n.nom, sexe: n.sexe, quartier: n.quartier, age: 22 + h % 20, pnj: true }; }
    if (!s) return null;
    const news = STAR_NEWS[d.id], titre = d.titres[(h >>> 3) % d.titres.length][s.sexe === "F" ? 1 : 0];
    return { ...s, domaine: d.id, domaineNom: d.nom, icone: d.icone, titre: s.titre || titre,
      actualites: s.actualites && s.actualites.length ? s.actualites : [0, 1, 2].map(i => ({ icone: d.icone, texte: `${s.prenom} ${news[(h + i * 7) % news.length]}.` })) };
  }).filter(Boolean);
}

// ---------------------------------------------------------------- train de vie : les dépenses du quotidien (v46)
// Chaque jour (heure de Kinshasa), un personnage adulte dépense pour vivre, selon ses moyens. Le loyer et les factures
// d'eau et d'électricité sont prélevés à part (logement, sociétés publiques). L'argent va aux entreprises des joueurs
// (TVA au Trésor) : les entreprises qui font de la publicité attirent plus de clients.
export const BUDGET_POSTS = [
  { id: "nourriture", icone: "🍚", label: "Nourriture à la maison", vers: ["supermarche", "boutique", "maquis"] },
  { id: "habits", icone: "👕", label: "Habits, coiffure et entretien", vers: ["boutique", "salon"] },
  { id: "transport", icone: "🚕", label: "Déplacements (taxi, bus, moto)", vers: ["taxi"] },
  { id: "sante", icone: "💊", label: "Santé, hygiène et savon", vers: ["pharmacie"] },
  { id: "telephone", icone: "📱", label: "Crédit téléphone et internet", vers: [] },
  { id: "formation", icone: "📚", label: "Livres, journaux et formation", vers: ["ecole"] },
  { id: "loisirs", icone: "🎉", label: "Sorties, fêtes et loisirs", vers: ["maquis", "hotel", "club"] },
  { id: "entraide", icone: "🤝", label: "Likelemba, église et entraide", vers: [] },
];
// montants en makuta par jour réel ; effets appliqués une fois par jour
export const LIFESTYLES = [
  { id: "survie", nom: "Survie", icone: "🥣", desc: "Un repas simple par jour, rien d'autre.", postes: { nourriture: 20 },
    effet: { faim: 35, sante: -2, bonheur: -4 }, tenue: 10, vitalite: 20 },
  { id: "modeste", nom: "Modeste", icone: "🍲", desc: "Deux repas, savon, un peu de transport et de crédit.", postes: { nourriture: 40, habits: 10, transport: 15, sante: 5, telephone: 5, entraide: 5 },
    effet: { faim: 55, sante: 1, bonheur: 0 }, tenue: 45, vitalite: 50 },
  { id: "confort", nom: "Confort", icone: "🏡", desc: "Bien manger, de beaux habits, taxi, soins et sorties.", postes: { nourriture: 70, habits: 30, transport: 30, sante: 15, telephone: 10, formation: 10, loisirs: 20, entraide: 10 },
    effet: { faim: 70, sante: 2, bonheur: 4 }, tenue: 75, vitalite: 75 },
  { id: "aise", nom: "Aisé", icone: "💎", desc: "Le meilleur : tenue soignée, médecin privé, voyages et fêtes.", postes: { nourriture: 120, habits: 80, transport: 60, sante: 30, telephone: 20, formation: 20, loisirs: 60, entraide: 20 },
    effet: { faim: 85, sante: 3, bonheur: 8 }, tenue: 95, vitalite: 95 },
];
export const LIFESTYLE_MIN_AGE = 18;          // avant 18 ans, l'entretien payé par les parents couvre tout
export const LIFESTYLE_RESERVE_DAYS = 10;     // en automatique, le personnage garde de quoi tenir 10 jours à ce niveau
export const lifestyleCost = id => { const l = LIFESTYLES.find(x => x.id === id); return l ? Object.values(l.postes).reduce((a, b) => a + b, 0) : 0; };
// le niveau réellement payé aujourd'hui : celui choisi, ou moins si l'argent manque ; "auto" = le personnage décide selon ses moyens
export function lifestyleFor(choice, makuta) {
  const order = LIFESTYLES.map(l => l.id);
  let i = choice && choice !== "auto" ? order.indexOf(choice) : order.length - 1;
  if (i < 0) i = 1;
  const reserve = !choice || choice === "auto" ? LIFESTYLE_RESERVE_DAYS : 1;
  while (i > 0 && lifestyleCost(order[i]) * reserve > makuta) i--;
  const l = LIFESTYLES[i];
  return lifestyleCost(l.id) <= makuta ? l : null;   // null : même la survie est trop chère (pas de repas)
}
// présentation (tenue) et vitalité : se rapprochent chaque jour du niveau de vie
export const TENUE_STEP = 10, VITALITE_STEP = 3;
const toward = (x, t, s) => x < t ? Math.min(t, x + s) : Math.max(t, x - s);
export function lifestyleStep(st = {}, l) {
  const t = st.tenue ?? 40, v = st.vitalite ?? 50;
  return l ? { tenue: toward(t, l.tenue, TENUE_STEP), vitalite: toward(v, l.vitalite, VITALITE_STEP) } : { tenue: toward(t, 0, TENUE_STEP), vitalite: toward(v, 0, VITALITE_STEP) };
}
// espérance de vie : de 55 à 80 ans selon la vitalité (bien manger, se soigner, ne pas manquer)
export const LIFE_BASE = 55, LIFE_RANGE = 25;
export const lifeExpectancy = vitalite => Math.round(LIFE_BASE + LIFE_RANGE * Math.max(0, Math.min(100, vitalite ?? 50)) / 100);
export const OLD_AGE_HEALTH = 8;              // au-delà de son espérance de vie, la santé baisse de 8 points par jour
// présentation : les postes bien payés demandent une tenue correcte
export const TENUE_JOB_MIN = 40, TENUE_JOB_PAY = 250;
export const tenueLabel = t => t >= 80 ? "très soignée" : t >= 55 ? "soignée" : t >= TENUE_JOB_MIN ? "correcte" : t >= 20 ? "négligée" : "en haillons";
export function tenueBlocks(job, tenue) {
  if (!job || tenue == null) return null;
  if ((job.salaire >= TENUE_JOB_PAY || job.formation) && tenue < TENUE_JOB_MIN)
    return `Le recruteur trouve ta tenue ${tenueLabel(tenue)} : il faut une présentation correcte (${TENUE_JOB_MIN}). Passe au train de vie « Modeste » ou mieux quelques jours.`;
  return null;
}
export function livingView(st = {}, makuta = 0, age = 30) {
  const choice = st.niveau || "auto", today = lifestyleFor(choice, makuta);
  return {
    choix: choice, minAge: LIFESTYLE_MIN_AGE, adulte: age >= LIFESTYLE_MIN_AGE,
    niveaux: LIFESTYLES.map(l => ({ id: l.id, nom: l.nom, icone: l.icone, desc: l.desc, cout: lifestyleCost(l.id), postes: l.postes, tenue: l.tenue, vitalite: l.vitalite, effet: l.effet })),
    postes: BUDGET_POSTS.map(p => ({ id: p.id, icone: p.icone, label: p.label })),
    prevu: today ? today.id : null, prevuCout: today ? lifestyleCost(today.id) : 0,
    tenue: st.tenue ?? 40, tenueLabel: tenueLabel(st.tenue ?? 40), vitalite: st.vitalite ?? 50, esperance: lifeExpectancy(st.vitalite ?? 50),
    dernier: st.dernier_jour ? { jour: st.dernier_jour, niveau: st.dernier_niveau, depense: st.depense_jour || 0 } : null,
    reserveJours: LIFESTYLE_RESERVE_DAYS,
  };
}

// ---------------------------------------------------------------- campagnes publicitaires avec un ambassadeur
// Une entreprise de joueur paie un personnage (souvent une star) pour la faire connaître. Tant que la campagne dure,
// les habitants choisissent plus souvent cette entreprise pour leurs dépenses, et le bandeau l'annonce.
export const CAMPAIGN_MAX_DAYS = 14, AMBASSADOR_MIN_AGE = 18, AMBASSADOR_TENUE = 50;
export function ambassadorFee(rep = 0, star = false) { return Math.round((100 + 8 * Math.max(0, rep)) * (star ? 3 : 1)); }   // makuta par jour
export function cannotHireAmbassador({ owns, active, self, age, rep, tenue, star, prix, jours, makuta, slogan } = {}) {
  if (!owns) return "Cette entreprise n'est pas à toi.";
  if (self) return "Tu ne peux pas être ton propre ambassadeur.";
  if (active) return "Cette entreprise a déjà une campagne en cours.";
  const j = Number(jours); if (!Number.isInteger(j) || j < 1 || j > CAMPAIGN_MAX_DAYS) return `Durée : 1 à ${CAMPAIGN_MAX_DAYS} jours.`;
  const s = String(slogan || "").trim(); if (s.length > 60) return "Slogan : 60 caractères au plus.";
  if (/https?:|www\.|\.com|\d{6,}/i.test(s.replace(/\s/g, ""))) return "Pas de lien ni de numéro de téléphone dans le slogan.";
  if (age < AMBASSADOR_MIN_AGE) return `Un ambassadeur doit avoir au moins ${AMBASSADOR_MIN_AGE} ans.`;
  if (rep <= REP_BAD) return "Cette personne a trop mauvaise réputation : elle ferait fuir tes clients.";
  if ((tenue ?? 50) < AMBASSADOR_TENUE) return "Sa tenue est trop négligée pour une publicité : elle refuse de poser comme ça.";
  const fee = ambassadorFee(rep, star);
  if (!Number.isInteger(Number(prix)) || Number(prix) < fee) return `Offre refusée : cette personne demande au moins ${fmtMakuta(fee)} par jour.`;
  if (makuta < Number(prix) * j) return `Il te faut ${fmtMakuta(Number(prix) * j)} pour payer toute la campagne.`;
  return null;
}

// ---------------------------------------------------------------- football : clubs, recrutement, championnat
// Les clubs des joueurs (type d'entreprise « club ») recrutent des personnages et jouent un match par jour contre les
// autres clubs de la ville. Noms des clubs du jeu inventés (aucun vrai club).
COMPANY_TYPES.push({ id: "club", nom: "Club de football", icone: "⚽", prix: 300000, recette: 4000, job: "joueur-club", poste: "Joueur de football", talent: "sport", salaire: 220, places: 18,
  desc: "Recrute des joueurs, joue le championnat de Kinshasa et vend des billets les jours de match." });
export const LEAGUE_NAME = "Championnat de Kinshasa";
export const NPC_CLUBS = [
  { id: "pnj-simba", nom: "Simba ya Kin", force: 62 }, { id: "pnj-ndjili", nom: "Étoile de Ndjili", force: 55 },
  { id: "pnj-kinkole", nom: "Pirogues de Kinkole", force: 50 }, { id: "pnj-lemba", nom: "Lemba Sporting", force: 58 },
  { id: "pnj-matete", nom: "Jeunesse de Matete", force: 52 }, { id: "pnj-kimbanseke", nom: "Kimbanseke United", force: 47 },
  { id: "pnj-ngaliema", nom: "Colline de Ngaliema", force: 60 }, { id: "pnj-bandal", nom: "Bandal Olympique", force: 54 },
];
export const CLUB_MIN_AGE = 16, CLUB_MAX_AGE = 38, CLUB_MIN_PLAYERS = 1, CLUB_CONTRACT_DAYS = 30;
export const MATCH_GATE = { victoire: 2500, nul: 1200, defaite: 600 };   // billetterie (makuta) versée à la caisse du club
// force d'un club de joueurs : effectif et niveau en sport (talent découvert) de ses joueurs
export function clubStrength(players = []) {
  if (!players.length) return 30;
  const lv = players.map(p => p.niveau || 25).sort((a, b) => b - a).slice(0, 11);
  return Math.round(30 + Math.min(11, players.length) * 2.5 + lv.reduce((a, b) => a + b, 0) / lv.length * 0.25);
}
// un match : la force décide en moyenne, la chance fait le reste
export function playMatch(fa, fb, r = Math.random) {
  const goals = f => { const lam = Math.max(0.3, 1.3 * f / 55); let k = 0, p = Math.exp(-lam), s = p, u = r(); while (u > s && k < 7) { k++; p *= lam / k; s += p; } return k; };
  return [goals(fa * 1.05), goals(fb)];   // petit avantage à domicile
}
export function pairClubs(clubs, day = "") {
  const list = clubs.slice().sort((a, b) => hashStr(day + a.id) - hashStr(day + b.id)), out = [];
  if (list.length % 2) { const i = list.map(c => String(c.id).startsWith("pnj-")).lastIndexOf(true); list.splice(i >= 0 ? i : list.length - 1, 1); }   // nombre impair : un club du jeu se repose
  for (let i = 0; i + 1 < list.length; i += 2) out.push([list[i], list[i + 1]]);
  return out;
}
export function standings(matches = []) {
  const t = {};
  const row = (id, nom) => (t[id] = t[id] || { id, nom, j: 0, g: 0, n: 0, p: 0, bp: 0, bc: 0, pts: 0 });
  for (const m of matches) {
    const a = row(m.dom_id, m.dom_nom), b = row(m.ext_id, m.ext_nom);
    a.j++; b.j++; a.bp += m.buts_dom; a.bc += m.buts_ext; b.bp += m.buts_ext; b.bc += m.buts_dom;
    if (m.buts_dom > m.buts_ext) { a.g++; b.p++; a.pts += 3; } else if (m.buts_dom < m.buts_ext) { b.g++; a.p++; b.pts += 3; } else { a.n++; b.n++; a.pts++; b.pts++; }
  }
  return Object.values(t).sort((x, y) => y.pts - x.pts || (y.bp - y.bc) - (x.bp - x.bc) || y.bp - x.bp);
}
export function scorersText(names = []) { const c = {}; names.forEach(n => c[n] = (c[n] || 0) + 1); return Object.entries(c).map(([n, k]) => k > 1 ? `${n} (${k})` : n).join(", ") || null; }
export const seasonKey = (now = Date.now()) => dayKey(now).slice(0, 7);   // une saison = un mois
// le joueur accepte-t-il l'offre du club ? (le personnage décide seul, comme un vrai joueur)
export function cannotRecruit({ owns, isClub, self, age, prix, current = 0, places, used, prison } = {}) {
  if (!owns) return "Ce club n'est pas à toi.";
  if (!isClub) return "Seul un club de football peut recruter des joueurs.";
  if (self) return "Tu es le président du club : recrute quelqu'un d'autre.";
  if (used >= places) return "L'effectif est complet.";
  if (prison) return "Ce joueur est en prison.";
  if (age < CLUB_MIN_AGE || age > CLUB_MAX_AGE) return `Un joueur doit avoir entre ${CLUB_MIN_AGE} et ${CLUB_MAX_AGE} ans.`;
  const min = Math.max(150, Math.round(current * 1.1));
  if (!Number.isInteger(Number(prix)) || Number(prix) < min) return `Le joueur refuse : il veut au moins ${fmtMakuta(min)} par journée (10 % de plus que son salaire actuel).`;
  if (Number(prix) > 2000) return "Salaire trop élevé : 100 e-makuta par journée au plus.";
  return null;
}

// ---------------------------------------------------------------- logos des partenaires (onglet défilant du bandeau)
// Un logo est la marque d'un vrai partenaire : il n'apparaît qu'avec un accord écrit signé. Image réduite par la page
// admin (160 × 80 au plus) et gardée en base sous forme de data URL.
export const LOGO_MAX_CHARS = 60000, LOGOS_MAX_SHOWN = 12;
export function cannotAddLogo(l = {}) {
  const nom = String(l.nom ?? "").trim();
  if (nom.length < 2 || nom.length > 40) return "Nom du partenaire : 2 à 40 caractères.";
  const s = String(l.logo || "");
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) return "Choisis une image (PNG, JPEG ou WebP).";
  if (s.length > LOGO_MAX_CHARS) return "Image trop lourde : choisis un logo plus simple.";
  const j = Number(l.jours); if (!Number.isInteger(j) || j < 1 || j > 365) return "Durée : 1 à 365 jours.";
  if (!l.accord) return "Le logo d'un partenaire n'apparaît qu'avec un accord écrit signé : coche la case.";
  return null;
}

// les amendes suivent la loi votée par le Parlement (niveau en %, 100 = montant de base)
for (const c of [...CRIMES, ...ROAD_FAULTS]) { const base = c.amende; Object.defineProperty(c, "amende", { get: () => fineOf(base), enumerable: true }); }

// ---------------------------------------------------------------- célébrités (25/11) : les personnalités publiques du jeu
// Le serveur choisit chaque jour les célébrités (vrais joueurs d'abord, sinon des personnages du jeu) et raconte
// leur parcours et leurs difficultés. Les noms des personnages du jeu sont inventés.
export const CELEB_DOMAINS = [
  { id: "politique", nom: "Politique", icone: "🏛️", couleur: "#e0603a", titres: [["Député national", "Députée nationale"], ["Sénateur", "Sénatrice"], ["Bourgmestre", "Bourgmestre"], ["Ministre", "Ministre"]],
    chiffres: [["voix aux élections", 800, 9000], ["lois votées", 3, 40], ["meetings", 20, 150]] },
  { id: "sport", nom: "Sport", icone: "⚽", couleur: "#4fc58a", titres: [["Footballeur", "Footballeuse"], ["Basketteur", "Basketteuse"], ["Boxeur", "Boxeuse"], ["Athlète", "Athlète"]],
    chiffres: [["matchs joués", 40, 300], ["buts ou victoires", 10, 120], ["trophées", 1, 9]] },
  { id: "musique", nom: "Musique", icone: "🎤", couleur: "#c084fc", titres: [["Chanteur de rumba", "Chanteuse de rumba"], ["Guitariste solo", "Guitariste solo"], ["Atalaku", "Atalaku"], ["Danseur", "Danseuse"]],
    chiffres: [["concerts", 30, 400], ["albums", 1, 8], ["musiciens dans l'orchestre", 4, 25]] },
  { id: "religion", nom: "Religion", icone: "⛪", couleur: "#f2c94c", titres: [["Pasteur", "Pasteure"], ["Prêtre", "Religieuse"], ["Chef de chorale", "Cheffe de chorale"], ["Imam", "Prédicatrice"]],
    chiffres: [["fidèles chaque dimanche", 80, 3000], ["années de service", 3, 35], ["familles aidées", 20, 600]] },
  { id: "academique", nom: "Académique", icone: "🎓", couleur: "#2d7bff", titres: [["Professeur d'université", "Professeure d'université"], ["Médecin chercheur", "Médecin chercheuse"], ["Doyen de faculté", "Doyenne de faculté"], ["Préfet des études", "Préfète des études"]],
    chiffres: [["étudiants formés", 200, 6000], ["livres et articles", 2, 60], ["années d'études", 12, 24]] },
  { id: "autres", nom: "Affaires et autres", icone: "💼", couleur: "#f2a33a", titres: [["Entrepreneur", "Entrepreneuse"], ["Chef de maquis réputé", "Cheffe de maquis réputée"], ["Couturier", "Couturière"], ["Animateur radio", "Animatrice radio"]],
    chiffres: [["employés", 3, 80], ["années d'activité", 2, 30], ["clients par jour", 30, 900]] },
];
const g = (sexe, m, f) => sexe === "F" ? f : m;
// étapes du parcours, par domaine : [âge relatif (0 = naissance, 1 = aujourd'hui), texte]
const CELEB_PATH = {
  politique: [[.15, "fait ses premiers discours au comité des élèves de son école"], [.35, "milite dans une association de jeunes de {q}"], [.5, "perd sa première élection de quelques voix, puis reprend la route des marchés"], [.7, "est {e} après une campagne de porte-à-porte dans toutes les rues"], [.9, "défend au Parlement l'eau potable et les routes de sa commune"]],
  sport: [[.2, "joue pieds nus sur le terrain de sable de {q}"], [.35, "est {r} par un entraîneur lors d'un tournoi de quartier"], [.5, "signe son premier contrat dans un club de la ville"], [.7, "marque le but de la victoire en finale du championnat"], [.9, "entraîne gratuitement les enfants du quartier le samedi"]],
  musique: [[.15, "chante à la chorale de l'église chaque dimanche"], [.35, "apprend la guitare sur un instrument prêté par un voisin"], [.5, "donne son premier concert dans un bar de Matonge, devant 30 personnes"], [.7, "voit son titre passer en boucle dans les taxis de Kinshasa"], [.9, "remplit la grande salle de la Gombe pour la première fois"]],
  religion: [[.2, "sert la messe et chante à la chorale dès l'enfance"], [.4, "étudie les textes sacrés le soir, après les cours"], [.55, "ouvre une petite communauté dans une salle de classe louée"], [.75, "organise des repas pour les familles sinistrées des inondations"], [.9, "réunit des milliers de fidèles pour une veillée de prière"]],
  academique: [[.15, "lit à la lumière d'une bougie pendant les délestages"], [.35, "décroche son Diplôme d'État avec mention"], [.5, "obtient une bourse et part étudier loin de sa famille"], [.7, "revient enseigner à l'université de Kinshasa"], [.9, "publie un livre étudié dans toutes les écoles du pays"]],
  autres: [[.2, "vend des beignets devant l'école pour aider sa mère"], [.4, "économise chaque franc dans une likelemba de quartier"], [.55, "ouvre un petit commerce dans un conteneur à {q}"], [.75, "embauche ses premiers employés, tous du quartier"], [.9, "devient un nom connu de toute la ville"]],
};
// difficultés : ce que la célébrité a traversé (vie réelle à Kinshasa)
const CELEB_HARD = {
  commun: [["💡", "Les délestages", "Des années à travailler sans électricité, avec une lampe torche et un groupe électrogène emprunté."], ["🌧️", "L'inondation", "Une nuit de pluie a emporté la maison familiale : il a fallu tout recommencer chez un oncle."], ["💸", "Le manque d'argent", "Les frais scolaires impayés ont failli tout arrêter. Un voisin a payé une année entière."], ["🚕", "Les embouteillages", "Trois heures de route chaque jour pour aller travailler, en taxi-bus ou à pied."], ["🩺", "La maladie", "Un paludisme grave l'a cloué au lit pendant des semaines, loin de ses projets."]],
  politique: [["📢", "La rue en colère", "Une loi impopulaire a fait descendre les habitants dans la rue : il a fallu écouter et corriger."], ["🗳️", "La défaite", "Après une défaite à sa première élection, il a fallu un an pour reconstruire sa réputation."], ["📰", "Les rumeurs", "Des accusations sans preuve dans les journaux ont fait douter ses propres électeurs."]],
  sport: [["🦵", "La blessure", "Une blessure au genou : toute une saison loin des terrains, à se soigner sans salaire."], ["👟", "Le matériel", "Pas de chaussures de sport pendant des années : il jouait pieds nus ou avec des chaussures trop grandes."], ["🧳", "L'exil", "Un club étranger a promis beaucoup puis n'a rien payé : retour à Kinshasa sans argent."]],
  musique: [["🎸", "Les producteurs", "Un producteur est parti avec l'argent du premier album. Tout a été réenregistré."], ["🔇", "Le piratage", "Ses chansons ont circulé partout sans qu'il ne touche un franc."], ["🎤", "La concurrence", "Des mois à chanter dans des salles vides avant que le public ne vienne."]],
  religion: [["🏚️", "Le lieu de culte", "Expulsée trois fois de salles louées, la communauté a prié sous une bâche."], ["🤲", "La confiance", "Il a fallu prouver chaque jour que l'argent des dons allait vraiment aux familles."]],
  academique: [["📚", "Les livres", "Pas de bibliothèque près de chez lui : il recopiait les livres des autres à la main."], ["✈️", "Le départ", "Partir étudier loin, c'était laisser sa famille sans aide pendant des années."], ["🧾", "Les salaires", "Des mois de salaire en retard à l'université, comme beaucoup d'enseignants."]],
  autres: [["🏪", "La faillite", "Un premier commerce a fermé au bout d'un an : trop de crédits jamais remboursés."], ["🧾", "Les taxes", "Les tracasseries et les taxes ont failli étouffer l'entreprise naissante."], ["🔥", "L'incendie", "Un incendie au marché a détruit tout le stock en une nuit."]],
};
const CELEB_QUOTES = ["« Kinshasa ne donne rien, mais elle n'oublie jamais ceux qui se battent. »", "« Je suis parti de rien, alors je n'ai jamais eu peur de tout perdre. »", "« Le talent ouvre la porte, le travail fait entrer. »", "« Chaque délestage m'a appris la patience. »", "« Ma mère disait : le fleuve ne remonte jamais, avance. »", "« On ne réussit jamais seul : tout le quartier était derrière moi. »"];
export function celebStory(c, seed = 1) {
  let h = seed >>> 0 || 1; const r = () => ((h = (h * 1103515245 + 12345) >>> 0) / 4294967296);
  const d = c.domaine, age = Math.max(18, c.age || 30), sx = c.sexe;
  const fill = t => t.replace("{q}", c.quartier || "Kinshasa").replace("{e}", g(sx, "élu", "élue")).replace("{r}", g(sx, "repéré", "repérée"));
  const parcours = [{ age: 0, icone: "👶", texte: `Naît à ${c.quartier || "Kinshasa"}, dans une famille de ${2 + Math.floor(r() * 6)} enfants.` }]
    .concat((CELEB_PATH[d] || CELEB_PATH.autres).map(([k, t]) => ({ age: Math.round(age * k), icone: (CELEB_DOMAINS.find(x => x.id === d) || {}).icone || "⭐", texte: `${c.prenom} ${fill(t)}.` })));
  const pool = [...(CELEB_HARD[d] || []), ...CELEB_HARD.commun], difficultes = [];
  while (difficultes.length < 3 && pool.length) { const [icone, titre, texte] = pool.splice(Math.floor(r() * pool.length), 1)[0]; difficultes.push({ icone, titre, texte: texte.replace(/\bil\b(?! a fallu| fallait)/g, g(sx, "il", "elle")).replace(/\blui\b/g, g(sx, "lui", "elle")).replace("cloué", g(sx, "cloué", "clouée")) }); }
  const D = CELEB_DOMAINS.find(x => x.id === d) || CELEB_DOMAINS[5];
  const chiffres = D.chiffres.map(([label, a, b]) => ({ label, valeur: Math.round(a + r() * (b - a)) }));
  return { parcours, difficultes, chiffres, citation: CELEB_QUOTES[Math.floor(r() * CELEB_QUOTES.length)] };
}
// mouvements d'un vrai joueur : ce qui le grandit, et ce qui l'a mis à l'épreuve
const HARD_ICONS = ["🚑", "🚔", "⚖️", "🔒", "😢", "🕯️", "🚪", "⚠️", "📢", "🆘", "💔"];
const PROUD_ICONS = ["🎖️", "🏆", "🎓", "💼", "⚽", "📜", "🏛️", "📣", "🌟", "🏠", "💍"];
export const celebClean = (t, argent = false) => String(t).replace(argent ? /$^/ : /\d[\d\s.,]*\s*e-makuta/g, "de l'argent").replace(/^Ton projet : /, "").replace(/\s*\((réputation|popularité)[^)]*\)/g, "")
  .replace(/ (Ta|Ton|Tes|Tu|Félicitations)\b[^.!]*[.!]/g, "").replace(/(?<!\p{L})ta(?!\p{L})/gu, "sa").replace(/(?<!\p{L})ton(?!\p{L})/gu, "son").replace(/(?<!\p{L})tes(?!\p{L})/gu, "ses").trim();   // texte public : pas de montants privés ni de « tu »
export function celebFromMoves(c, moves = [], now = Date.now()) {
  const clean = (t, ic) => celebClean(t, ["📜", "🏛️", "🎖️", "🗳️"].includes(ic));   // les décisions publiques gardent leurs montants
  const base = celebStory(c, hashStr(c.id || c.prenom));
  const proud = moves.filter(m => PROUD_ICONS.includes(m.icone)).slice(0, 5).map(m => ({ age: c.age != null ? Math.max(0, c.age - Math.floor((now - m.le) / (365.25 * 864e5))) : null, icone: m.icone, texte: clean(m.texte, m.icone), le: m.le }));
  const hard = moves.filter(m => HARD_ICONS.includes(m.icone)).slice(0, 4).map(m => ({ icone: m.icone, titre: new Date(m.le).toLocaleDateString("fr-FR"), texte: clean(m.texte, m.icone), date: true }));
  return { ...base, parcours: [{ age: 0, icone: "👶", texte: `Naît à ${c.quartier || "Kinshasa"}.` }, ...proud.reverse()], difficultes: hard, vraieVie: true };
}
// liste du jour : 3 célébrités par domaine au plus ; les joueurs d'abord, complétés par des personnages du jeu
export function pickCelebrities(cands = {}, now = Date.now(), nameOf = null) {
  const day = dayKey(now), out = [];
  for (const D of CELEB_DOMAINS) {
    const list = (cands[D.id] || []).slice(0, 3).map(x => ({ ...x, domaine: D.id, joueur: true }));
    for (let i = list.length; i < 3; i++) {
      let h = hashStr(day.slice(0, 7) + D.id + i); const r = () => ((h = (h * 1103515245 + 12345) >>> 0) / 4294967296);
      const sx = r() < .5 ? "F" : "M", n = nameOf ? nameOf(r, sx) : newIdentity(r, sx);
      list.push({ id: `pnj-${D.id}-${i}`, prenom: n.firstName, nom: n.lastName, sexe: sx, quartier: n.quartier, age: 28 + Math.floor(r() * 40), domaine: D.id, pnj: true, rep: 20 + Math.floor(r() * 70) });
    }
    list.forEach((x, i) => { x.titre = x.titre || D.titres[(hashStr(x.id) + i) % D.titres.length][x.sexe === "F" ? 1 : 0]; x.icone = D.icone; x.domaineNom = D.nom; x.couleur = D.couleur; });
    out.push(...list);
  }
  const players = out.filter(x => x.joueur), pool = players.length ? players : out;
  return { domaines: CELEB_DOMAINS.map(({ id, nom, icone, couleur }) => ({ id, nom, icone, couleur })), celebrites: out, aLaUne: pool[hashStr(day) % pool.length].id, jour: day };
}

// ---------------------------------------------------------------- réactions de la rue (le serveur décide des scénarios)
// Une décision impopulaire peut faire descendre les habitants dans la rue : l'auteur perd de la réputation.
export function protestChance(type, valeur) {
  if (type === "tva") return valeur >= 18 ? Math.min(.9, (valeur - 16) * .15) : 0;
  if (type === "amendes") return valeur >= 150 ? (valeur - 100) / 250 : 0;
  if (type === "salaires") return valeur < 100 ? (100 - valeur) / 40 : 0;
  if (type === "budget") return (valeur.sante || 0) + (valeur.ecole || 0) === 0 ? .25 : 0;
  return 0;
}
const PROTEST_PLACES = ["au rond-point Victoire", "devant le Palais du peuple", "au marché de la Gombe", "sur le boulevard du 30 Juin", "au rond-point Ngaba", "devant la maison communale de Kalamu"];
export function protestText(type, valeur, seed = 1) {
  const lieu = PROTEST_PLACES[seed % PROTEST_PLACES.length];
  const why = { tva: `contre la TVA à ${valeur} % : « tout est devenu trop cher »`, amendes: `contre des amendes à ${valeur} % : « la police nous ruine »`, salaires: `des agents publics contre la baisse de leurs salaires (${valeur} %)`, budget: "contre un budget sans argent pour la santé ni l'école" }[type];
  return `Manifestation ${lieu} ${why}.`;
}
export const PROTEST_REP = 5;

// ---- la vie en direct d'une célébrité (26/11) : où elle habite, ce qu'elle fait à l'heure de Kinshasa, son entourage
// lieux : type de scène dessinée à l'écran
const AGENDAS = {
  politique: [[5, 7, "maison", "Prière et lecture des journaux à la maison"], [7, 8, "route", "En route vers le Palais du peuple, escorté"], [8, 13, "parlement", "En séance au Palais du peuple"], [13, 14, "maquis", "Déjeuner de travail avec des collègues"], [14, 17, "quartier", "Visite d'un chantier dans sa commune"], [17, 19, "bureau", "Reçoit les habitants de sa commune"], [19, 22, "maison", "En famille, dîner à la maison"], [22, 29, "nuit", "Dort chez lui"]],
  sport: [[5, 7, "quartier", "Footing au bord du fleuve"], [7, 8, "maison", "Petit-déjeuner et soins"], [8, 11, "stade", "Entraînement au stade"], [11, 13, "salle", "Musculation et récupération"], [13, 15, "maison", "Repas et sieste"], [15, 17, "stade", "Séance tactique avec l'équipe"], [17, 19, "quartier", "Signe des autographes pour les enfants"], [19, 22, "maison", "Soirée tranquille à la maison"], [22, 29, "nuit", "Dort (le repos, c'est sacré)"]],
  musique: [[5, 11, "nuit", "Dort après le concert de la nuit"], [11, 13, "maison", "Écrit une nouvelle chanson"], [13, 16, "studio", "Répétition avec l'orchestre au studio"], [16, 18, "radio", "Interview à la radio"], [18, 20, "maison", "Se prépare : tenue de scène et coiffure"], [20, 24, "scene", "En concert dans une salle de Matonge"], [24, 29, "maquis", "Fête avec les musiciens après le concert"]],
  religion: [[5, 7, "eglise", "Prière du matin à l'église"], [7, 9, "maison", "Petit-déjeuner en famille"], [9, 12, "quartier", "Visite les malades et les familles en difficulté"], [12, 14, "maison", "Repas et méditation"], [14, 17, "eglise", "Répétition de la chorale et préparation du culte"], [17, 20, "eglise", "Culte du soir devant les fidèles"], [20, 22, "maison", "Conseille des couples à la maison"], [22, 29, "nuit", "Dort chez lui"]],
  academique: [[5, 7, "maison", "Lecture et préparation des cours"], [7, 8, "route", "Route vers l'université"], [8, 12, "universite", "Donne cours à l'université"], [12, 13, "maquis", "Déjeuner avec des étudiants"], [13, 16, "bibliotheque", "Recherche à la bibliothèque"], [16, 18, "universite", "Corrige les copies et reçoit les étudiants"], [18, 22, "maison", "Écrit son prochain livre à la maison"], [22, 29, "nuit", "Dort chez lui"]],
  autres: [[5, 7, "maison", "Se lève tôt, prière et café"], [7, 12, "boutique", "Ouvre et dirige son commerce"], [12, 13, "maquis", "Déjeuner rapide au maquis"], [13, 17, "marche", "Négocie avec les fournisseurs au marché"], [17, 19, "boutique", "Fait la caisse avec ses employés"], [19, 22, "maison", "Dîner en famille"], [22, 29, "nuit", "Dort chez lui"]],
};
const HOMES = [[0, "Maison familiale de trois pièces"], [30, "Belle maison avec cour et manguier"], [55, "Villa avec groupe électrogène et gardien"], [80, "Grande villa avec piscine et vue sur le fleuve"]];
const RIDES = [[0, "les taxis-bus et la moto"], [30, "une voiture d'occasion"], [55, "un 4x4 avec chauffeur"], [80, "un convoi de 4x4 avec chauffeur et escorte"]];
const ENTOURAGE = {
  politique: ["un chef de cabinet", "deux gardes du corps", "une attachée de presse"], sport: ["un entraîneur personnel", "un agent", "un kiné"], musique: ["un orchestre de 12 musiciens", "un manager", "des danseuses"],
  religion: ["les diacres de l'église", "la chorale", "un comité de femmes"], academique: ["des assistants de recherche", "des doctorants"], autres: ["des employés du quartier", "un comptable", "un chauffeur"],
};
export function celebLive(c, now = Date.now()) {
  const h = kinHour(now), m = new Date(now + 36e5).getUTCMinutes(), d = c.domaine in AGENDAS ? c.domaine : "autres";
  const dimanche = new Date(now + 36e5).getUTCDay() === 0;
  const src = d === "religion" && dimanche ? AGENDAS.religion.map(x => x[0] === 9 ? [9, 12, "eglise", "Grand culte du dimanche devant les fidèles"] : x) : AGENDAS[d];
  const ag = src.map(([a, b, lieu, texte]) => ({ de: a % 24, a: b % 24, lieu, texte: texte.replace("chez lui", g(c.sexe, "chez lui", "chez elle")).replace("escorté", g(c.sexe, "escorté", "escortée")) }));
  const hh = h < 5 ? h + 24 : h;   // la nuit continue après minuit
  let i = src.findIndex(([a, b]) => hh >= a && hh < b); if (i < 0) i = 0;
  let maintenant = { ...ag[i] };
  if (c.prison) maintenant = { lieu: "prison", texte: "En cellule au commissariat (24 h)" };
  else if (c.blesse) maintenant = { lieu: "hopital", texte: "Au centre de santé après un accident" };
  const rep = Math.max(0, c.rep || 0), lvl = a => [...a].reverse().find(([min]) => rep >= min)[1];
  const quartier = (c.logement && c.logement.quartier) || c.quartier || "Gombe";
  const cv = communeView(quartier);
  const maison = c.logement ? `${c.logement.statut === "proprio" ? "Propriétaire" : "Locataire"} d'une maison à ${quartier}` : lvl(HOMES) + " à " + quartier;
  let s = hashStr(c.id || c.prenom); const r = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  const enfants = c.age > 25 ? Math.floor(r() * 5) : 0, marie = c.age > 24 && r() < .7;
  return {
    heure: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`, nuit: h >= 19 || h < 6, maintenant, agenda: ag, indice: i,
    maison, commune: cv ? { nom: cv.nom, zone: cv.zone, bon: cv.bon, mauvais: cv.mauvais } : { nom: quartier },
    transport: /Président|Ministre|Gouverneur/.test(c.titre || "") ? "Se déplace en cortège officiel de l'État, avec escorte" : `Se déplace avec ${lvl(RIDES)}`, train: c.train || null,
    famille: c.vraieVie ? null : `${marie ? g(c.sexe, "Marié", "Mariée") : "Célibataire"}${enfants ? `, ${enfants} enfant${enfants > 1 ? "s" : ""}` : ", pas d'enfant"}`,
    entourage: ENTOURAGE[d],
  };
}

// ---------------------------------------------------------------- dîme, offrandes et visites sur place
// Comme dans la vraie vie : la dîme = 10 % des revenus du mois, une fois par mois ; l'offrande est libre.
// Chaque don à un pasteur joueur publie un reçu dans le Journal de Kinshasa (transparence).
export const OFFERING = { minMakuta: 20, maxMakuta: 20000, dimeTaux: .1, dimeJours: 30, metiers: ["pasteur", "grand-pasteur", "chef-chorale"] };
// les 100 premiers inscrits (« pionniers ») entrent vraiment dans les bâtiments en 3D : pièces meublées, personnel qui sert
export const PIONEERS = 100;
export const pioneerView = (rang, inscrits) => ({ pionnier: rang > 0 && rang <= PIONEERS, rang, places: Math.max(0, PIONEERS - (inscrits || 0)), max: PIONEERS });
// comme toute recette : l'église paie l'impôt sur les dons reçus (10 %, retenu à la source et versé au Trésor)
export const offeringTax = montant => Math.round(montant * TAX.recettes);
export const titheOf = revenus30 => Math.max(OFFERING.minMakuta, Math.round((revenus30 || 0) * OFFERING.dimeTaux));
export function cannotGiveOffering({ type, montant, solde, toSelf, dimeDuMois, religieux }) {
  if (!religieux) return "Les dons vont seulement aux pasteurs, aux églises et aux chorales.";
  if (toSelf) return "Tu ne peux pas te faire un don à toi-même.";
  if (!["dime", "offrande"].includes(type)) return "Choisis la dîme ou une offrande.";
  if (type === "dime" && dimeDuMois) return "Tu as déjà payé ta dîme ce mois-ci. Tu peux encore donner une offrande.";
  if (!Number.isInteger(montant) || montant < OFFERING.minMakuta) return "Le don minimum est de 1 e-makuta.";
  if (montant > OFFERING.maxMakuta) return "Le don maximum est de 1 000 e-makuta à la fois.";
  if (solde < montant) return "Pas assez d'argent pour ce don.";
  return null;
}
export function offeringReceipt({ de, vers, titre, type, montant, numero }) {
  const impot = offeringTax(montant);
  return `Reçu n° ${numero} · ${de} a ${type === "dime" ? "versé sa dîme" : "donné une offrande"} de ${fmtMakuta(montant)} à ${vers}${titre ? " (" + titre.toLowerCase() + ")" : ""}, dont ${fmtMakuta(impot)} d'impôt versé au Trésor.`;
}
// ce qu'on peut aller voir sur place selon ce que fait la célébrité en ce moment : [titre, prix en makuta, bonheur gagné]
export const PUBLIC_EVENTS = {
  eglise: ["⛪ Culte", 0, 8], scene: ["🎤 Concert", 100, 14], stade: ["⚽ Match ou entraînement ouvert", 40, 10], parlement: ["🏛️ Séance publique, depuis la tribune", 0, 4],
  universite: ["🎓 Cours public", 0, 5], radio: ["📻 Émission en public", 0, 4], boutique: ["🏪 Visite de sa boutique", 0, 3], marche: ["🧺 Rencontre au marché", 0, 3], quartier: ["👋 Rencontre dans le quartier", 0, 4],
};
export function celebEvent(live) {
  const L = live && live.maintenant, E = L && PUBLIC_EVENTS[L.lieu];
  if (!E || live.nuit && L.lieu === "quartier") return null;
  return { lieu: L.lieu, titre: E[0], prix: E[1], bonheur: E[2], texte: L.texte };
}
export const CELEB_VISITS_PER_DAY = 3;

// ---------------------------------------------------------------- pensée du jour (IA facultative)
// Une petite IA peut écrire ce que le personnage pense aujourd'hui. Elle ne décide RIEN : les règles du jeu
// (besoins, caractère, consignes, argent) restent seules à agir. Sans IA (démo, panne, quota), un texte
// écrit à la main prend le relais. Une seule pensée par personnage et par jour.
export const THOUGHT_MAX = 220;
export const THOUGHT_MODEL = "@cf/meta/llama-3.1-8b-instruct";
const THOUGHT_BANNED = /https?:|www\.|@|\b(sexe?|sexuel|nu(e|es)?|tuer|meurtre|suicide|drogue|cocaïne|arme|fusil|pistolet|viol)\b/i;
const lc1 = s => s ? s.charAt(0).toLowerCase() + s.slice(1) : s;
export function thoughtFacts(v, caractere = null) {
  const p = (v && v.perso) || {}, b = p.besoins || {};
  const car = CARACTERES.find(c => c.id === caractere);
  const job = v && v.travail && (v.travail.emploiEntreprise ? v.travail.emploiEntreprise.poste || v.travail.emploiEntreprise.nom : (JOBS.find(j => j.id === v.travail.metier) || {}).nom);
  return { prenom: p.prenom || "Il", fem: p.sexe === "F", age: Math.floor(p.age || 0), quartier: p.quartier || "Kinshasa", caractere: car ? car.nom : null,
    metier: job || null, faim: b.hunger, energie: b.energy, moral: b.happiness, sante: b.health, makuta: p.makuta || 0,
    faits: ((v && v.mouvements) || []).slice(0, 4).map(m => m.texte).filter(Boolean) };
}
// texte écrit à la main : le besoin le plus urgent d'abord, puis l'humeur selon le caractère
export function thoughtFallback(F, now = Date.now()) {
  const r = rng(hashStr("pensee" + dayKey(now) + F.prenom)), pick = a => a[Math.floor(r() * a.length)], e = F.fem ? "e" : "";
  if (F.age < 3) return pick(["Maman, papa… j'ai envie de jouer.", "Tout est grand et bruyant dehors. J'aime regarder les gens."]);
  if (F.sante !== undefined && F.sante < 40) return pick([`Je ne me sens pas bien. Si personne ne m'emmène au centre de santé, ça va empirer.`, `J'ai mal partout aujourd'hui. Il faut que je me soigne avant d'aller où que ce soit.`]);
  if (F.faim !== undefined && F.faim < 30) return pick([`J'ai le ventre vide. Un bon plat de fumbwa au maquis, voilà tout ce que je demande.`, `La faim me tient depuis ce matin. Je ne pense qu'à manger.`]);
  if (F.energie !== undefined && F.energie < 20) return pick([`Je suis épuisé${e}. Aujourd'hui, je rentre tôt dormir.`, `Mes jambes ne me portent plus. Un peu de repos, sinon je vais tomber.`]);
  if (F.makuta < 100) return pick([`Les poches sont vides. Il faut que je trouve un petit boulot à ${F.quartier}.`, `Pas un makuta en trop. Je compte chaque dépense aujourd'hui.`]);
  const byCar = {
    "Travailleur": [`Le travail, c'est la seule route qui mène quelque part. Je commence tôt aujourd'hui.`],
    "Paresseux": [`Pourquoi courir ? La journée est longue, je verrai bien.`],
    "Généreux": [`Si je gagne un peu plus aujourd'hui, j'aiderai un voisin.`],
    "Avare": [`Chaque makuta gardé est un makuta gagné. Pas de dépenses inutiles.`],
    "Colérique": [`Que personne ne me cherche aujourd'hui, je n'ai pas la patience.`],
    "Jaloux": [`Le voisin a encore acheté quelque chose de neuf… et moi alors ?`],
    "Honnête": [`Je préfère peu gagner mais dormir tranquille.`],
    "Rusé et malhonnête": [`Il y a toujours une affaire à faire pour qui garde les yeux ouverts.`],
  };
  const base = [`Kinshasa bouge déjà. Aujourd'hui, je veux avancer un peu plus qu'hier.`, `Il fait chaud à ${F.quartier}. Je vais voir ce que la journée me réserve.`,
    F.metier ? `Encore une journée comme ${lc1(F.metier)}. Un jour, j'aurai mieux.` : `Je cherche encore ma voie. Peut-être une formation, peut-être un commerce.`];
  return pick((F.caractere && byCar[F.caractere] || []).concat(base));
}
export function thoughtPrompt(F) {
  const etat = [F.faim !== undefined && `faim ${100 - F.faim}/100`, F.energie !== undefined && `énergie ${F.energie}/100`, F.moral !== undefined && `moral ${F.moral}/100`, F.sante !== undefined && `santé ${F.sante}/100`].filter(Boolean).join(", ");
  return [
    { role: "system", content: "Tu écris la pensée intime du jour d'un personnage d'un jeu de simulation de vie à Kinshasa (RDC). Réponds en français simple, à la première personne, en une ou deux phrases courtes (moins de 200 caractères), sans guillemets. Tu peux glisser un mot de lingala courant. N'invente aucun événement, aucune somme d'argent, aucune personne réelle et aucune marque. Rien de violent, sexuel, haineux ou illégal. Ne donne aucun conseil réel." },
    { role: "user", content: `Personnage : ${F.prenom}, ${F.fem ? "femme" : "homme"}, ${F.age} ans, quartier ${F.quartier}${F.caractere ? `, caractère ${F.caractere.toLowerCase()}` : ""}${F.metier ? `, métier ${lc1(F.metier)}` : ""}. État : ${etat || "normal"}. Ce qui lui est arrivé récemment : ${F.faits.length ? F.faits.join(" ; ") : "rien de spécial"}. Écris sa pensée du jour.` },
  ];
}
// filtre de sortie : texte court, propre ; sinon null (le texte écrit à la main est utilisé)
export function cleanThought(t) {
  if (typeof t !== "string") return null;
  let s = t.replace(/[\r\n]+/g, " ").replace(/^[\s"«“'*-]+|[\s"»”'*]+$/g, "").replace(/\s+/g, " ").trim();
  if (s.length < 12 || THOUGHT_BANNED.test(s)) return null;
  if (s.length > THOUGHT_MAX) { const cut = s.slice(0, THOUGHT_MAX), i = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? ")); s = i > 40 ? cut.slice(0, i + 1) : cut.replace(/\s+\S*$/, "") + "…"; }
  return s;
}
