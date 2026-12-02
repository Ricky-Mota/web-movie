"""Zboss-speed : génère des personnages humains réalistes, riggés et animés (glb).

Base : maillage et cibles MakeHuman / MPFB2 (licence CC0). Le script lit SEULEMENT
les fichiers de données (base.obj, targets/*.target.gz, rig.game_engine.json,
weights.game_engine.json) ; il n'importe aucun code MPFB.

Usage (bpy 4.x/5.x en module Python, ou blender -b -P) :
  python blender_humans.py <dossier mpfb/data> <sortie.glb> [--render dossier] [--tex 1024]

Sortie : un seul glb avec 7 personnages (hommes, femmes, morphologies et tenues
variées), une texture de peau partagée, et 4 animations sur le squelette commun :
idle, walk, run, cower. Chaque os porte userData.n = son vrai nom (three.js renomme
les doublons). Les matériaux portent des noms stables (skin, eye, shirt, pants,
shoes, hair, wax) pour recolorer chaque piéton dans le jeu.
"""
import bpy, bmesh, gzip, json, math, os, random, sys
import numpy as np
from mathutils import Vector, Matrix, Quaternion

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
DATA, OUT = argv[0], argv[1]
RENDER = argv[argv.index("--render") + 1] if "--render" in argv else None
TEX = int(argv[argv.index("--tex") + 1]) if "--tex" in argv else 1024
random.seed(7)
np.random.seed(7)

# ---------------------------------------------------------------- personnages
# g: 1 homme / 0 femme ; mus, wt, h : 0..1 (0.5 = moyen) ; tone : facteur sur la peau
VARIANTS = [
    dict(id="m1", g=1.0, mus=.62, wt=.42, h=.62, tone=1.00, top="tee", bottom="pants", hair="fade"),
    dict(id="m2", g=1.0, mus=.50, wt=.78, h=.48, tone=.80, top="shirt", bottom="pants", hair="fade"),
    dict(id="m3", g=.95, mus=.80, wt=.38, h=.72, tone=.76, top="tank", bottom="shorts", hair="bald"),
    dict(id="m4", g=1.0, mus=.55, wt=.55, h=.55, tone=.88, top="long", bottom="pants", hair="fade"),
    dict(id="f1", g=0.0, mus=.45, wt=.55, h=.45, tone=.90, top="tee", bottom="pagne", hair="bun"),
    dict(id="f2", g=0.0, mus=.40, wt=.80, h=.40, tone=.82, top="long", bottom="pagne", hair="wrap"),
    dict(id="f3", g=.02, mus=.50, wt=.45, h=.60, tone=1.00, top="tank", bottom="pants", hair="braids"),
    # âges de la vie (2 Life) : bébé, enfants, adolescents, seniors
    dict(id="bb", g=.5, mus=.5, wt=.6, h=.5, tone=.92, top="tee", bottom="shorts", hair="short", age={"baby": 1.0}, shoes=False),
    dict(id="cm", g=1.0, mus=.5, wt=.5, h=.5, tone=.85, top="tee", bottom="shorts", hair="fade", age={"baby": .3, "child": .7}),
    dict(id="cf", g=0.0, mus=.5, wt=.5, h=.5, tone=.95, top="tee", bottom="pagne", hair="braids", age={"baby": .3, "child": .7}),
    dict(id="tm", g=1.0, mus=.55, wt=.45, h=.55, tone=.80, top="tee", bottom="pants", hair="fade", age={"child": .4, "young": .6}),
    dict(id="tf", g=0.0, mus=.5, wt=.45, h=.5, tone=1.00, top="tank", bottom="pants", hair="afro", age={"child": .4, "young": .6}),
    dict(id="om", g=1.0, mus=.4, wt=.6, h=.45, tone=.78, top="long", bottom="pants", hair="short", age={"young": .5, "old": .5}, gray=True),
    dict(id="of", g=0.0, mus=.4, wt=.7, h=.4, tone=.88, top="long", bottom="pagne", hair="wrap", age={"young": .5, "old": .5}),
]
FINGERS = ("thumb", "index", "middle", "ring", "pinky")

# ---------------------------------------------------------------- lecture OBJ
def read_obj(path):
    V, VT, F = [], [], []
    g = None
    for line in open(path):
        if line.startswith("v "):
            V.append([float(x) for x in line.split()[1:4]])
        elif line.startswith("vt "):
            VT.append([float(x) for x in line.split()[1:3]])
        elif line.startswith("g "):
            g = line.split()[1]
        elif line.startswith("f "):
            vi, ti = [], []
            for t in line.split()[1:]:
                p = t.split("/")
                vi.append(int(p[0]) - 1)
                ti.append(int(p[1]) - 1 if len(p) > 1 and p[1] else 0)
            F.append((tuple(vi), tuple(ti), g))
    return np.array(V, dtype=np.float64), np.array(VT), F

V0, VT, FACES = read_obj(os.path.join(DATA, "3dobjs", "base.obj"))
GROUPS = {}
for f in FACES:
    GROUPS.setdefault(f[2], []).append(f)
TD = os.path.join(DATA, "targets", "macrodetails")
_tcache = {}

def target(name):
    if name not in _tcache:
        p = os.path.join(TD, name + ".target.gz")
        idx, d = [], []
        with gzip.open(p, "rt") as fh:
            for line in fh:
                s = line.split()
                if len(s) == 4 and not line.startswith("#"):
                    idx.append(int(s[0])); d.append([float(x) for x in s[1:]])
        _tcache[name] = (np.array(idx, dtype=np.int64), np.array(d, dtype=np.float64).reshape(-1, 3))
    return _tcache[name]

def tri(v, lo, mid, hi):
    """poids MakeHuman pour une valeur 0..1 -> {min, average, max}"""
    if v < .5:
        return {lo: (.5 - v) * 2, mid: 1 - (.5 - v) * 2}
    return {mid: 1 - (v - .5) * 2, hi: (v - .5) * 2}

def morph(P):
    V = V0.copy()
    gw = {"male": P["g"], "female": 1 - P["g"]}
    mw = tri(P["mus"], "minmuscle", "averagemuscle", "maxmuscle")
    ww = tri(P["wt"], "minweight", "averageweight", "maxweight")
    def add(name, w):
        if w <= 1e-4:
            return
        i, d = target(name)
        V[i] += d * w
    for g, a in gw.items():
        for ag, aw in P.get("age", {"young": 1.0}).items():
            a2 = a * aw
            add("african-%s-%s" % (g, ag), a2)
            for m, b in mw.items():
                for w, c in ww.items():
                    add("universal-%s-%s-%s-%s" % (g, ag, m, w), a2 * b * c)
                    hk = "maxheight" if P["h"] >= .5 else "minheight"
                    add("height/%s-%s-%s-%s-%s" % (g, ag, m, w, hk), a2 * b * c * abs(P["h"] - .5) * 2)
                    pp = "proportions/%s-%s-%s-%s-idealproportions" % (g, ag, m, w)
                    if os.path.exists(os.path.join(TD, pp + ".target.gz")):
                        add(pp, a2 * b * c * .7)
    # obj : décimètres, Y haut, Z avant -> Blender : mètres, Z haut, -Y avant
    B = np.stack([V[:, 0], -V[:, 2], V[:, 1]], 1) * .1
    return B

# ---------------------------------------------------------------- squelette
RIG = json.load(open(os.path.join(DATA, "rigs", "standard", "rig.game_engine.json")))
WRAW = json.load(open(os.path.join(DATA, "rigs", "standard", "weights.game_engine.json")))["weights"]

def keep_bone(n):
    return not n.startswith(FINGERS)

def merged_weights():
    """poids par os ; les doigts sont fusionnés dans la main"""
    W = {}
    for b, lst in WRAW.items():
        tgt = b if keep_bone(b) else "hand_" + b[-1]
        d = W.setdefault(tgt, {})
        for i, w in lst:
            d[i] = d.get(i, 0) + w
    return W

WEIGHTS = merged_weights()
NV = len(V0)
BONES = [b for b in RIG if keep_bone(b)]
BI = {b: k for k, b in enumerate(BONES)}
WM = np.zeros((NV, len(BONES)), dtype=np.float32)
for b, d in WEIGHTS.items():
    for i, w in d.items():
        WM[i, BI[b]] = w
WM /= np.maximum(WM.sum(1, keepdims=True), 1e-6)

def joint_pos(B, spec):
    if spec["strategy"] == "CUBE":
        vs = sorted({v for f in GROUPS[spec["cube_name"]] for v in f[0]})
        return B[vs].mean(0)
    return B[spec["vertex_indices"]].mean(0)

def bone_frames(B):
    J = {}
    for b in BONES:
        h = joint_pos(B, RIG[b]["head"])
        t = joint_pos(B, RIG[b]["tail"]) if b != "Root" else h + np.array([0, .12, 0])
        if np.linalg.norm(t - h) < 1e-3:
            t = h + np.array([0, 0, .05])
        J[b] = (h, t)
    return J

# ---------------------------------------------------------------- utilitaires
def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)

def bone_t(B, J, b):
    h, t = J[b]
    d = t - h
    return ((B - h) @ d) / (d @ d)

def make_mesh(name, B, faces, mat, uvmap=None):
    """uvmap : UV propres (dépliage des vêtements) par face, indexées par les sommets d'origine"""
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in B], [], [f[0] for f in faces])
    uv = me.uv_layers.new(name="UVMap")
    lu = []
    miss = 0
    for f in faces:
        u = uvmap.get(tuple(f[0])) if uvmap is not None else None
        if u is not None:
            for x in u:
                lu.extend(x)
            continue
        miss += uvmap is not None
        for t in f[1]:
            lu.extend(VT[t] if len(VT) else (0, 0))
    if miss:
        print("  uv manquantes", name, miss)
    uv.data.foreach_set("uv", lu)
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    for b in BONES:
        ob.vertex_groups.new(name=b)
    at = me.attributes.new("oi", "INT", "POINT")
    at.data.foreach_set("value", np.arange(len(B), dtype=np.int32))
    used = sorted({v for f in faces for v in f[0]})
    for i in used:
        for k in np.nonzero(WM[i] > 1e-3)[0]:
            ob.vertex_groups[int(k)].add([i], float(WM[i, k]), "REPLACE")
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(me); bm.free()
    me.update()
    return ob

def vnormals(ob):
    n = np.zeros(len(ob.data.vertices) * 3)
    ob.data.vertices.foreach_get("normal", n)
    return n.reshape(-1, 3)

def vcos(ob):
    c = np.zeros(len(ob.data.vertices) * 3)
    ob.data.vertices.foreach_get("co", c)
    return c.reshape(-1, 3)

def set_cos(ob, c):
    ob.data.vertices.foreach_set("co", c.ravel())
    ob.data.update()

def inflate(ob, d):
    """gonfle le long des normales ; d scalaire ou fonction(co, n) -> distances"""
    c, n = vcos(ob), vnormals(ob)
    dd = d(c, n) if callable(d) else d
    set_cos(ob, c + n * np.asarray(dd).reshape(-1, 1))

def orig_index(ob):
    """indice d'origine (base.obj) de chaque sommet, via un attribut posé avant le nettoyage"""
    a = np.zeros(len(ob.data.vertices), dtype=np.int32)
    ob.data.attributes["oi"].data.foreach_get("value", a)
    return a

def iso_cut(ob, vals, level):
    """coupe le maillage le long de la courbe vals == level (bord net et lisse au lieu d'un bord en escalier) ;
    renvoie les valeurs par sommet après la coupe"""
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    lay = bm.verts.layers.float.new("mcut")
    bm.verts.ensure_lookup_table()
    for v in bm.verts:
        v[lay] = float(vals[v.index])
    cross = [e for e in bm.edges if (e.verts[0][lay] - level) * (e.verts[1][lay] - level) < 0]
    fresh = set()
    for e in cross:
        a, b = e.verts
        f = (level - a[lay]) / (b[lay] - a[lay])
        _, nv = bmesh.utils.edge_split(e, a, f)
        nv[lay] = level
        fresh.add(nv)
    for fc in list(bm.faces):
        nv = [v for v in fc.verts if v in fresh]
        if len(nv) == 2 and not bm.edges.get(nv):
            bmesh.utils.face_split(fc, nv[0], nv[1])
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v[lay] < level - 1e-6], context="VERTS")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    out = np.array([v[lay] for v in bm.verts])
    bm.to_mesh(ob.data); bm.free(); ob.data.update()
    return out

def decimate(ob, ratio, protect=None):
    m = ob.modifiers.new("dec", "DECIMATE")
    m.ratio = ratio
    m.use_symmetry = True
    m.symmetry_axis = "X"
    if protect:
        m.vertex_group = protect
        m.vertex_group_factor = 4.0
        m.invert_vertex_group = True
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=m.name)

def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)

# ---------------------------------------------------------------- matériaux
def srgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c] + [1]

def material(name, color, rough=.7, img=None, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bs = m.node_tree.nodes["Principled BSDF"]
    bs.inputs["Base Color"].default_value = color
    bs.inputs["Roughness"].default_value = rough
    bs.inputs["Metallic"].default_value = metal
    if img is not None:
        tx = m.node_tree.nodes.new("ShaderNodeTexImage")
        tx.image = img
        m.node_tree.links.new(tx.outputs["Color"], bs.inputs["Base Color"])
    return m

def wax_image():
    """tissu wax procédural (motifs ronds et bandes) 256 px, sans source externe"""
    S = 256
    y, x = np.mgrid[0:S, 0:S] / S
    col = np.zeros((S, S, 3))
    base = np.array([.93, .45, .08]); c2 = np.array([.06, .22, .55]); c3 = np.array([.98, .82, .15]); c4 = np.array([.05, .05, .06])
    col[:] = base
    cx, cy = (x * 4) % 1 - .5, (y * 4) % 1 - .5
    r = np.hypot(cx, cy)
    col[r < .38] = c2
    col[r < .26] = c3
    col[r < .12] = c4
    band = ((y * 8) % 1) < .12
    col[band] = c4
    dots = (np.hypot((x * 16) % 1 - .5, (y * 16) % 1 - .5) < .14) & (r > .38)
    col[dots] = c3
    im = bpy.data.images.new("wax", S, S)
    px = np.ones((S, S, 4)); px[..., :3] = col ** 2.2
    im.pixels.foreach_set(px[::-1].ravel().astype(np.float32))
    im.file_format = "PNG"
    return im

def eye_image():
    """iris détaillé (fibres, anneau limbique, pupille), sclère légèrement veinée, 256 px"""
    S = 256
    y, x = (np.mgrid[0:S, 0:S] + .5) / S - .5
    r = np.hypot(x, y) * 2
    ang = np.arctan2(y, x)
    rng = np.random.default_rng(11)
    col = np.zeros((S, S, 3))
    col[:] = [.88, .84, .79]                        # sclère chaude
    vein = np.clip(np.sin(ang * 37 + r * 9) * np.sin(ang * 13 - r * 5), 0, 1) ** 6 * smooth(.6, 1.0, r)
    col = col * (1 - vein[..., None] * .25) + np.array([.6, .25, .2]) * vein[..., None] * .25
    col *= (1 - .25 * smooth(.7, 1.0, r))[..., None]  # bord plus sombre (ombre des paupières)
    iris = r < .56
    fib = .5 + .5 * np.sin(ang * 61 + np.sin(ang * 7) * 2) * np.sin(ang * 29 + r * 14)
    fib = fib * .6 + .4 * rng.random((S, S))
    t = smooth(.2, .55, r)
    ir = np.array([.30, .17, .08])[None, None] * (1 - t[..., None] * .45) * (.62 + .5 * fib[..., None])
    ir = ir + np.array([.10, .06, .02]) * smooth(.34, .22, np.abs(r - .32))[..., None] * .8  # collerette dorée
    col[iris] = ir[iris]
    limb = smooth(.44, .56, r) * (r < .6)
    col *= (1 - limb[..., None] * .85)
    col[r < .2] = [.008, .006, .005]
    col[(r >= .2) & (r < .23)] *= .4
    hl = smooth(.07, .035, np.hypot(x + .11, y - .12))     # reflet humide
    col = col * (1 - hl[..., None]) + np.array([.98, .98, .97]) * hl[..., None]
    im = bpy.data.images.new("eye", S, S)
    px = np.ones((S, S, 4)); px[..., :3] = np.clip(col, 0, 1) ** 2.2
    im.pixels.foreach_set(px[::-1].ravel().astype(np.float32))
    im.file_format = "PNG"
    return im

# ---------------------------------------------------------------- texture de peau
# v92 : le visage a sa propre texture (1024 px rien que pour lui, ~3x plus de détail que la texture du corps),
# avec carte de relief (pores, rides fines, lèvres, sourcils) et carte de brillance (zone T, lèvres humides).
FACEBOX = (.66, .13, 1.0, .69)   # rectangle UV du visage dans la texture MakeHuman (u0, v0, u1, v1)
FT = 1024

def face_split(ob, face_mat):
    """passe les faces du visage sur le matériau « face » et recale leurs UV dans FACEBOX"""
    me = ob.data
    uv = me.uv_layers[0].data
    hw = WM[orig_index(ob), BI["head"]]
    me.materials.append(face_mat)
    u0, v0, u1, v1 = FACEBOX
    n = 0
    for p in me.polygons:
        if not all(hw[v] > .9 for v in p.vertices):
            continue
        ls = list(p.loop_indices)
        if not all(u0 <= uv[li].uv[0] <= u1 and v0 <= uv[li].uv[1] <= v1 for li in ls):
            continue
        p.material_index = len(me.materials) - 1
        for li in ls:
            a, b = uv[li].uv
            uv[li].uv = ((a - u0) / (u1 - u0), (b - v0) / (v1 - v0))
        n += 1
    return n

def bake_maps(ob, W, H, extra=None):
    """position et normale (espace objet) + occlusion ambiante, cuites dans l'espace UV ;
    extra = (clé, attribut de sommet) : cuit aussi cet attribut (masque des vêtements)"""
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = 1
    out = {}
    me = ob.data
    mat = bpy.data.materials.new("bake"); mat.use_nodes = True
    nt = mat.node_tree; nt.nodes.clear()
    o = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    mp = nt.nodes.new("ShaderNodeVectorMath"); mp.operation = "MULTIPLY_ADD"
    mp.inputs[1].default_value = (.25, .25, .25); mp.inputs[2].default_value = (.5, .5, .05)
    nt.links.new(geo.outputs["Position"], mp.inputs[0])
    nt.links.new(mp.outputs[0], em.inputs["Color"])
    nt.links.new(em.outputs[0], o.inputs["Surface"])
    img = nt.nodes.new("ShaderNodeTexImage")
    me.materials.clear(); me.materials.append(mat)
    for p in me.polygons: p.material_index = 0
    for o_ in bpy.context.view_layer.objects: o_.select_set(False)
    ob.select_set(True); bpy.context.view_layer.objects.active = ob

    def run(kind, samples=1):
        im = bpy.data.images.new("bk_" + kind, W, H, float_buffer=True)
        img.image = im; nt.nodes.active = img
        sc.cycles.samples = samples
        sc.render.bake.margin = 8
        if kind == "pos":
            bpy.ops.object.bake(type="EMIT")
        elif kind == "msk":
            an = nt.nodes.new("ShaderNodeAttribute"); an.attribute_name = extra[1]
            nt.links.new(an.outputs["Fac"], em.inputs["Color"])
            bpy.ops.object.bake(type="EMIT")
            nt.links.new(mp.outputs[0], em.inputs["Color"])
        elif kind == "nor":
            sc.render.bake.normal_space = "OBJECT"
            bpy.ops.object.bake(type="NORMAL")
        else:
            bpy.ops.object.bake(type="AO")
        a = np.zeros(W * H * 4, dtype=np.float32)
        im.pixels.foreach_get(a)
        bpy.data.images.remove(im)
        return a.reshape(H, W, 4)[::-1]
    out["pos"] = run("pos")
    out["nor"] = run("nor")
    out["ao"] = run("ao", 64)
    if extra:
        out["msk"] = run("msk")
    sc.cycles.samples = 64
    return out

_LAT = np.random.default_rng(5).random((64, 64, 64)).astype(np.float32)

def vnoise(p, freq, off=0.0):
    """bruit de valeur 3D (lissé) évalué sur les positions objet -> identique de part et d'autre d'une couture UV"""
    q = p * freq + off
    i = np.floor(q).astype(np.int64); f = q - i
    f = f * f * (3 - 2 * f)
    def at(dx, dy, dz):
        return _LAT[(i[..., 0] + dx) & 63, (i[..., 1] + dy) & 63, (i[..., 2] + dz) & 63]
    fx, fy, fz = f[..., 0], f[..., 1], f[..., 2]
    x00 = at(0, 0, 0) * (1 - fx) + at(1, 0, 0) * fx
    x10 = at(0, 1, 0) * (1 - fx) + at(1, 1, 0) * fx
    x01 = at(0, 0, 1) * (1 - fx) + at(1, 0, 1) * fx
    x11 = at(0, 1, 1) * (1 - fx) + at(1, 1, 1) * fx
    y0 = x00 * (1 - fy) + x10 * fy
    y1 = x01 * (1 - fy) + x11 * fy
    return (y0 * (1 - fz) + y1 * fz) * 2 - 1

def skin_maps(maps, J, crop=None):
    """renvoie (couleur linéaire, normale tangente 0..1, rugosité) pour la texture du corps ou celle du visage"""
    from PIL import Image
    pos = (maps["pos"][..., :3] - [.5, .5, .05]) / .25
    nor = maps["nor"][..., :3] * 2 - 1
    ao = maps["ao"][..., 0]
    cov = maps["pos"][..., 3] > .5
    H, W = cov.shape
    # taille d'un pixel en mètres -> on n'ajoute que les détails que la texture peut afficher
    gxs = np.linalg.norm(np.diff(pos, axis=1), axis=-1)
    gys = np.linalg.norm(np.diff(pos, axis=0), axis=-1)
    pxx = float(np.median(gxs[cov[:, 1:] & cov[:, :-1] & (gxs < .02)]))
    pxy = float(np.median(gys[cov[1:] & cov[:-1] & (gys < .02)]))
    pxs = max(pxx, pxy)
    def oc(wave):   # poids d'une octave de longueur d'onde « wave » (m)
        return float(np.clip((wave / pxs - 2.5) / 2.5, 0, 1))

    def mask(name):
        im = Image.open(os.path.join(DATA, "textures", "mpfb_%s.jpg" % name)).convert("L")
        if crop:
            u0, v0, u1, v1 = crop
            s = im.size[0]
            im = im.crop((int(u0 * s), int((1 - v1) * s), int(u1 * s), int((1 - v0) * s)))
        im = im.resize((W, H), Image.BILINEAR)
        return np.asarray(im) / 255.
    lipsM = mask("lips")
    lidM = mask("eyelids")
    nails = np.clip(mask("fingernails") + mask("toenails"), 0, 1)

    E = (EYEC["l"] + EYEC["r"]) / 2
    rel = pos - E
    front = smooth(-.1, -.5, nor[..., 1])
    lm = (lipsM > .5) & cov
    M = pos[lm].mean(0) if lm.any() else E + np.array([0, -.01, -.075])
    def gauss(cx, cz, sx, sz, p=pos):
        return np.exp(-(((p[..., 0] - cx) / sx) ** 2 + ((p[..., 2] - cz) / sz) ** 2))
    def both(cx, cz, sx, sz):
        return gauss(E[0] + cx, cz, sx, sz) + gauss(E[0] - cx, cz, sx, sz)
    eyeL, eyeR = EYEC["l"], EYEC["r"]
    hx = abs(eyeL[0] - eyeR[0]) / 2

    # ---- couleur
    base = np.array(srgb("#9f7c68")[:3])  # teint un peu plus clair (souhait 01/12)
    col = np.ones((H, W, 3)) * base
    mott = vnoise(pos, 22) * .05 + vnoise(pos, 70, 3.1) * .03 * oc(.014) + vnoise(pos, 260, 7.7) * .02 * oc(.004)
    col *= (1 + mott)[..., None]
    # taches de mélanine fines (visage)
    spots = np.clip(vnoise(pos, 420, 1.3) - .55, 0, 1) * 2.2 * oc(.0024)
    col *= (1 - .08 * spots)[..., None]
    # cernes, contour des lèvres plus sombre, haut du front, mâchoire
    peri = sum(gauss(e[0], e[2] - .009, .026, .016) for e in (eyeL, eyeR))
    col *= (1 - .12 * peri * front)[..., None]
    oral = gauss(M[0], M[2], .03, .024) * (1 - lipsM)
    col *= (1 - .1 * oral * front)[..., None]
    col *= (1 - .1 * smooth(.04, .085, rel[..., 2]) * smooth(.02, .2, front))[..., None]
    # rougeur légère : joues, nez, oreilles
    red = both(hx + .012, E[2] - .03, .02, .018) * .6 + gauss(E[0], E[2] - .035, .009, .02) * .5
    col = col * (1 - red[..., None] * .2) + col * np.array([1.08, .93, .88]) * red[..., None] * .2
    # pommettes, arête du nez, front : un peu plus clairs (lumière captée)
    hi = both(hx + .006, E[2] - .02, .016, .012) * .7 + gauss(E[0], E[2] - .02, .005, .03) + gauss(E[0], E[2] + .045, .03, .02) * .6
    hi *= front
    col *= (1 + .1 * hi)[..., None]
    # lèvres : lèvre supérieure plus foncée, inférieure plus claire et rosée, commissure marquée
    up = smooth(M[2] - .002, M[2] + .002, pos[..., 2])
    lipc = np.array(srgb("#6e463e")[:3]) * up[..., None] + np.array(srgb("#9c665d")[:3]) * (1 - up[..., None])
    lipc = lipc * (1 + .12 * vnoise(pos, 900, 2.2) * oc(.0011))[..., None]
    lm2 = smooth(.06, .45, lipsM)[..., None]
    col = col * (1 - lm2 * .9) + lipc * lm2 * .9
    line = smooth(.0016, .0003, np.abs(pos[..., 2] - M[2] + .0004)) * smooth(.2, .6, lipsM)
    col *= (1 - .4 * line)[..., None]
    col *= (1 - .22 * smooth(.0, .08, lipsM) * smooth(.3, .1, lipsM))[..., None]   # liseré autour des lèvres
    # paupières : un peu plus sombres, ligne des cils noire au bord de l'oeil (plus marquée en haut)
    col *= (1 - lidM * .22)[..., None]
    lash = np.zeros((H, W))
    for s in ("l", "r"):
        c, R = EYEC[s], EYER[s]
        dd = np.linalg.norm(pos - c, axis=-1) - R
        upper = smooth(c[2] - .003, c[2] + .002, pos[..., 2])
        lash = np.maximum(lash, smooth(.0032, .0006, dd) * (.45 + .55 * upper) * smooth(.022, .014, np.abs(pos[..., 0] - c[0])))
    col = col * (1 - lash[..., None] * .92) + np.array([.008, .006, .005]) * lash[..., None] * .92
    # sourcils : poils dessinés un par un (orientés vers le haut côté nez, vers l'extérieur au bout)
    brow = np.zeros((H, W))
    for side in ("l", "r"):
        c = EYEC[side]
        sg = 1 if side == "l" else -1
        dx = (pos[..., 0] - c[0]) * sg
        u = dx / .032
        zc = c[2] + .02 + .006 * (1 - u * u) - .004 * np.clip(u, 0, 1)
        thick = .0058 * (1 - np.clip(u, -1, 1) * .35)
        band = smooth(thick, thick * .35, np.abs(pos[..., 2] - zc)) * smooth(.9, .62, np.abs(u - .2))
        band *= (pos[..., 1] < c[1] + .02) & (nor[..., 1] < -.2)
        a = np.radians(75 - 55 * smooth(-.8, .8, u))
        pr = dx * np.sin(a) - (pos[..., 2] - zc) * np.cos(a)
        hair = smooth(.25, .7, .5 + .5 * np.sin(pr * 2 * np.pi / .0011 + vnoise(pos, 600, side == "l") * 3))
        dens = .55 + .45 * smooth(-.6, .3, u)
        brow = np.maximum(brow, band * (hair * .7 + .3) * dens)
    col = col * (1 - brow[..., None] * .92) + np.array([.008, .006, .005]) * brow[..., None] * .92
    # ongles, paumes et plantes plus claires
    col = col * (1 - nails[..., None] * .8) + np.array(srgb("#b88d7a")[:3]) * nails[..., None] * .8
    hl_, hr_ = J["hand_l"][0], J["hand_r"][0]
    dh = np.minimum(np.linalg.norm(pos - hl_, axis=-1), np.linalg.norm(pos - hr_, axis=-1))
    palm = smooth(.16, .09, dh) * smooth(-.1, -.55, nor[..., 2])
    sole = smooth(.035, .01, pos[..., 2]) * smooth(-.3, -.8, nor[..., 2])
    light = np.array(srgb("#b98a6e")[:3])
    for m in (palm, sole):
        col = col * (1 - m[..., None] * .75) + light * m[..., None] * .75
    # occlusion ambiante cuite (plus douce qu'avant : le moteur ajoute ses propres ombres)
    col *= (np.clip(ao, 0, 1) ** .8)[..., None] * .78 + .22
    col = np.clip(col, 0, 1)

    # ---- relief (hauteur en mètres) -> normale en espace tangent
    hgt = np.zeros((H, W))
    pores = -np.clip(vnoise(pos, 1400, 9.1) - .3, 0, 1) * .00012 * oc(.0007)
    grain = vnoise(pos, 520, 4.4) * .00004 * oc(.0019)
    face_w = gauss(E[0], E[2] - .02, .06, .08) * front
    hgt += pores * (.5 + face_w) + grain
    hgt += np.sin(pos[..., 2] * 2 * np.pi / .0065) * .00004 * smooth(.035, .055, rel[..., 2]) * smooth(.085, .06, rel[..., 2]) * front * oc(.0065)   # rides du front
    hgt += np.sin(pos[..., 0] * 2 * np.pi / .0016) * .00005 * lm2[..., 0] * oc(.0016)    # stries des lèvres
    hgt += brow * .00012 * oc(.0011)
    hgt += -lash * .0001
    gy, gx = np.gradient(hgt)
    nx, ny = -gx / pxx, gy / pxy         # rangée 0 = haut de l'image (v = 1)
    nz = np.ones_like(nx)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    nrm = np.stack([nx / ln, ny / ln, nz / ln], -1) * .5 + .5
    nrm[~cov] = [.5, .5, 1]

    # ---- rugosité (G) : zone T et lèvres plus brillantes, corps mat
    rough = .6 - .12 * hi - .1 * gauss(E[0], E[2] - .03, .008, .02) * front - .26 * lm2[..., 0] - .25 * lash - .1 * smooth(.04, .08, rel[..., 2]) * front * 0
    rough = np.clip(rough + .04 * vnoise(pos, 90, 6.6), .36, .78)
    rough[~cov] = .6
    out = np.where(cov[..., None], col, base * .8)
    return out, nrm, rough

def to_image(name, arr, color=True, fmt="JPEG"):
    H, W = arr.shape[:2]
    im = bpy.data.images.new(name, W, H)
    px = np.ones((H, W, 4), dtype=np.float32)
    px[..., :3] = arr if arr.ndim == 3 else arr[..., None]
    if not color:
        im.colorspace_settings.name = "Non-Color"
    im.pixels.foreach_set(px[::-1].ravel())
    im.file_format = fmt
    return im

def skin_material(m, col, nrm, rgh):
    """branche couleur + normale + rugosité (canal G) sur le Principled BSDF (exporté tel quel en glTF)"""
    nt = m.node_tree; bs = nt.nodes["Principled BSDF"]
    tx = nt.nodes.new("ShaderNodeTexImage"); tx.image = col; tx.name = "basecol"
    nt.links.new(tx.outputs["Color"], bs.inputs["Base Color"])
    tn = nt.nodes.new("ShaderNodeTexImage"); tn.image = nrm
    nm = nt.nodes.new("ShaderNodeNormalMap"); nm.inputs["Strength"].default_value = 1.0
    nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bs.inputs["Normal"])
    tr = nt.nodes.new("ShaderNodeTexImage"); tr.image = rgh
    sp = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(tr.outputs["Color"], sp.inputs["Color"])
    nt.links.new(sp.outputs["Green"], bs.inputs["Roughness"])
    nt.links.new(sp.outputs["Blue"], bs.inputs["Metallic"])

def make_skin_images(B, J, mats):
    """cuit puis peint les deux jeux de textures (corps 1024, visage 1024) sur un corps complet"""
    out = {}
    hidden = list(bpy.context.view_layer.objects)
    for o in hidden: o.hide_render = True
    for key, crop, W, H in (("skin", None, TEX, TEX), ("face", FACEBOX, FT, FT)):
        full = make_mesh("bake_" + key, B, GROUPS["body"], mats["skin"])
        if crop:
            face_split(full, mats["face"])
            # le reste du corps reste présent (occlusion identique des deux côtés de la couture) mais hors de l'image
            uv = full.data.uv_layers[0].data
            for p in full.data.polygons:
                if p.material_index == 0:
                    for li in p.loop_indices:
                        uv[li].uv = (uv[li].uv[0] + 3, uv[li].uv[1])
        maps = bake_maps(full, W, H)
        bpy.data.objects.remove(full)
        col, nrm, rgh = skin_maps(maps, J, crop)
        rg = np.zeros((H, W, 3)); rg[..., 1] = rgh
        out[key] = (to_image(key + "_col", col), to_image(key + "_nrm", nrm, False), to_image(key + "_rgh", rg, False))
        if os.environ.get("ZB_SAVE"):
            from PIL import Image
            s = np.where(col <= .0031308, col * 12.92, 1.055 * np.power(col, 1 / 2.4) - .055)
            base = os.path.splitext(OUT)[0]
            Image.fromarray((np.clip(s, 0, 1) * 255).astype(np.uint8)).save(base + "_%s.jpg" % key, quality=90)
            Image.fromarray((nrm * 255).astype(np.uint8)).save(base + "_%s_nrm.png" % key)
    for o in hidden: o.hide_render = False
    for key in ("skin", "face"):
        skin_material(mats[key], *out[key])

def toned(m, tone):
    """copie du matériau de peau avec un facteur de teinte (exporté en baseColorFactor)"""
    sm = m.copy()
    nt = sm.node_tree
    tx = nt.nodes["basecol"]
    mix = nt.nodes.new("ShaderNodeMix"); mix.data_type = "RGBA"; mix.blend_type = "MULTIPLY"
    mix.inputs[0].default_value = 1
    nt.links.new(tx.outputs["Color"], mix.inputs[6])
    mix.inputs[7].default_value = (tone,) * 3 + (1,)
    nt.links.new(mix.outputs[2], nt.nodes["Principled BSDF"].inputs["Base Color"])
    return sm

# ---------------------------------------------------------------- vêtements
def region(B, J, spec):
    """somme des poids des os listés ; spec = {os: (tmin, tmax) ou None}"""
    s = np.zeros(NV, dtype=np.float32)
    for b, lim in spec.items():
        w = WM[:, BI[b]].copy()
        if lim:
            t = bone_t(B, J, b)
            w *= smooth(lim[0] - .06, lim[0] + .06, t) * smooth(lim[1] + .06, lim[1] - .06, t)
        s += w
    return s

def sides(*names):
    out = []
    for n in names:
        out += [n + "_l", n + "_r"]
    return out

def top_spec(kind):
    sp = {b: None for b in ("spine_01", "spine_02", "spine_03")}
    sp.update({b: None for b in sides("clavicle")})
    sp["pelvis"] = None
    if kind == "tank":
        sp.update({b: None for b in ()})
        for b in sides("clavicle"):
            sp[b] = (-1, .55)
    elif kind in ("tee", "shirt"):
        for b in sides("upperarm"):
            sp[b] = (-1, .42 if kind == "tee" else .55)
    elif kind == "long":
        for b in sides("upperarm"):
            sp[b] = None
        for b in sides("lowerarm"):
            sp[b] = (-1, .9)
    return sp

def bottom_spec(kind):
    sp = {"pelvis": None}
    if kind == "shorts":
        for b in sides("thigh"):
            sp[b] = (-1, .62)
    else:
        for b in sides("thigh"):
            sp[b] = None
        for b in sides("calf"):
            sp[b] = (-1, .9)
    return sp

SHOE = lambda: {**{b: None for b in sides("foot", "ball")}, **{b: (.88, 2) for b in sides("calf")}}

_EDG = None
def soft(vals, it=3):
    """lisse un masque sur le maillage des vêtements (voisins par arête) : la courbe de coupe ne zigzague plus
    d'un sommet à l'autre (encolures, emmanchures, ourlets nets) — v99"""
    global _EDG
    if _EDG is None:
        e = set()
        for vi, ti, g in GROUPS["helper-tights"]:
            for a, b in zip(vi, vi[1:] + vi[:1]):
                e.add((min(a, b), max(a, b)))
        _EDG = np.array(sorted(e), dtype=np.int64)
    i, j = _EDG[:, 0], _EDG[:, 1]
    v = vals.astype(np.float64).copy()
    cnt = np.bincount(i, minlength=NV) + np.bincount(j, minlength=NV)
    has = cnt > 0
    for _ in range(it):
        acc = np.bincount(i, weights=v[j], minlength=NV) + np.bincount(j, weights=v[i], minlength=NV)
        v[has] = .5 * v[has] + .5 * acc[has] / cnt[has]
    return v

def faces_where(group, ok):
    return [f for f in GROUPS[group] if all(ok[v] for v in f[0])]

# ---------------------------------------------------------------- mains (v99)
# Les doigts sont fusionnés dans l'os de la main : au repos ils restaient raides et écartés (main en « palette »).
# On les fléchit légèrement dans la géométrie (main détendue), avec les poids d'origine des phalanges.
CURL = {"thumb": (4, 12, 10), "index": (9, 18, 12), "middle": (11, 21, 13), "ring": (13, 23, 14), "pinky": (15, 25, 15)}

def rodrigues(axis, deg):
    a = axis / np.linalg.norm(axis); t = math.radians(deg)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + math.sin(t) * K + (1 - math.cos(t)) * K @ K

_NAIL = None
def nail_verts():
    """sommets des ongles (masque CC0 mpfb_fingernails dans l'espace UV) : ils donnent le dos de la main"""
    global _NAIL
    if _NAIL is None:
        from PIL import Image
        im = np.asarray(Image.open(os.path.join(DATA, "textures", "mpfb_fingernails.jpg")).convert("L")) / 255.
        s = im.shape[0] - 1
        _NAIL = np.zeros(NV)
        for vi, ti, g in GROUPS["body"]:
            for v, t in zip(vi, ti):
                u, w = VT[t]
                _NAIL[v] = max(_NAIL[v], im[int((1 - w) * s), int(u * s)])
    return _NAIL

def vertex_normals_np(B, faces):
    N = np.zeros_like(B)
    for vi, ti, g in faces:
        p = B[list(vi)]
        n = np.cross(p[1] - p[0], p[2] - p[0]) + (np.cross(p[2] - p[0], p[3] - p[0]) if len(vi) == 4 else 0)
        N[list(vi)] += n
    return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)

def curl_fingers(B):
    nail = nail_verts()
    N = vertex_normals_np(B, GROUPS["body"])
    tot = np.zeros(NV)
    for b, lst in WRAW.items():
        for i, w in lst:
            tot[i] += w
    tot = np.maximum(tot, 1e-6)
    out = B.copy()
    for s in ("l", "r"):
        for f, angs in CURL.items():
            chain = ["%s_%02d_%s" % (f, k, s) for k in (1, 2, 3)]
            W = []
            for b in chain:
                w = np.zeros(NV)
                for i, x in WRAW.get(b, []):
                    w[i] = x
                W.append(w / tot)
            tip = (W[2] > .3) & (nail > .5)
            if not tip.any():
                continue
            back = N[tip].mean(0); back /= np.linalg.norm(back)
            T = []   # transformations composées (rotation, pivot) de la racine vers le bout
            for k, b in enumerate(chain):
                h = joint_pos(B, RIG[b]["head"]); t = joint_pos(B, RIG[b]["tail"])
                d = (t - h) / np.linalg.norm(t - h)
                ax = np.cross(back, d)          # rotation : le bout du doigt va vers la paume
                T.append((rodrigues(ax, angs[k]), h))
            # doigts moins écartés : chaque doigt se rapproche à moitié de l'axe du majeur (main au repos)
            SP = None
            if f not in ("thumb", "middle"):
                h0 = joint_pos(B, RIG[chain[0]]["head"])
                d1 = joint_pos(B, RIG[chain[2]]["tail"]) - h0
                v = joint_pos(B, RIG["middle_03_" + s]["tail"]) - joint_pos(B, RIG["middle_01_" + s]["head"])
                ax = np.cross(d1, v)
                ang = math.degrees(math.atan2(np.linalg.norm(ax), d1 @ v))
                if np.linalg.norm(ax) > 1e-9:
                    SP = (rodrigues(ax, min(14.0, ang * .7)), h0)
            def apply(P, upto):
                for R, h in reversed(T[:upto + 1]):
                    P = (P - h) @ R.T + h
                if SP is not None:
                    P = (P - SP[1]) @ SP[0].T + SP[1]
                return P
            idx = np.nonzero(sum(W) > 1e-4)[0]
            P0 = B[idx]
            delta = np.zeros_like(P0)
            for k in range(3):
                delta += W[k][idx, None] * (apply(P0, k) - P0)
            out[idx] += delta
    return out

# ---------------------------------------------------------------- tissus (v99)
# Chaque vêtement a désormais ses propres UV (dépliage commun à tous les personnages, indexé par les sommets
# d'origine du maillage « helper-tights ») et des cartes cuites : relief (plis, coutures, surpiqûres, col côtelé,
# ceinture, poches, lacets), occlusion + rugosité, et pour le pantalon une trame de denim (retirée en jeu
# pour les pantalons de ville unis). Tout est procédural, rien n'est téléchargé.
CLOTH_UV = {}
CLOTH_MAPS = {}
CT = 1024

def unwrap(ob):
    bpy.context.view_layer.update()
    for o in bpy.context.scene.objects: o.select_set(False)
    ob.select_set(True); bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=.012, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, margin=.008)       # remplit toute la texture
    bpy.ops.object.mode_set(mode="OBJECT")
    oi = orig_index(ob)
    uv = ob.data.uv_layers[0].data
    m = {}
    for p in ob.data.polygons:
        m[tuple(int(oi[v]) for v in p.vertices)] = [tuple(uv[li].uv) for li in p.loop_indices]
    return m

def bake_cloth(ob, W, H, mask):
    """position, normale, occlusion (le corps de référence est présent) et masque du vêtement, cuits en UV"""
    at = ob.data.attributes.new("mk", "FLOAT", "POINT")
    at.data.foreach_set("value", mask[orig_index(ob)].astype(np.float32))
    maps = bake_maps(ob, W, H, extra=("msk", "mk"))
    return maps

def wrap_angle(a):
    return (a + np.pi) % (2 * np.pi) - np.pi

def seg(P, J, b):
    h, t = J[b]
    d = t - h; L = float(np.linalg.norm(d)); dn = d / L
    s = (P - h) @ dn
    rad = P - h - s[..., None] * dn
    return s, L, rad, np.linalg.norm(rad, axis=-1), dn

def to_normal(hgt, pxx, pxy, cov):
    gy, gx = np.gradient(hgt)
    nx, ny = -gx / pxx, gy / pxy
    ln = np.sqrt(nx * nx + ny * ny + 1)
    nrm = np.stack([nx / ln, ny / ln, 1 / ln], -1) * .5 + .5
    nrm[~cov] = [.5, .5, 1]
    return nrm

def ridge(d, w):
    """profil en creux/bosse lisse : 1 au centre, 0 à |d| >= w"""
    return smooth(w, 0, np.abs(d))

def cloth_maps(kind, maps, J):
    pos = (maps["pos"][..., :3] - [.5, .5, .05]) / .25
    nor = maps["nor"][..., :3] * 2 - 1
    ao = np.clip(maps["ao"][..., 0], 0, 1)
    mk = maps["msk"][..., 0]
    cov = maps["pos"][..., :3].sum(-1) > .05     # pixels vides : position nulle (l'alpha vaut 1 partout)
    H, W = cov.shape
    gxs = np.linalg.norm(np.diff(pos, axis=1), axis=-1)
    gys = np.linalg.norm(np.diff(pos, axis=0), axis=-1)
    pxx = float(np.median(gxs[cov[:, 1:] & cov[:, :-1] & (gxs < .02)]))
    pxy = float(np.median(gys[cov[1:] & cov[:-1] & (gys < .02)]))
    pxs = max(pxx, pxy)
    def oc(wave):
        return float(np.clip((wave / pxs - 2.5) / 2.5, 0, 1))
    P = pos
    x, y, z = P[..., 0], P[..., 1], P[..., 2]
    hgt = np.zeros((H, W)); col = np.ones((H, W)); rough = np.full((H, W), .8)
    rumple = vnoise(P, 14, 1.0) * .0014 + vnoise(P, 33, 2.0) * .0006
    if kind == "shirt":
        # repères du torse
        zs = np.array([J[b][0][2] for b in ("pelvis", "spine_01", "spine_02", "spine_03", "neck_01")])
        ys = np.array([J[b][0][1] for b in ("pelvis", "spine_01", "spine_02", "spine_03", "neck_01")])
        o = np.argsort(zs); cy = np.interp(z, zs[o], ys[o]) + .012
        arm = np.zeros((H, W))
        for s in ("l", "r"):
            su, L, rad, r, dn = seg(P, J, "upperarm_" + s)
            sl, L2, rad2, r2, dn2 = seg(P, J, "lowerarm_" + s)
            onarm = smooth(-.005, .03, su) * smooth(.11, .08, r)
            arm = np.maximum(arm, onarm)
            # couture d'emmanchure (anneau autour de l'épaule) + surpiqûre
            ring = su - .05
            hgt += (-.0007 * ridge(ring, .0035) + .00025 * ridge(np.abs(ring) - .006, .002)) * smooth(.12, .09, r)
            col -= .06 * ridge(ring, .003) * smooth(.12, .09, r)
            # plis de l'aisselle : rayons partant du creux de l'aisselle vers la poitrine et le dos
            A = J["upperarm_" + s][0] + np.array([0, 0, -.06])
            d = P - A; da = np.linalg.norm(d, axis=-1)
            ang = np.arctan2(d[..., 2], d[..., 1])
            hgt += .0016 * np.sin(ang * 7 + vnoise(P, 20, 3.3) * 2) * smooth(.02, .06, da) * smooth(.17, .07, da) * (1 - onarm)
            # coude : plis en arc à l'intérieur du bras ; poignet : tissu tassé
            el = J["lowerarm_" + s][0]
            de = np.linalg.norm(P - el, axis=-1)
            hgt += .0017 * np.sin(su / .016 * 2 * np.pi + vnoise(P, 30, 4.4) * 2.5) * smooth(.08, .02, de)
            hgt += .0012 * np.sin(sl / .013 * 2 * np.pi + vnoise(P, 40, 5.5) * 3) * smooth(.62, .78, sl / L2) * smooth(.95, .85, sl / L2)
            # plis horizontaux de manche (tissu qui pend sous le bras)
            hgt += .0009 * np.sin(su / .03 * 2 * np.pi + vnoise(P, 18, 6.6) * 2) * smooth(.04, .1, su) * smooth(.2, .12, su / L)
        torso = 1 - arm
        # coutures de côté et d'épaule : plan qui sépare le devant du dos
        sd = y - cy
        side = torso * smooth(.5, .2, np.abs(nor[..., 1]))
        hgt += (-.0008 * ridge(sd, .003) + .0003 * ridge(np.abs(sd) - .0055, .0018)) * side
        col -= .05 * ridge(sd, .0025) * side
        # col côtelé (bande au ras du bord du vêtement près du cou)
        neck = J["neck_01"][0]
        nearneck = smooth(.16, .11, np.linalg.norm(P - neck, axis=-1)) * smooth(neck[2] - .14, neck[2] - .08, z)
        band = smooth(.24, .3, mk) * smooth(.52, .46, mk) * nearneck
        ribs = .5 + .5 * np.sin(np.arctan2(x - neck[0], -(y - neck[1])) * 110)
        hgt += band * (.0007 + .00035 * ribs * oc(.002)) - .0005 * ridge(mk - .52, .03) * nearneck
        col -= .05 * ridge(mk - .52, .02) * nearneck
        # ventre / taille : tissu froncé au-dessus de la ceinture, plis verticaux dans le bas du dos
        hip = J["thigh_l"][0][2]
        waist = smooth(hip - .01, hip + .03, z) * smooth(hip + .2, hip + .08, z) * torso
        amp = np.clip(.55 + .7 * vnoise(P, 9, 1.9), 0, 1)        # plis irréguliers (pas des rayures)
        hgt += .0016 * amp * np.sin((z + .02 * vnoise(P, 11, 7.7)) / (.026 + .006 * vnoise(P, 6, 2.4)) * 2 * np.pi + x * 14 * vnoise(P, 5, 3.6)) * waist
        back = smooth(-.0, .06, y - cy) * smooth(hip + .3, hip + .1, z) * torso
        hgt += .0011 * np.sin(x / .045 * 2 * np.pi + vnoise(P, 10, 8.8) * 2) * back
        # trame de jersey : grain très fin
        hgt += rumple * .8 + vnoise(P, 600, 9.9) * .00004 * oc(.0016) + np.sin(x / .0012 * 2 * np.pi + z * 40) * .00002 * oc(.0012)
        rough = .84 + .05 * vnoise(P, 60, 1.7) - .04 * band
    elif kind == "pants":
        hip = J["thigh_l"][0][2]
        leg = np.zeros((H, W)); seam = np.zeros((H, W)); crest = np.zeros((H, W))
        for s, sg in (("l", 1), ("r", -1)):
            st, L, rad, r, dn = seg(P, J, "thigh_" + s)
            sc, L2, rad2, r2, dn2 = seg(P, J, "calf_" + s)
            onleg = smooth(.02, .09, st) * smooth(.13, .1, r)
            # coutures intérieure et extérieure : plan vertical passant par l'axe de la jambe
            use_c = sc > 0
            ry_ = np.where(use_c, rad2[..., 1], rad[..., 1])
            rr = np.where(use_c, r2, r)
            onl = np.maximum(onleg, smooth(-.02, .02, sc) * smooth(.12, .09, r2))
            leg = np.maximum(leg, onl)
            sd = ry_ + .004
            seam = np.maximum(seam, ridge(sd, .0028) * onl * smooth(.6, .3, np.abs(nor[..., 1])))
            # double surpiqûre de part et d'autre de la couture
            hgt += .00022 * (ridge(np.abs(sd) - .005, .0012) + ridge(np.abs(sd) - .009, .0012)) * onl * smooth(.6, .3, np.abs(nor[..., 1]))
            # aine : plis en éventail (« moustaches ») sur le devant du haut de cuisse
            fr = smooth(.1, -.4, nor[..., 1])
            wh = (.5 + .5 * np.sin((z - hip + sg * (x - J["thigh_" + s][0][0]) * .7) / .024 * 2 * np.pi + vnoise(P, 22, 2.2) * 1.6))
            whisk = smooth(.02, .07, st / L * .5 + .05) * smooth(.32, .16, st / L) * fr * onleg
            hgt += .0014 * (wh - .5) * whisk
            crest += whisk * smooth(.6, 1, wh)
            # derrière du genou : plis en nid d'abeille ; devant du genou : usure
            kn = J["calf_" + s][0]
            dk = np.linalg.norm(P - kn, axis=-1)
            bk = smooth(-.1, .4, nor[..., 1])
            hk = np.sin(sc / .02 * 2 * np.pi + vnoise(P, 35, 3.3) * 2.2) * smooth(.1, .03, dk)
            hgt += .0016 * hk * (.4 + .6 * bk)
            crest += smooth(.1, .03, dk) * (1 - bk) * .5 + smooth(.4, 1, hk) * smooth(.1, .03, dk) * .5
            # bas de jambe tassé sur la chaussure, ourlet
            u2 = sc / L2
            hgt += .0018 * np.sin(sc / .028 * 2 * np.pi + vnoise(P, 28, 4.4) * 2.5 + x * 30) * smooth(.66, .8, u2) * smooth(.95, .86, u2)
            hem = ridge(u2 - .875, .012)
            hgt += -.0006 * hem
            # usure claire sur le devant des cuisses
            crest += smooth(.1, .45, st / L) * smooth(.9, .6, st / L) * fr * onleg * .6
            # poche arrière (surpiqûre en écusson) et ouverture de poche avant
            tx_ = J["thigh_" + s][0][0]
            adx, dz_ = np.abs(x - tx_ * .8), z - (hip + .025)
            bot = -.07 - .014 * (1 - adx / .065)          # écusson pointu en bas
            behind = smooth(-.1, .35, nor[..., 1])
            inside = (adx < .065) & (dz_ < .07) & (dz_ > bot)
            near = (adx < .068) & (dz_ < .073) & (dz_ > bot - .003)
            edge = np.minimum.reduce([np.abs(adx - .065), np.abs(dz_ - .07), np.abs(dz_ - bot)])
            hgt += behind * (inside * .0006 - .0005 * ridge(edge, .0016) * near + .00018 * ridge(edge - .004, .001) * inside)
            # poche avant : arc de la ceinture vers la couture de côté
            ex = sg * (abs(J["thigh_" + s][0][0]) + .085); rx_ = abs(ex) - .055; ez = hip + .12
            arc = np.hypot((x - ex) / rx_, (z - ez) / .1) - 1
            front = smooth(.0, -.5, nor[..., 1]) * ((x - ex) * sg < .0) * (z < ez + .005) * (z > ez - .11)
            hgt += -.0007 * ridge(arc, .03) * front
            col_line = ridge(arc, .02) * front
            col -= .05 * col_line
        # ceinture : bande en haut du pantalon, passants
        top = smooth(.24, .3, mk) * smooth(.6, .52, mk) * smooth(hip, hip + .06, z)
        hgt += .0008 * top - .0005 * ridge(mk - .6, .04) * smooth(hip, hip + .06, z)
        cx = (J["thigh_l"][0][0] + J["thigh_r"][0][0]) / 2
        cyp = (J["thigh_l"][0][1] + J["thigh_r"][0][1]) / 2
        ang = np.arctan2(x - cx, -(y - cyp))
        loops = sum(ridge(wrap_angle(ang - a0), .05) for a0 in (-2.4, -1.25, 1.25, 2.4, np.pi))
        hgt += .0008 * np.clip(loops, 0, 1) * top
        # braguette : surpiqûre en J sur le devant
        fly = J["pelvis"][0]
        fz = z - (hip - .005)
        fx = (x - cx)
        jline = np.where(fz > .04, np.abs(fx - .022), np.abs(np.hypot(fx - .0, fz - .04) - .022))
        frontc = smooth(.0, -.5, nor[..., 1]) * (fz > .0) * (fz < .13) * (fx > -.003)
        hgt += -.0005 * ridge(jline, .0016) * frontc - .0005 * ridge(fx, .002) * smooth(.0, -.5, nor[..., 1]) * (fz > .015) * (fz < .14)
        hgt += rumple + seam * -.0008
        # denim (couleur, multipliée en jeu par la teinte du pantalon) : fils flammés verticaux, usure sur les reliefs
        slub = vnoise(P * np.array([1, 1, .06]), 260, 3.1) * .5 + vnoise(P * np.array([1, 1, .1]), 700, 5.2) * .5 * oc(.0012)
        twill = np.sin((x * 1.0 + y * 1.0 + z * 1.4) / .0022 * 2 * np.pi) * oc(.0022)
        dcol = .87 + .07 * slub + .03 * twill + .14 * np.clip(crest, 0, 1) * (.6 + .4 * vnoise(P, 90, 6.1)) - .08 * seam
        rough = .86 + .05 * vnoise(P, 50, 2.9)
        hgt += vnoise(P, 500, 8.1) * .00005 * oc(.002)
        CLOTH_MAPS["denim"] = np.where(cov, np.clip(dcol * (1 - .0 * seam), 0, 1), .85)
    elif kind == "shoes":
        zmin = np.percentile(z[cov], .5)
        hz = z - zmin
        # semelle : arête nette à 2,2 cm du sol, rainures sur la tranche
        hgt += -.0009 * ridge(hz - .022, .0025) + .0002 * np.sin(hz / .004 * 2 * np.pi) * smooth(.02, .015, hz) * smooth(.5, .1, np.abs(nor[..., 2]))
        sole = smooth(.024, .019, hz)
        for s in ("l", "r"):
            sf, L, rad, r, dn = seg(P, J, "foot_" + s)
            sb, L2, rad2, r2, dn2 = seg(P, J, "ball_" + s)
            side = np.cross(dn, np.array([0, 0, 1.])); side /= np.linalg.norm(side)
            lx = (P - J["foot_" + s][0]) @ side
            topf = smooth(.3, .7, nor[..., 2])
            u = sf / L
            # lacets : barrettes sur le cou-de-pied, oeillets de chaque côté
            lace = smooth(.25, .32, u) * smooth(.82, .75, u) * smooth(.018, .012, np.abs(lx)) * topf
            bars = .5 + .5 * np.sin(sf / .011 * 2 * np.pi)
            hgt += lace * (.0012 * bars + .0006)
            eye = ridge(np.abs(lx) - .02, .002) * smooth(.25, .3, u) * smooth(.8, .75, u) * topf * smooth(.3, .7, .5 + .5 * np.cos(sf / .011 * 2 * np.pi))
            hgt -= .0006 * eye
            rough = np.where(lace > .3, .8, rough)
            # bout renforcé (couture en arc devant les orteils), contrefort au talon
            toe = ridge(sb - .02, .002) * smooth(.1, .4, nor[..., 2] + .3)
            hgt -= .0006 * toe
            heel = ridge(lx, .0018) * (sf < .0) * (hz > .03)
            hgt -= .0005 * heel
        hgt += vnoise(P, 160, 4.2) * .0002 * (1 - sole) + vnoise(P, 600, 3.3) * .00004 * oc(.0015)
        rough = np.where(sole > .5, .82, np.minimum(rough, .5) + .06 * vnoise(P, 80, 7.7))
        col = 1 - .25 * sole
    hgt = np.where(cov, hgt, 0)
    nrm = to_normal(hgt, pxx, pxy, cov)
    occ = np.clip(ao, 0, 1) ** .7 * np.clip(col, 0, 1)
    orm = np.stack([np.where(cov, occ, 1), np.where(cov, np.clip(rough, .3, .95), .8), np.zeros((H, W))], -1)
    colm = np.where(cov, np.clip(col, 0, 1), 1)
    return nrm, orm, colm

def wax_normal(N=512):
    """drapé du pagne (plis verticaux qui se raccordent en u et en v) + trame du coton"""
    v, u = (np.mgrid[0:N, 0:N] + .5) / N
    rng = np.random.default_rng(3)
    h = np.zeros((N, N))
    for n, a in ((2, 1.0), (3, .7), (5, .45), (7, .3)):
        ph = rng.random() * 2 * np.pi
        h += a * np.sin(2 * np.pi * (n * u + .15 * np.sin(2 * np.pi * v + ph)) + ph)
    h *= .0035
    weave = (np.sin(2 * np.pi * u * 128) + np.sin(2 * np.pi * v * 128)) * .00006
    h += weave
    gy, gx = np.gradient(h)
    px = .33 / N   # ~ tour de jambe sur un tiers de la texture
    nx, ny = -gx / px, gy / px
    ln = np.sqrt(nx * nx + ny * ny + 1)
    return np.stack([nx / ln, ny / ln, 1 / ln], -1) * .5 + .5

def gltf_output_group():
    g = bpy.data.node_groups.get("glTF Material Output")
    if g is None:
        g = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        g.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    return g

def cloth_material(m, nrm, orm, col=None):
    nt = m.node_tree; bs = nt.nodes["Principled BSDF"]
    tn = nt.nodes.new("ShaderNodeTexImage"); tn.image = nrm
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bs.inputs["Normal"])
    if orm is not None:
        tr = nt.nodes.new("ShaderNodeTexImage"); tr.image = orm
        sp = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(tr.outputs["Color"], sp.inputs["Color"])
        nt.links.new(sp.outputs["Green"], bs.inputs["Roughness"])
        nt.links.new(sp.outputs["Blue"], bs.inputs["Metallic"])
        gn = nt.nodes.new("ShaderNodeGroup"); gn.node_tree = gltf_output_group()
        nt.links.new(sp.outputs["Red"], gn.inputs["Occlusion"])
    if col is not None:
        tx = nt.nodes.new("ShaderNodeTexImage"); tx.image = col
        mix = nt.nodes.new("ShaderNodeMix"); mix.data_type = "RGBA"; mix.blend_type = "MULTIPLY"
        mix.inputs[0].default_value = 1
        mix.inputs[7].default_value = bs.inputs["Base Color"].default_value[:]
        nt.links.new(tx.outputs["Color"], mix.inputs[6])
        nt.links.new(mix.outputs[2], bs.inputs["Base Color"])

def make_cloth_textures(mats):
    """dépliage commun des vêtements + cuisson des cartes de tissu sur le personnage de référence (m1)"""
    P = VARIANTS[0]
    B = morph(P)
    zmin = B[[v for f in GROUPS["body"] for v in f[0]]][:, 2].min()
    B[:, 2] += -zmin + .012
    J = bone_frames(B)
    B = curl_fingers(B)
    hidden = list(bpy.context.view_layer.objects)
    for o in hidden: o.hide_render = True
    body = make_mesh("ref_body", B, GROUPS["body"], mats["skin"])
    hipz = J["thigh_l"][0][2]
    rt = np.zeros(NV)
    for k in ("long", "tank", "tee", "shirt"):
        rt = np.maximum(rt, soft(smooth(.15, .55, region(B, J, top_spec(k))) * smooth(hipz + .005, hipz + .035, B[:, 2])))
    rb = soft(region(B, J, bottom_spec("pants")))
    rs = soft(region(B, J, SHOE()))
    # faces couvertes par au moins un personnage (mêmes règles que build_variant) : chacune a ses UV
    need = {"shirt": set(), "pants": set(), "shoes": set()}
    for Q in VARIANTS:
        Bq = morph(Q)
        Bq[:, 2] += -Bq[[v for f in GROUPS["body"] for v in f[0]]][:, 2].min() + .012
        Jq = bone_frames(Bq)
        hq = Jq["thigh_l"][0][2]
        for k in ("long", "tank", "tee", "shirt"):
            r = soft(smooth(.15, .55, region(Bq, Jq, top_spec(k))) * smooth(hq + .005, hq + .035, Bq[:, 2]))
            need["shirt"] |= {tuple(f[0]) for f in faces_where("helper-tights", r > .03)}
        for k in ("pants", "shorts"):
            need["pants"] |= {tuple(f[0]) for f in faces_where("helper-tights", soft(region(Bq, Jq, bottom_spec(k))) > .03)}
        need["shoes"] |= {tuple(f[0]) for f in faces_where("helper-tights", soft(region(Bq, Jq, SHOE())) > .03)}
    out = {}
    for name, mask, off, W in (("shirt", rt, .017, CT), ("pants", rb, .008, CT), ("shoes", rs, .016, CT // 2)):
        fs = [f for f in GROUPS["helper-tights"] if tuple(f[0]) in need[name] or all(mask[v] > .003 for v in f[0])]
        ob = make_mesh("ref_" + name, B, fs, mats[name])
        CLOTH_UV[name] = unwrap(ob)
        inflate(ob, off)
        maps = bake_cloth(ob, W, W, mask)
        bpy.data.objects.remove(ob)
        nrm, orm, colm = cloth_maps(name, maps, J)
        R = W // 2
        from PIL import Image
        orm_s = np.asarray(Image.fromarray((orm * 255).astype(np.uint8)).resize((R, R), Image.BILINEAR)) / 255.
        out[name] = (to_image(name + "_nrm", nrm, False), to_image(name + "_orm", orm_s, False))
        if name == "pants":
            d = np.asarray(Image.fromarray((CLOTH_MAPS["denim"] * 255).astype(np.uint8)).resize((W, W), Image.BILINEAR)) / 255.
            dl = d ** 2.2
            out["denim"] = to_image("denim_col", np.repeat(dl[..., None], 3, -1))
        if os.environ.get("ZB_SAVE"):
            base = os.path.splitext(OUT)[0]
            Image.fromarray((nrm * 255).astype(np.uint8)).save(base + "_%s_nrm.png" % name)
            Image.fromarray((orm * 255).astype(np.uint8)).save(base + "_%s_orm.png" % name)
            if name == "pants":
                Image.fromarray((CLOTH_MAPS["denim"] * 255).astype(np.uint8)).save(base + "_denim.png")
    bpy.data.objects.remove(body)
    for o in hidden: o.hide_render = False
    cloth_material(mats["shirt"], *out["shirt"])
    cloth_material(mats["pants"], *out["pants"], out["denim"])
    cloth_material(mats["shoes"], *out["shoes"])
    cloth_material(mats["wax"], to_image("wax_nrm", wax_normal(), False), None)

# ---------------------------------------------------------------- un personnage
EYEC = {}
EYER = {}
SZ = 1.0

# ---------------------------------------------------------------- cheveux
HAIR_NR = 16   # nombre de rangs de nattes d'une oreille à l'autre

def hair_uv(ob, HC):
    """projection sphérique autour de l'axe des oreilles : u = tour avant/dessus/arrière (couture sous le menton),
    v = d'une oreille à l'autre ; les nattes suivent les lignes v = constante"""
    c = vcos(ob) - HC
    r = np.linalg.norm(c, axis=1) + 1e-9
    u = np.arctan2(-c[:, 1], c[:, 2]) / (2 * math.pi) + .5
    v = np.arccos(np.clip(c[:, 0] / r, -1, 1)) / math.pi
    uvs = np.stack([u, v], 1)
    uv = ob.data.uv_layers[0].data
    for poly in ob.data.polygons:
        for li in poly.loop_indices:
            uv[li].uv = uvs[ob.data.loops[li].vertex_index]

def hanging_braids(P, E, HC, HS, mat):
    """tresses qui tombent derrière la tête (tubes torsadés, attachés à l'os de la tête)"""
    rng = np.random.default_rng(len(P["id"]) * 7 + ord(P["id"][0]))
    child = "age" in P and P["age"].get("child", 0) > .5
    L = (.13 if child else .24) * HS
    verts, faces, uvs = [], [], []
    NS, NSEG = 6, 14
    n = 15
    for i in range(n):
        a = math.radians(-78 + 156 * i / (n - 1)) + rng.normal(0, .04)
        out = np.array([math.sin(a), math.cos(a), 0.0])
        root = HC + out * .088 * HS + np.array([0, 0, (-.005 + .03 * (1 - abs(i - (n - 1) / 2) / ((n - 1) / 2))) * HS])
        rad = .0038 * HS
        row = (i % HAIR_NR + .5) / HAIR_NR
        base = len(verts)
        for k in range(NSEG + 1):
            t = k / NSEG
            p = root + out * .025 * HS * t + np.array([0, .035 * HS * t * t, -L * t * (1 + rng.normal(0, .03))])
            fwd = np.array([0, .035 * t, -1.0]); fwd /= np.linalg.norm(fwd)
            side = np.cross(fwd, out); side /= np.linalg.norm(side)
            up2 = np.cross(side, fwd)
            rr = rad * (1 - .35 * t) * (1 + .22 * abs(math.sin(t * 46)))   # noeuds de la tresse
            for j in range(NS):
                th = 2 * math.pi * j / NS
                verts.append(tuple(p + (side * math.cos(th) + up2 * math.sin(th)) * rr))
                uvs.append((.15 + .2 * t, row + (j / NS - .5) * .8 / HAIR_NR))
        for k in range(NSEG):
            for j in range(NS):
                a0 = base + k * NS + j; a1 = base + k * NS + (j + 1) % NS
                faces.append((a0, a1, a1 + NS, a0 + NS))
        c = len(verts); verts.append(tuple(root + out * .025 * HS + np.array([0, .035 * HS, -L - .004])))
        uvs.append((.35, row))
        for j in range(NS):
            faces.append((base + NSEG * NS + j, base + NSEG * NS + (j + 1) % NS, c))
    me = bpy.data.meshes.new("braids_" + P["id"])
    me.from_pydata(verts, [], faces)
    uv = me.uv_layers.new(name="UVMap")
    for poly in me.polygons:
        for li in poly.loop_indices:
            uv.data[li].uv = uvs[me.loops[li].vertex_index]
    me.materials.append(mat)
    ob = bpy.data.objects.new("braids_" + P["id"], me)
    bpy.context.collection.objects.link(ob)
    for b in BONES:
        ob.vertex_groups.new(name=b)
    ob.vertex_groups["head"].add(list(range(len(verts))), 1.0, "REPLACE")
    return ob

def hair_bun(P, HC, HS, mat):
    """chignon : boule de cheveux lissés à l'arrière du crâne"""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=.042 * HS)
    me = bpy.data.meshes.new("bun_" + P["id"]); bm.to_mesh(me); bm.free()
    c0 = HC + np.array([0, .108, .0]) * HS
    for v in me.vertices:
        co = np.array(v.co); co[2] *= .85; co[1] *= .9
        v.co = tuple(co + c0)
    uv = me.uv_layers.new(name="UVMap")
    for poly in me.polygons:
        for li in poly.loop_indices:
            co = np.array(me.vertices[me.loops[li].vertex_index].co) - c0
            uv.data[li].uv = (.25 + math.atan2(co[0], co[2]) / (2 * math.pi) * .3, .5 + co[1] / (.1 * HS))
    me.materials.append(mat)
    ob = bpy.data.objects.new("braids_bun_" + P["id"], me)
    bpy.context.collection.objects.link(ob)
    for b in BONES:
        ob.vertex_groups.new(name=b)
    ob.vertex_groups["head"].add(list(range(len(me.vertices))), 1.0, "REPLACE")
    for p_ in me.polygons: p_.use_smooth = True
    return ob

def hair_image(style, N=512):
    """texture des cheveux crépus dans l'espace (u, v) de hair_uv : couleur (linéaire) + normale"""
    from PIL import Image
    rng = np.random.default_rng({"short": 1, "fade": 2, "afro": 3, "braids": 4, "gray": 5, "bun": 6}[style])
    def field(sz):
        a = rng.random((sz, sz))
        im = Image.fromarray((a * 255).astype(np.uint8)).resize((N, N), Image.BICUBIC)
        return np.asarray(im) / 255.
    v, u = (np.mgrid[0:N, 0:N] + .5) / N
    v = 1 - v
    # boucles serrées : crêtes vermiculées (1 - |2n - 1|) à deux échelles
    n1, n2 = field(N // 3), field(N // 6)
    coil = (1 - np.abs(2 * n1 - 1)) * .65 + (1 - np.abs(2 * n2 - 1)) * .35
    sheen = field(12)
    if style == "gray":
        base, hi = np.array(srgb("#6f6a64")[:3]), np.array(srgb("#c9c4bd")[:3])
    elif style == "afro":
        base, hi = np.array(srgb("#120c09")[:3]), np.array(srgb("#3a2618")[:3])
    else:
        base, hi = np.array(srgb("#0e0a08")[:3]), np.array(srgb("#2c211b")[:3])
    t = np.clip(coil * (.55 + .6 * sheen), 0, 1) ** 1.6
    col = base * (1 - t[..., None]) + hi * t[..., None]
    h = coil * .6
    if style == "bun":
        # cheveux lissés : mèches fines parallèles (avant -> arrière), reflet satiné
        st_ = field(N // 2)
        lines = .5 + .5 * np.sin(v * 2 * math.pi * 90 + st_ * 4)
        h = lines * .18 + coil * .05
        t = np.clip(.25 + .35 * lines * sheen + .3 * sheen, 0, 1) ** 2
        col = base * (1 - t[..., None]) + hi * 1.3 * t[..., None]
    if style == "braids":
        w = v * HAIR_NR
        f = w - np.floor(w) - .5
        prof = np.sqrt(np.clip(1 - (f / .4) ** 2, 0, 1))
        weave = np.abs(np.sin(u * 2 * math.pi * 140 + np.sign(f) * 1.3 + f * 4))
        bh = prof * (.55 + .45 * weave)
        part = smooth(.05, .0, prof)
        scalp = np.array(srgb("#3b2419")[:3])
        bc = base * (1 - (bh * weave)[..., None] * .7) + hi * (bh * weave)[..., None] * .9
        col = bc * (1 - part[..., None]) + scalp * part[..., None]
        h = bh * 1.4 + coil * .15
    sx = 1.5
    gy, gx = np.gradient(h)
    nx, ny = -gx * sx * 2, gy * sx * 2
    ln = np.sqrt(nx * nx + ny * ny + 1)
    nrm = np.stack([nx / ln, ny / ln, 1 / ln], -1) * .5 + .5
    return np.clip(col, 0, 1), nrm

def hair_material(name, style, rough):
    m = material(name, [1, 1, 1, 1], rough)
    col, nrm = hair_image(style)
    nt = m.node_tree; bs = nt.nodes["Principled BSDF"]
    tx = nt.nodes.new("ShaderNodeTexImage"); tx.image = to_image(name + "_col", col)
    nt.links.new(tx.outputs["Color"], bs.inputs["Base Color"])
    tn = nt.nodes.new("ShaderNodeTexImage"); tn.image = to_image(name + "_nrm", nrm, False)
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bs.inputs["Normal"])
    return m

def build_variant(P, mats):
    B = morph(P)
    J0 = bone_frames(B)
    zmin = B[[v for f in GROUPS["body"] for v in f[0]]][:, 2].min()
    B[:, 2] += -zmin + .012
    J = bone_frames(B)
    B = curl_fingers(B)   # main détendue (v99)
    for s in ("l", "r"):
        ev = B[sorted({v for f in GROUPS["helper-%s-eye" % s] for v in f[0]})]
        EYEC[s] = ev.mean(0)
        EYER[s] = float(np.linalg.norm(ev - EYEC[s], axis=1).max())
    global SZ
    SZ = min(1.0, max(.45, (B[:, 2].max() - B[:, 2].min()) / 1.75))
    parts = []
    hide = np.zeros(NV, bool)
    # haut
    tsp = top_spec(P["top"])
    # poids saturés (évite le bruit entre bassin et cuisses) puis ourlet défini par la hauteur seule
    rt = soft(smooth(.15, .55, region(B, J, tsp)) * smooth(J["thigh_l"][0][2] + .005, J["thigh_l"][0][2] + .035, B[:, 2]))
    # le haut reste nettement au-dessus du pantalon (sinon taches blanches à la taille)
    parts.append(("shirt", faces_where("helper-tights", rt > .06), .017 if P["top"] != "tank" else .014, smooth(.3, .6, rt)))
    hide |= rt > .985
    # bas
    if P["bottom"] == "pagne":
        sk = GROUPS["helper-skirt"]
        parts.append(("wax", sk, .004, None))
        legs = region(B, J, {"pelvis": None, **{b: None for b in sides("thigh")}, **{b: (-1, .8) for b in sides("calf")}})
        hide |= legs > .9
        top_only = region(B, J, {"pelvis": (.0, .5)})
    else:
        bsp = bottom_spec(P["bottom"])
        rb = soft(region(B, J, bsp))
        parts.append(("pants", faces_where("helper-tights", rb > .06), .008, smooth(.3, .6, rb)))
        hide |= rb > .985
    # chaussures (sandales pour les femmes en pagne)
    rs = soft(region(B, J, SHOE()))
    if not P.get("shoes", True):
        pass
    elif P["bottom"] == "pagne":
        sole = rs * smooth(.045, .025, B[:, 2])
        parts.append(("shoes", faces_where("helper-tights", sole > .06), .006, smooth(.3, .6, sole)))
    else:
        parts.append(("shoes", faces_where("helper-tights", rs > .06), .016, smooth(.3, .6, rs)))
        hide |= rs > .985
    # corps (faces visibles seulement)
    body_faces = [f for f in GROUPS["body"] if not all(hide[v] for v in f[0])]
    body = make_mesh("body_" + P["id"], B, body_faces, mats["skin"])
    face_split(body, mats["face"])
    # protéger le visage pendant la décimation
    hg = body.vertex_groups["head"]
    # yeux
    eyes = []
    for s in ("l", "r"):
        ob = make_mesh("eye_" + s, B, GROUPS["helper-%s-eye" % s], mats["eye"])
        c = EYEC[s]
        co = vcos(ob)
        d = co - c
        r = np.linalg.norm(d[:, [0, 2]], axis=1).max()
        uv = ob.data.uv_layers[0].data
        for poly in ob.data.polygons:
            for li in poly.loop_indices:
                v = ob.data.loops[li].vertex_index
                uv[li].uv = (.5 + d[v, 0] / (2.2 * r), .5 + d[v, 2] / (2.2 * r))
        eyes.append(ob)
    # vêtements
    objs = []
    for name, faces, off, mask in parts:
        if not faces:
            continue
        ob = make_mesh(name + "_" + P["id"], B, faces, mats[name], CLOTH_UV.get(name))
        if mask is None:
            inflate(ob, off * SZ)
        else:
            # bord lisse : le vêtement plonge sous la peau là où la zone s'arrête (plus de bord en escalier)
            # bord net : coupe le long de la courbe du masque
            mk = iso_cut(ob, mask[orig_index(ob)], .25)
            # épaisseur constante (le haut reste au-dessus du pantalon jusqu'au bord) + ourlet roulé : le bord du
            # tissu est un peu plus épais, il accroche la lumière et se lit comme une vraie finition (v99)
            hem = smooth(.42, .25, mk) * (.0026 if name != "shoes" else .0)
            inflate(ob, lambda c, n: (off + hem) * SZ)
        if name == "shirt":
            # le bas du haut tombe du bassin : sans les poids des cuisses, l'ourlet ne se déchire plus en dents
            # de scie quand la jambe avance (v99)
            gp = ob.vertex_groups["pelvis"].index
            gt = {ob.vertex_groups["thigh_l"].index, ob.vertex_groups["thigh_r"].index}
            for v in ob.data.vertices:
                w = sum(g.weight for g in v.groups if g.group in gt)
                if w > 0:
                    for g in list(v.groups):
                        if g.group in gt:
                            ob.vertex_groups[g.group].remove([v.index])
                    ob.vertex_groups[gp].add([v.index], w, "ADD")
        if name == "wax":
            c = vcos(ob)
            ang = np.arctan2(c[:, 0], -c[:, 1])
            uvs = np.stack([ang / (2 * math.pi) * 3, c[:, 2] * 2.2], 1)
            uv = ob.data.uv_layers[0].data
            for poly in ob.data.polygons:
                for li in poly.loop_indices:
                    uv[li].uv = uvs[ob.data.loops[li].vertex_index]
        objs.append(ob)
    # cheveux / foulard (calotte du crâne dupliquée et gonflée)
    if P["hair"] != "bald":
        E = (EYEC["l"] + EYEC["r"]) / 2
        st = P["hair"]
        crop = st in ("short", "fade", "afro", "braids", "bun")          # coupes posées sur le crâne (sans la nuque)
        hd = WM[:, BI["head"]] + WM[:, BI["neck_01"]] * (not crop)
        HS = max(.6, min(1.0, (B[:, 2].max() - E[2]) / .115))   # tête plus petite chez l'enfant
        rel = (B - E) / HS
        y = rel[:, 1]  # <0 = devant
        if st in ("short", "fade"):
            line = np.interp(y, [-.12, -.07, 0, .05, .12], [.074, .066, .042, -.02, -.07])  # front dégagé au-dessus des sourcils
        elif st in ("braids", "bun"):
            line = np.interp(y, [-.12, -.07, 0, .05, .12], [.07, .062, .036, -.025, -.075])
        else:
            line = np.interp(y, [-.12, -.07, 0, .05, .12], [.066, .058, .03, -.03, -.085])
        z = rel[:, 2]
        if crop:
            ear = smooth(.05, .065, np.abs(rel[:, 0])) * smooth(.025, .045, y) * smooth(.135, .115, y) * smooth(.05, .03, z)
        else:
            ear = np.zeros(NV)
        # masque lisse : la limite des cheveux passe sous la peau au lieu d'un bord en escalier
        HM = smooth(line - .012, line + .012, z) * (1 - ear)
        ok = (hd > .5) & (z > line - .03)
        hf = faces_where("body", ok)
        mk = "wax" if st == "wrap" else "hairgray" if P.get("gray") else "hair_" + ("short" if st == "puff" else st)
        ob = make_mesh("hair_" + P["id"], B, hf, mats[mk])
        oi = orig_index(ob)
        m = HM[oi]
        top = B[:, 2].max()
        HC = E + np.array([0, .035, .025]) * HS            # centre approximatif du crâne
        if st == "short":
            inflate(ob, lambda c, n: (-.004 + .011 * m) * HS)
        elif st == "fade":
            # dégradé : volume dessus, presque ras sur les côtés et la nuque
            inflate(ob, lambda c, n: HS * (-.004 + m * (.0078 + .009 * smooth(E[2] + .035 * HS, E[2] + .085 * HS, c[:, 2]) * smooth(.075, .04, np.abs(c[:, 0] - E[0]) / HS))))
        elif st == "braids":
            inflate(ob, lambda c, n: (-.004 + .0075 * m) * HS)   # nattes collées au crâne
        elif st == "bun":
            inflate(ob, lambda c, n: (-.004 + .0068 * m) * HS)   # cheveux lissés tirés en arrière
        elif st == "afro":
            def afro(c, n):
                d = c - HC
                k = smooth(E[2] - .03 * HS, top, c[:, 2])
                lump = .005 * vnoise(c, 70, 2.0)
                side = smooth(.02, .07, np.abs(c[:, 0] - E[0]) / HS)       # volume aussi sur les côtés : forme ronde
                back = smooth(-.01, .08, (c[:, 1] - E[1]) / HS)
                return HS * (-.004 + m * (.02 + .034 * k + .007 * side * smooth(E[2] - .01 * HS, E[2] + .05 * HS, c[:, 2]) + .01 * back + lump))
            inflate(ob, afro)
        elif st == "puff":
            def puff(c, n):
                k = smooth(E[2] + .02, top - .01, c[:, 2])
                return HS * (-.004 + m * (.014 + .022 * k + .004 * np.sin(c[:, 0] * 300) * np.sin(c[:, 1] * 280) * np.sin(c[:, 2] * 260)))
            inflate(ob, puff)
        else:  # foulard gélé, volume vers le haut et l'arrière
            def wrap(c, n):
                k = smooth(E[2] + .01, top, c[:, 2])
                back = smooth(-.02, .09, c[:, 1] - E[1])
                return HS * (-.004 + m * (.012 + .045 * k * (.35 + .65 * back) + .03 * k * back))  # volume en haut et derrière, jamais sur les yeux
            inflate(ob, wrap)
            c = vcos(ob)
            ang = np.arctan2(c[:, 0], -(c[:, 1] - E[1]))
            uvs = np.stack([ang / (2 * math.pi) * 2, c[:, 2] * 3], 1)
            uv = ob.data.uv_layers[0].data
            for poly in ob.data.polygons:
                for li in poly.loop_indices:
                    uv[li].uv = uvs[ob.data.loops[li].vertex_index]
        if st != "wrap":
            hair_uv(ob, HC)
        if st == "braids":
            objs.append(hanging_braids(P, E, HC, HS, mats[mk]))
        if st == "bun":
            objs.append(hair_bun(P, HC, HS, mats[mk]))
        objs.append(ob)
    return B, J, body, eyes, objs

# ---------------------------------------------------------------- armature
def build_armature(name, J):
    ad = bpy.data.armatures.new(name)
    arm = bpy.data.objects.new(name, ad)
    bpy.context.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    for o in bpy.context.view_layer.objects: o.select_set(False)
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    eb = {}
    for b in BONES:
        e = ad.edit_bones.new(b)
        e.head, e.tail = Vector(J[b][0]), Vector(J[b][1])
        e.roll = RIG[b].get("roll", 0)
        eb[b] = e
    for b in BONES:
        p = RIG[b]["parent"]
        if p:
            eb[b].parent = eb[p]
            eb[b].use_connect = False
    bpy.ops.object.mode_set(mode="OBJECT")
    for b in ad.bones:
        b["n"] = b.name
    return arm

# ---------------------------------------------------------------- animations
def rx(a): return Quaternion((1, 0, 0), math.radians(a))
def ry(a): return Quaternion((0, 1, 0), math.radians(a))
def rz(a): return Quaternion((0, 0, 1), math.radians(a))

def make_actions(arm, J):
    pb = arm.pose.bones
    R = {b.name: b.bone.matrix_local.to_quaternion() for b in pb}
    # bras le long du corps à partir de la pose A
    D0, E0 = {}, {}
    for s, sg in (("l", 1), ("r", -1)):
        h, t = J["upperarm_" + s]
        cur = Vector(t - h).normalized()
        D0[s] = cur.rotation_difference(Vector((.13 * sg, .02, -1)).normalized())
        # l'avant-bras est plié vers l'avant au repos : rotation qui le remet dans l'axe
        h2, t2 = J["lowerarm_" + s]
        E0[s] = (D0[s] @ Vector(t2 - h2).normalized()).rotation_difference(Vector((.1 * sg, -.05, -1)).normalized())
    ad = arm.animation_data_create()

    def key(f, rot, loc=None):
        for b in pb:
            q = rot.get(b.name, Quaternion())
            b.rotation_mode = "QUATERNION"
            b.rotation_quaternion = R[b.name].inverted() @ q @ R[b.name]
            b.keyframe_insert("rotation_quaternion", frame=f)
            if b.name == "pelvis":
                w = Vector(loc or (0, 0, 0))
                b.location = R[b.name].inverted() @ w
                b.keyframe_insert("location", frame=f)

    def clip(name, n, fn):
        act = bpy.data.actions.new(name)
        ad.action = act
        for f in range(n + 1):
            rot, loc = fn(2 * math.pi * f / n, f)
            key(f + 1, rot, loc)
        tr = ad.nla_tracks.new(); tr.name = name
        st = tr.strips.new(name, 1, act)
        ad.action = None
        return act

    def arms(rot, swing_l, swing_r, elbow_l, elbow_r, out=0):
        rot["upperarm_l"] = rx(-swing_l) @ ry(-out) @ D0["l"]
        rot["upperarm_r"] = rx(-swing_r) @ ry(out) @ D0["r"]
        # coude : rotation autour de l'axe X du monde une fois le bras baissé
        cl, cr = ry(-out) @ D0["l"], ry(out) @ D0["r"]
        rot["lowerarm_l"] = cl.inverted() @ rx(-elbow_l) @ E0["l"] @ cl
        rot["lowerarm_r"] = cr.inverted() @ rx(-elbow_r) @ E0["r"] @ cr

    def walk_like(hip, knee, bob, armsw, elbow, lean, ankle):
        def fn(ph, f):
            rot = {}
            for s, o in (("l", 0), ("r", math.pi)):
                p = ph + o
                rot["thigh_" + s] = rx(-hip * math.sin(p))
                k = knee[0] + knee[1] * max(0, math.cos(p + .35)) ** 2
                rot["calf_" + s] = rx(k)
                rot["foot_" + s] = rx(-ankle * math.cos(p + .9) - k * .25)
            arms(rot, -armsw * math.sin(ph), armsw * math.sin(ph), elbow + 6 * math.sin(ph), elbow - 6 * math.sin(ph), 3)
            rot["pelvis"] = rz(5 * math.sin(ph)) @ rx(-lean * .3)
            rot["spine_01"] = rx(-lean * .4)
            rot["spine_02"] = rz(-6 * math.sin(ph)) @ rx(-lean * .3)
            rot["spine_03"] = rz(-3 * math.sin(ph))
            rot["head"] = rz(3 * math.sin(ph)) @ rx(lean * .6)
            return rot, (0, 0, bob * math.cos(2 * ph) - bob)
        return fn

    clip("walk", 32, walk_like(24, (6, 55), .016, 17, 14, 4, 12))
    clip("run", 20, walk_like(40, (18, 85), .035, 34, 80, 14, 20))

    def idle(ph, f):
        rot = {}
        b = math.sin(ph)
        arms(rot, 2 + b, 2 - b, 10, 9, 2)
        rot["spine_02"] = rx(-1.4 * b)
        rot["spine_03"] = rx(-.8 * b)
        rot["head"] = rz(4 * math.sin(ph * .5 + 1)) @ rx(1.2 * b)
        rot["pelvis"] = ry(1.5 * math.sin(ph * .5))
        rot["thigh_l"] = rx(-2); rot["thigh_r"] = rx(3); rot["calf_r"] = rx(4)
        return rot, (0, 0, -.004 * (1 + b))
    clip("idle", 90, idle)

    def cower(ph, f):
        rot = {}
        tr = math.sin(ph * 6) * 1.5
        for s in ("l", "r"):
            rot["thigh_" + s] = rx(-55)
            rot["calf_" + s] = rx(95)
            rot["foot_" + s] = rx(-35)
        rot["pelvis"] = rx(0)
        rot["spine_01"] = rx(-18); rot["spine_02"] = rx(-14 + tr); rot["spine_03"] = rx(-8)
        rot["head"] = rx(-20)
        rot["upperarm_l"] = rx(-120) @ ry(-25) @ D0["l"]
        rot["upperarm_r"] = rx(-120) @ ry(25) @ D0["r"]
        cl, cr = ry(-25) @ D0["l"], ry(25) @ D0["r"]
        rot["lowerarm_l"] = cl.inverted() @ rx(-120) @ E0["l"] @ cl
        rot["lowerarm_r"] = cr.inverted() @ rx(-120) @ E0["r"] @ cr
        return rot, (0, .06, -.33)
    clip("cower", 24, cower)
    for b in pb:
        b.rotation_quaternion = Quaternion(); b.location = (0, 0, 0)

# ---------------------------------------------------------------- principal
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    wax = wax_image()
    mats = {
        "skin": material("skin", [1, 1, 1, 1], 1.0),
        "face": material("face", [1, 1, 1, 1], 1.0),
        "eye": material("eye", [1, 1, 1, 1], .15, eye_image()),
        "shirt": material("shirt", srgb("#e8e4dc"), .85),
        "pants": material("pants", srgb("#2b3346"), .85),
        "shoes": material("shoes", srgb("#1a1a1c"), .5),
        "hair_short": hair_material("hair_short", "short", .55),
        "hair_fade": hair_material("hair_fade", "fade", .55),
        "hair_afro": hair_material("hair_afro", "afro", .7),
        "hair_braids": hair_material("hair_braids", "braids", .45),
        "hairgray": hair_material("hairgray", "gray", .6),
        "hair_bun": hair_material("hair_bun", "bun", .38),
        "wax": material("wax", [1, 1, 1, 1], .8, wax),
    }
    make_cloth_textures(mats)
    skin_img = None
    rigs = []
    only = os.environ.get("ZB_ONLY")
    for k, P in enumerate(VARIANTS):
        if only and P["id"] not in only.split(","):
            continue
        B, J, body, eyes, objs = build_variant(P, mats)
        arm = build_armature("rig_" + P["id"], J)
        if skin_img is None:
            make_skin_images(B, J, mats)
            skin_img = True
        # teinte de peau par personnage : matériaux dérivés (facteur de couleur)
        if P["tone"] != 1:
            body.data.materials[0] = toned(mats["skin"], P["tone"])
            body.data.materials[1] = toned(mats["face"], P["tone"])
        # la tête (visage) garde toute sa géométrie ; le reste du corps est réduit (~30 % des triangles)
        # v99 : les mains sont ménagées (poids 0,8) : à budget de triangles égal, elles gardent ~35 % de
        # polygones en plus (doigts lisibles), pris sur les bras et les jambes
        oi = orig_index(body)
        hand = np.maximum(WM[oi, BI["hand_l"]], WM[oi, BI["hand_r"]])
        keepw = np.maximum(WM[oi, BI["head"]], hand * .8)
        kg = body.vertex_groups.new(name="keep")
        for i in np.nonzero(keepw > .05)[0]:
            kg.add([int(i)], float(keepw[i]), "REPLACE")
        nf = sum(1 for p in body.data.polygons if p.material_index == 1)
        nt = len(body.data.polygons)
        decimate(body, (nf + .5 * (nt - nf)) / nt, "keep")
        body.vertex_groups.remove(body.vertex_groups["keep"])
        for e in eyes:
            m = e.modifiers.new("s", "SUBSURF"); m.levels = 1
            bpy.context.view_layer.objects.active = e; bpy.ops.object.modifier_apply(modifier="s")
        for o in objs:
            if o.name.startswith("braids_"):
                continue   # les tresses gardent leurs noeuds
            # le bord du vêtement est protégé pendant la décimation (sinon il redevient en dents de scie)
            bm = bmesh.new(); bm.from_mesh(o.data)
            edge = {v.index for e in bm.edges if e.is_boundary for v in e.verts}
            ring = {w.index for v in bm.verts if v.index in edge for e in v.link_edges for w in e.verts}
            bm.free()
            g = o.vertex_groups.new(name="keep_edge")
            if ring:
                g.add(sorted(ring), 1.0, "REPLACE")
            decimate(o, .35, "keep_edge")
            o.vertex_groups.remove(o.vertex_groups["keep_edge"])
        allo = [body] + eyes + objs
        for o in allo:
            if "oi" in o.data.attributes:
                o.data.attributes.remove(o.data.attributes["oi"])
        for o in bpy.context.view_layer.objects: o.select_set(False)
        for o in allo: o.select_set(True)
        bpy.context.view_layer.objects.active = body
        bpy.ops.object.join()
        for p in body.data.polygons: p.use_smooth = True
        body.name = "human_" + P["id"]
        body.parent = arm
        md = body.modifiers.new("Armature", "ARMATURE"); md.object = arm
        grp = [v for v in VARIANTS if ("age" in v) == ("age" in P)]
        arm.location.x = (grp.index(P) - (len(grp) - 1) / 2) * .8
        arm["variant"] = P["id"]
        rigs.append((arm, body, J))
        print(P["id"], "triangles", tris(body))
    make_actions(rigs[0][0], rigs[0][2])
    os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT, export_format="GLB", export_yup=True, export_apply=False,
        export_skins=True, export_animations=True, export_animation_mode="NLA_TRACKS",
        export_extras=True, export_image_format="JPEG", export_jpeg_quality=86,
        export_def_bones=False, export_optimize_animation_size=True,
        export_force_sampling=True)
    if RENDER:
        render(rigs)

def render(rigs):
    os.makedirs(RENDER, exist_ok=True)
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"; sc.cycles.samples = 64; sc.cycles.device = "CPU"
    sc.render.resolution_x, sc.render.resolution_y = 1600, 760
    sc.render.film_transparent = False
    sc.view_settings.view_transform = "AgX"
    w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (.55, .58, .62, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = .6
    bpy.ops.mesh.primitive_plane_add(size=30)
    fl = bpy.context.object
    fl.data.materials.append(material("floor", srgb("#8f8a82"), .9))
    sun = bpy.data.lights.new("sun", "SUN"); sun.energy = 3.5; sun.angle = .08
    so = bpy.data.objects.new("sun", sun); bpy.context.collection.objects.link(so)
    so.rotation_euler = (math.radians(50), math.radians(10), math.radians(-35))
    cam = bpy.data.cameras.new("cam"); cam.lens = 50
    co = bpy.data.objects.new("cam", cam); bpy.context.collection.objects.link(co)
    co.location = (0, -7.2, 1.25); co.rotation_euler = (math.radians(88), 0, 0)
    sc.camera = co
    walk = bpy.data.actions.get(os.environ.get("ZB_CLIP", "walk"))
    for arm, body, J in rigs:
        if arm.animation_data:
            for t in arm.animation_data.nla_tracks:
                t.mute = True
        if os.environ.get("ZB_REST"):
            break
        arm.animation_data_create().action = walk
        try:
            arm.animation_data.action_slot = walk.slots[0]
        except Exception:
            pass
    def show(ages):
        for arm, body, J in rigs:
            on = (arm["variant"] in [v["id"] for v in VARIANTS if "age" in v]) == ages
            arm.hide_render = body.hide_render = not on
    show(False)
    for i, f in enumerate((1, 9)):
        sc.frame_set(f)
        if os.environ.get("ZB_DEBUG"):
            pb = rigs[0][0].pose.bones
            for n in ("upperarm_l", "lowerarm_l"):
                bb = rigs[0][0].data.bones[n]
                print("REST", n, tuple(round(x, 2) for x in (bb.tail_local - bb.head_local).normalized()), [round(x,2) for x in bb.matrix_local.to_quaternion()])
                print("ROT", n, [round(x, 3) for x in pb[n].rotation_quaternion])
            for n in ("upperarm_l", "lowerarm_l", "thigh_l", "calf_l"):
                print("DBG", f, n, tuple(round(x, 2) for x in (pb[n].tail - pb[n].head).normalized()))
            continue
        sc.render.filepath = os.path.join(RENDER, "humans_walk_%d.png" % i)
        bpy.ops.render.render(write_still=True)
    show(True)
    sc.frame_set(1)
    sc.render.filepath = os.path.join(RENDER, "humans_ages.png")
    bpy.ops.render.render(write_still=True)
    show(False)
    for arm, body, J in rigs:
        if arm.animation_data: arm.animation_data.action = None
        for b in arm.pose.bones:
            b.rotation_quaternion = Quaternion(); b.location = (0, 0, 0)
    # gros plan visage
    hz = rigs[0][2]["head"][0][2] + .07
    co.location = (rigs[0][0].location.x, -1.1, hz); cam.lens = 85
    co.rotation_euler = (math.radians(90), 0, 0)
    sc.render.resolution_x, sc.render.resolution_y = 900, 900
    sc.render.filepath = os.path.join(RENDER, "humans_face.png")
    bpy.ops.render.render(write_still=True)

main()
