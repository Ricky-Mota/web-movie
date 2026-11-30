"""Commerces et lieux réels de Kinshasa pour 2 Life.

Entrée : un extrait des lieux Overture Maps (thème places, CDLA Permissive 2.0 / ODbL selon la source),
         liste JSON de [nom, basic_category, taxonomy, operating_status, confidence, lon, lat],
         et la carte assets/kinshasa.js (préparée par prep_kinshasa.py).
Sortie : assets/lieux-kinshasa.js : window.ZBOSS_LIEUX = { attribution, kinds, list }.

Règle du jeu : seuls l'emplacement et le type d'activité sont réels. Le nom affiché est TOUJOURS inventé
(jamais le vrai nom, jamais une marque). Chaque lieu est rattaché au bâtiment de la carte qui le contient
(ou le plus proche à moins de 15 m) et reçoit une enseigne sur la façade qui donne sur la rue la plus proche.

Usage : python3 -I tools/prep_lieux.py places.json assets/kinshasa.js assets/lieux-kinshasa.js
"""
import json, math, sys, hashlib, unicodedata

W_, S_, E_, N_ = 15.2756, -4.3520, 15.3450, -4.2960
LATC = (S_ + N_) / 2
KX = 111320 * math.cos(math.radians(LATC)) * 10
KY = 110574 * 10

# taxonomie Overture -> (pièce du jeu, icône, activité affichée, famille de noms)
TAX = {
    "restaurant": ("resto", "🍲", "Restaurant", "resto"), "african_restaurant": ("resto", "🍲", "Restaurant congolais", "resto"),
    "fast_food_restaurant": ("resto", "🍔", "Fast-food", "fast"), "burger_restaurant": ("resto", "🍔", "Fast-food", "fast"),
    "chicken_restaurant": ("resto", "🍗", "Poulet braisé", "resto"), "bar_and_grill_restaurant": ("resto", "🍢", "Grillades", "resto"),
    "casual_eatery": ("resto", "🍲", "Malewa", "resto"), "cafe": ("resto", "☕", "Café", "cafe"),
    "french_restaurant": ("resto", "🍽️", "Restaurant", "resto"), "indian_restaurant": ("resto", "🍛", "Restaurant", "resto"),
    "bar": ("resto", "🍺", "Bar · nganda", "bar"), "pub": ("resto", "🍺", "Bar", "bar"), "tapas_bar": ("resto", "🍺", "Bar", "bar"),
    "lounge": ("resto", "🍸", "Lounge", "lounge"), "dance_club": ("club", "🪩", "Boîte de nuit", "club"), "music_venue": ("club", "🎶", "Salle de musique", "club"),
    "christian_place_of_worship": ("eglise", "⛪", "Église", "eglise"), "religious_organization": ("eglise", "⛪", "Église", "eglise"),
    "protestant_place_of_worship": ("eglise", "⛪", "Église protestante", "eglise"), "pentecostal_place_of_worship": ("eglise", "⛪", "Église de réveil", "eglise"),
    "roman_catholic_place_of_worship": ("eglise", "⛪", "Paroisse catholique", "paroisse"),
    "clothing_store": ("magasin", "👗", "Vêtements", "mode"), "fashion_and_apparel_store": ("magasin", "👗", "Mode", "mode"),
    "fashion_boutique": ("magasin", "👗", "Boutique de mode", "mode"), "womens_clothing_store": ("magasin", "👗", "Mode femme", "mode"),
    "mens_clothing_store": ("magasin", "👔", "Mode homme", "mode"), "shoe_store": ("magasin", "👞", "Chaussures", "mode"),
    "fashion_accessories_store": ("magasin", "👜", "Accessoires", "mode"), "jewelry_store": ("magasin", "💍", "Bijouterie", "mode"),
    "shopping": ("magasin", "🛍️", "Boutique", "boutique"), "department_store": ("magasin", "🛍️", "Grand magasin", "boutique"),
    "shopping_mall": ("magasin", "🛍️", "Galerie marchande", "galerie"), "second_hand_store": ("magasin", "🛍️", "Friperie · bilokos", "boutique"),
    "furniture_store": ("magasin", "🛋️", "Meubles", "boutique"), "hardware_store": ("magasin", "🔧", "Quincaillerie", "quinc"),
    "building_supply_store": ("magasin", "🧱", "Matériaux", "quinc"), "bookstore": ("magasin", "📚", "Librairie", "boutique"),
    "flowers_and_gifts_store": ("magasin", "💐", "Fleurs et cadeaux", "boutique"), "party_supply_store": ("magasin", "🎉", "Articles de fête", "boutique"),
    "beauty_supply_store": ("magasin", "💄", "Cosmétiques", "beaute"), "auto_parts_store": ("magasin", "🔩", "Pièces auto", "garage"),
    "beauty_salon": ("magasin", "💇", "Salon de beauté", "salon"), "hair_salon": ("magasin", "💇", "Salon de coiffure", "salon"), "spa": ("magasin", "💆", "Spa", "salon"),
    "mobile_phone_store": ("phones", "📱", "Téléphones", "tel"), "electronics_store": ("phones", "📺", "Électronique", "tel"), "computer_store": ("phones", "💻", "Informatique", "tel"),
    "grocery_store": ("alim", "🛒", "Alimentation", "alim"), "convenience_store": ("alim", "🛒", "Supérette", "alim"), "warehouse_club_store": ("alim", "📦", "Dépôt", "depot"),
    "hotel": ("openspace", "🏨", "Hôtel", "hotel"), "lodging": ("openspace", "🏨", "Résidence", "hotel"), "resort": ("openspace", "🏨", "Hôtel", "hotel"),
    "hospital": ("hopital", "🏥", "Clinique", "clinique"), "health_care": ("hopital", "🩺", "Centre de santé", "clinique"), "outpatient_care_facility": ("hopital", "🩺", "Centre de santé", "clinique"),
    "pharmacy": ("magasin", "💊", "Pharmacie", "pharma"),
    "bank_or_credit_union": ("office", "🏦", "Banque", "banque"), "financial_service": ("office", "💰", "Services financiers", "banque"), "money_transfer_service": ("office", "💸", "Transfert d'argent", "cash"),
    "college_university": ("openspace", "🎓", "Institut supérieur", "univ"), "school": ("openspace", "🏫", "Complexe scolaire", "ecole"), "elementary_school": ("openspace", "🏫", "École primaire", "ecole"),
    "high_school": ("openspace", "🏫", "Lycée", "ecole"), "private_school": ("openspace", "🏫", "École privée", "ecole"), "public_school": ("openspace", "🏫", "École", "ecole"), "education": ("openspace", "📖", "Centre de formation", "ecole"),
    "professional_service": ("openspace", "🏢", "Bureau", "bureau"), "real_estate_service": ("openspace", "🏘️", "Agence immobilière", "agence"), "real_estate_agent": ("openspace", "🏘️", "Agence immobilière", "agence"),
    "travel_service": ("openspace", "✈️", "Agence de voyages", "voyage"), "travel_company": ("openspace", "✈️", "Agence de voyages", "voyage"), "tour_operator": ("openspace", "✈️", "Agence de voyages", "voyage"),
    "printing_service": ("openspace", "🖨️", "Imprimerie", "imprim"), "attorney_or_law_firm": ("openspace", "⚖️", "Cabinet d'avocats", "cabinet"),
    "marketing_agency": ("openspace", "📣", "Agence de communication", "agence"), "advertising_agency": ("openspace", "📣", "Agence de communication", "agence"),
    "information_technology_company": ("openspace", "💻", "Société informatique", "tech"), "computer_hardware_company": ("openspace", "💻", "Société informatique", "tech"), "it_service_and_computer_repair": ("openspace", "💻", "Réparation informatique", "tech"),
    "media_news_company": ("openspace", "📰", "Média", "media"), "party_and_event_planning": ("openspace", "🎉", "Salle de fêtes", "fete"), "event_photography_service": ("openspace", "📷", "Studio photo", "studio"),
    "non_governmental_association": ("openspace", "🤝", "ONG", "ong"), "social_or_community_service": ("openspace", "🤝", "Association", "ong"),
    "building_or_construction_service": ("openspace", "🏗️", "Entreprise de construction", "btp"), "contractor": ("openspace", "🏗️", "Entreprise de construction", "btp"),
    "government_office": ("office", "🏛️", "Bureau administratif", "admin"), "town_hall": ("office", "🏛️", "Maison communale", "admin"),
    "automotive_repair": ("openspace", "🔧", "Garage", "garage"), "auto_dealer": ("openspace", "🚗", "Vente de voitures", "garage"), "car_rental_service": ("openspace", "🚗", "Location de voitures", "garage"),
    "gym": ("openspace", "🏋️", "Salle de sport", "sport"), "freight_and_cargo_service": ("openspace", "📦", "Transport et fret", "fret"),
}
# catégorie de base -> taxonomie équivalente (quand la taxonomie précise n'est pas dans la table)
BASIC = {"restaurant": "restaurant", "fast_food_restaurant": "fast_food_restaurant", "casual_eatery": "casual_eatery", "cafe": "cafe", "bar": "bar", "lounge": "lounge",
         "christian_place_of_worship": "christian_place_of_worship", "religious_organization": "religious_organization", "fashion_and_apparel_store": "fashion_and_apparel_store",
         "shopping": "shopping", "personal_or_beauty_service": "beauty_salon", "personal_care_and_beauty_store": "beauty_supply_store", "electronics_store": "electronics_store",
         "food_and_beverage_store": "grocery_store", "hotel": "hotel", "lodging": "lodging", "hospital": "hospital", "health_care": "health_care", "bank_or_credit_union": "bank_or_credit_union",
         "financial_service": "financial_service", "college_university": "college_university", "place_of_learning": "education", "education": "education", "elementary_school": "elementary_school",
         "specialty_school": "education", "professional_service": "professional_service", "corporate_or_business_office": "professional_service", "real_estate_service": "real_estate_service",
         "travel_service": "travel_service", "printing_service": "printing_service", "attorney_or_law_firm": "attorney_or_law_firm", "government_office": "government_office",
         "hardware_home_and_garden_store": "hardware_store", "shopping_mall": "shopping_mall", "warehouse_club_store": "warehouse_club_store", "automotive_service": "automotive_repair",
         "auto_dealer": "auto_dealer", "dance_club": "dance_club", "event_or_party_service": "party_and_event_planning", "social_or_community_service": "social_or_community_service",
         "wellness_service": "spa", "media_service": "media_news_company", "building_or_construction_service": "building_or_construction_service", "technical_service": "it_service_and_computer_repair",
         "b2b_office_and_professional_service": "professional_service", "pharmacy": "pharmacy"}

# vocabulaire des noms inventés (lingala, kikongo, swahili, prénoms et titres familiers de Kinshasa)
MOTS = ["Elikya", "Bolingo", "Esengo", "Lisanga", "Kitoko", "Malamu", "Bomoko", "Makasi", "Boboto", "Mwinda", "Kimia", "Lola", "Elonga", "Bondeko", "Mayele",
        "Mbote", "Nkembo", "Lobiko", "Ndoto", "Tondi", "Ngolu", "Luzolo", "Mpiko", "Sango Malamu", "Mokili Mobimba", "Ebale", "Moyi", "Nzela", "Kombo", "Bisengo",
        "Matondo", "Lukumu", "Nsangu", "Tumaini", "Upendo", "Amani", "Baraka", "Furaha", "Neema", "Ngoya", "Etoile du Fleuve", "Kin la Belle", "Mont Ngaliema", "Le Fleuve"]
PERS = ["Mama Nzola", "Papa Lukusa", "Tantine Mbuyi", "Yaya Ngalula", "Tonton Kabeya", "Mama Mbombo", "Papa Matondo", "Maman Nsimba", "Tata Lutete", "Mama Tshala",
        "Papa Bokele", "Mama Nkanga", "Yaya Mputu", "Tonton Kalala", "Mama Kavira", "Papa Ilunga", "Mama Bijou", "Papa Mukendi", "Maman Ndaya", "Mama Lusamba",
        "Ya Mado", "Ya Patou", "Mama Wivine", "Papa Djo", "Maman Solange", "Tonton Kiki", "Mama Fifi", "Papa Lambert", "Ya Cédric", "Mama Mireille"]
SAINTS = ["Saint-Joseph", "Sainte-Anne", "Saint-Pierre", "Sainte-Thérèse", "Saint-Paul", "Saint-Augustin", "Sainte-Marie", "Saint-Luc", "Saint-Kizito", "Sainte-Bakhita"]
FAM = {
    "resto": ["Maquis {p}", "Chez {p}", "Restaurant {m}", "Terrasse {m}", "Malewa {p}", "Le Coin {m}"],
    "fast": ["{m} Express", "Snack {m}", "Kin Burger {m}"],
    "cafe": ["Café {m}", "Salon de thé {m}"],
    "bar": ["Nganda {m}", "Bar {m}", "Terrasse {p}", "Bar Chez {p}"],
    "lounge": ["{m} Lounge", "Lounge {m}"],
    "club": ["{m} Night", "Club {m}", "Le {m} Dancing"],
    "eglise": ["Église {m}", "Assemblée de la Grâce {m}", "Temple {m}", "Église du Réveil {m}", "Communauté {m}", "Ministère {m}"],
    "paroisse": ["Paroisse {s}", "Chapelle {s}"],
    "mode": ["Boutique {m}", "Pagnes {p}", "{m} Fashion", "Galerie {m}", "Sapeur {m}"],
    "boutique": ["Boutique {m}", "Magasin {m}", "Shop {m}", "Chez {p}"],
    "galerie": ["Galerie {m}", "Centre commercial {m}"],
    "quinc": ["Quincaillerie {m}", "Dépôt {m}", "Matériaux {m}"],
    "beaute": ["Cosmétiques {m}", "Beauté {m}"],
    "salon": ["Salon {p}", "Salon {m} Beauté", "Coiffure {m}", "Spa {m}"],
    "tel": ["{m} Phones", "Électro {m}", "Kin Tech {m}", "Mobile {m}"],
    "alim": ["Alimentation {m}", "Supérette {p}", "Alimentation {p}"],
    "depot": ["Dépôt {m}", "Grossiste {m}"],
    "hotel": ["Hôtel {m}", "Résidence {m}", "Guest-house {m}"],
    "clinique": ["Clinique {m}", "Centre médical {m}", "Polyclinique {m}"],
    "pharma": ["Pharmacie {m}", "Pharmacie de la {m2}"],
    "banque": ["Coopec {m}", "Caisse {m}", "Microfinance {m}"],
    "cash": ["Cash {m}", "Transfert {m}", "Kin Cash {m}"],
    "univ": ["Institut supérieur {m}", "Université {m}", "ISC {m}"],
    "ecole": ["Complexe scolaire {m}", "Collège {m}", "École {m}", "Lycée {m}"],
    "bureau": ["{m} Services", "Bureau {m}", "{m} Consulting", "Cabinet {p}"],
    "agence": ["Agence {m}", "{m} Immo", "{m} Com"],
    "voyage": ["{m} Voyages", "Agence de voyages {m}", "{m} Tours"],
    "imprim": ["Imprimerie {m}", "Print {m}"],
    "cabinet": ["Cabinet {p}", "Cabinet {m}"],
    "tech": ["{m} Tech", "{m} Informatique", "Kin Digital {m}"],
    "media": ["Radio {m}", "Télé {m}", "Journal {m}"],
    "fete": ["Salle de fêtes {m}", "Espace {m}", "Salle {m}"],
    "studio": ["Studio {m}", "Photo {p}"],
    "ong": ["ONG {m}", "Association {m}", "Fondation {m}"],
    "btp": ["{m} Construction", "Bâtir {m}", "{m} BTP"],
    "admin": ["Bureau administratif {m}", "Service public {m}"],
    "garage": ["Garage {p}", "Auto {m}", "Garage {m}"],
    "sport": ["Gym {m}", "Salle de sport {m}"],
    "fret": ["{m} Fret", "Transport {m}"],
}
M2 = ["Grâce", "Paix", "Joie", "Victoire", "Santé", "Vie", "Lumière", "Confiance"]
# heures d'ouverture par pièce (début, fin) ; fin > 24 = après minuit
HOURS = {"resto": (8, 23), "club": (21, 4), "eglise": (6, 21), "magasin": (8, 19), "phones": (8, 19), "alim": (7, 21), "openspace": (8, 17), "office": (8, 16), "hopital": (0, 24)}


def h(s, n):
    return int(hashlib.md5(s.encode()).hexdigest()[:8], 16) % n


def norm(s):
    return "".join(c for c in unicodedata.normalize("NFD", (s or "").lower()) if c.isalnum())


def invent(fam, seed, real):
    T = FAM[fam]
    for k in range(12):
        t = T[h(seed + "t" + str(k), len(T))]
        nom = t.format(m=MOTS[h(seed + "m" + str(k), len(MOTS))], p=PERS[h(seed + "p" + str(k), len(PERS))], s=SAINTS[h(seed + "s" + str(k), len(SAINTS))], m2=M2[h(seed + "q" + str(k), len(M2))])
        if norm(nom) != norm(real) and norm(nom) not in norm(real) and (not real or norm(real) not in norm(nom)):
            return nom
    return T[0].format(m="Elikya", p="Mama Nzola", s="Saint-Joseph", m2="Grâce")


def main(src, mapjs, out):
    places = json.load(open(src))
    s = open(mapjs).read(); M = json.loads(s[s.index("=") + 1: s.rindex("}") + 1])
    B = M["buildings"]
    # index des bâtiments par cellule de 500 px
    CELL = 500; grid = {}; bb = []
    for k, b in enumerate(B):
        if b[0] < 0: bb.append(None); continue
        xs, ys = b[1::2], b[2::2]; box = (min(xs), min(ys), max(xs), max(ys)); bb.append(box)
        for gx in range(int(box[0] // CELL), int(box[2] // CELL) + 1):
            for gy in range(int(box[1] // CELL), int(box[3] // CELL) + 1): grid.setdefault((gx, gy), []).append(k)
    # index des rues (segments)
    RG = {}; RC = 400
    for r in M["roads"]:
        p = r[3:]
        for i in range(0, len(p) - 3, 2):
            ax, ay, bx, by = p[i], p[i + 1], p[i + 2], p[i + 3]
            for gx in range(int(min(ax, bx) // RC) - 1, int(max(ax, bx) // RC) + 2):
                for gy in range(int(min(ay, by) // RC) - 1, int(max(ay, by) // RC) + 2): RG.setdefault((gx, gy), []).append((ax, ay, bx, by, r[1]))

    def seg_d(px, py, ax, ay, bx, by):
        ex, ey = bx - ax, by - ay; L2 = ex * ex + ey * ey or 1; t = max(0, min(1, ((px - ax) * ex + (py - ay) * ey) / L2))
        return math.hypot(px - ax - ex * t, py - ay - ey * t)

    def road_d(x, y):
        best = 1e9
        for sg in RG.get((int(x // RC), int(y // RC)), ()): best = min(best, seg_d(x, y, *sg[:4]) - sg[4] / 2)
        return best

    def pip(b, x, y):
        c = False; n = (len(b) - 1) // 2
        for i in range(n):
            j = (i - 1) % n; xi, yi, xj, yj = b[1 + 2 * i], b[2 + 2 * i], b[1 + 2 * j], b[2 + 2 * j]
            if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi: c = not c
        return c

    def poly_d(b, x, y):
        n = (len(b) - 1) // 2; return min(seg_d(x, y, b[1 + 2 * i], b[2 + 2 * i], b[1 + 2 * ((i + 1) % n)], b[2 + 2 * ((i + 1) % n)]) for i in range(n))

    PRI = {"resto": 3, "alim": 3, "magasin": 3, "phones": 3, "eglise": 2, "hopital": 2, "club": 2, "office": 1, "openspace": 0}
    best = {}; skipped = 0
    for nom, basic, tax, status, conf, lon, lat in places:
        if status in ("permanently_closed",) or (conf or 0) < .35: skipped += 1; continue
        key = tax if tax in TAX else BASIC.get(basic)
        if key not in TAX: skipped += 1; continue
        x, y = (lon - W_) * KX, (N_ - lat) * KY
        if not (0 <= x < M["w"] and 0 <= y < M["h"]): skipped += 1; continue
        cand = grid.get((int(x // CELL), int(y // CELL)), [])
        hit = None; hd = 150  # 15 m
        for k in cand:
            b0 = bb[k]
            if x < b0[0] - hd or x > b0[2] + hd or y < b0[1] - hd or y > b0[3] + hd: continue
            d = 0 if pip(B[k], x, y) else poly_d(B[k], x, y)
            if d < hd: hd, hit = d, k
            if d == 0: break
        if hit is None: skipped += 1; continue
        kind = TAX[key][0]; score = PRI[kind] + (conf or 0)
        if hit not in best or score > best[hit][0]: best[hit] = (score, key, nom, lon, lat, x, y)
    out_list = []
    for k, (score, key, real, lon, lat, x, y) in sorted(best.items()):
        kind, icone, act, fam = TAX[key]
        b = B[k]; n = (len(b) - 1) // 2
        # façade : l'arête (≥ 4 m) dont le milieu, poussé de 3 m vers l'extérieur, est le plus près d'une rue
        area = sum(b[1 + 2 * i] * b[2 + 2 * ((i + 1) % n)] - b[1 + 2 * ((i + 1) % n)] * b[2 + 2 * i] for i in range(n)); sg = 1 if area > 0 else -1
        fbest = None
        for i in range(n):
            ax, ay, bx, by = b[1 + 2 * i], b[2 + 2 * i], b[1 + 2 * ((i + 1) % n)], b[2 + 2 * ((i + 1) % n)]
            L = math.hypot(bx - ax, by - ay)
            if L < 40: continue
            nx, ny = (by - ay) / L * sg, (ax - bx) / L * sg   # normale extérieure (même convention que game3d)
            mx, my = (ax + bx) / 2, (ay + by) / 2
            d = road_d(mx + nx * 30, my + ny * 30) - L * .05
            if fbest is None or d < fbest[0]: fbest = (d, round(mx), round(my), round(math.atan2(ny, nx), 3), round(L))
        if not fbest: continue
        seed = "%.6f,%.6f" % (lon, lat)
        out_list.append([k, kind, icone, invent(fam, seed, real), act, fbest[1], fbest[2], fbest[3], fbest[4]])
    data = {"attribution": "Emplacements et types d'activité : Overture Maps (places) et © les contributeurs d'OpenStreetMap (ODbL). Noms inventés.",
            "hours": HOURS, "list": out_list}
    with open(out, "w") as f:
        f.write("// Lieux réels de Kinshasa (emplacement + type d'activité), noms inventés. Généré par tools/prep_lieux.py\n")
        f.write("// [indexBâtiment, pièce, icône, nom inventé, activité, xFaçade, yFaçade, angleNormale, longueurFaçade]\n")
        f.write("window.ZBOSS_LIEUX=" + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n")
    from collections import Counter
    print(len(out_list), "lieux ;", skipped, "écartés ;", Counter(r[1] for r in out_list))


if __name__ == "__main__":
    main(*sys.argv[1:4])
