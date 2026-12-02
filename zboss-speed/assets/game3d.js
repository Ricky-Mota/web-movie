// Zboss-speed — rendu 3D (three.js) : la Gombe (Kinshasa) d'après la carte OpenStreetMap, au coucher du soleil,
// branchée sur la simulation de game.js (conduite, police, trafic).
// Caméras : poursuite derrière la voiture, hélicoptère, caméra télé au bord de la route.
(function () {
  "use strict";
  const WORLD = window.ZBOSS_WORLD;
  if (!window.THREE || !WORLD) return;
  const THREE = window.THREE;

  // Test WebGL
  const canvas = document.createElement("canvas");
  canvas.id = "game3d";
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: !matchMedia("(pointer: coarse)").matches, powerPreference: "high-performance" }); }
  catch (e) { return; }
  if (!renderer.getContext()) return;

  const { W, H, MAP, ROADS, nodes, nearestNode, solidAt, groundAt, angDiff } = WORLD;
  const S = 0.1;                      // 1 px de simulation = 0,1 m
  const MOBILE = matchMedia("(pointer: coarse)").matches;
  const old2d = document.getElementById("game");
  old2d.style.display = "none";
  canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;height:100dvh;display:block;background:#1a1420";
  old2d.parentNode.insertBefore(canvas, old2d);

  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const pick = a => a[(rnd() * a.length) | 0];

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MOBILE ? 1.25 : 1.6));
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = !MOBILE;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  if (window.ZBOSS_CARS3D) window.ZBOSS_CARS3D.init(renderer);
  if (window.ZBOSS_CARS3D) window.ZBOSS_CARS3D.load(); // modèles Blender (.glb), remplacent les modèles procéduraux dès qu'ils sont chargés
  const scene = new THREE.Scene();
  const FOG = new THREE.Color("#c98a6e");
  scene.fog = new THREE.FogExp2(FOG, 0.0042);
  const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 2400);

  // ------------------------------------------------------------ Ciel et lumière (fin d'après-midi)
  const skyG = new THREE.Group(); scene.add(skyG);
  let skyMesh = null, sunDisc = null;
  {
    const g = new THREE.SphereGeometry(1500, 32, 16), cols = [], pos = g.attributes.position;
    const top = new THREE.Color("#22305e"), mid = new THREE.Color("#c86a5a"), hor = new THREE.Color("#ffb070");
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 1500; const c = new THREE.Color();
      if (y > .25) c.copy(mid).lerp(top, Math.min(1, (y - .25) / .6)); else c.copy(hor).lerp(mid, Math.max(0, (y + .05) / .3));
      cols.push(c.r, c.g, c.b);
    }
    g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
    skyG.add(skyMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })));
    const sun = sunDisc = new THREE.Mesh(new THREE.CircleGeometry(60, 32), new THREE.MeshBasicMaterial({ color: "#ffd9a0", fog: false }));
    sun.position.set(-1100, 120, -700); sun.lookAt(0, 0, 0); skyG.add(sun);
  }
  const hemi = new THREE.HemisphereLight("#ffd0b0", "#5a3a2a", 0.75); scene.add(hemi);
  const sunLight = new THREE.DirectionalLight("#ffbe8a", 1.35);
  sunLight.castShadow = !MOBILE;
  sunLight.shadow.mapSize.set(1024, 1024);   // ombres équilibrées (demandé le 27/11)
  sunLight.shadow.radius = 3;                  // bords d'ombre plus doux
  Object.assign(sunLight.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 10, far: 500 });
  sunLight.shadow.bias = -0.0006;
  sunLight.shadow.normalBias = 0.02;
  scene.add(sunLight, sunLight.target);

  // ------------------------------------------------------------ Rendu haut de gamme (v72)
  // Qualité : « haute » sur ordinateur (ciel physique, reflets du ciel, halo lumineux), « légère » sur téléphone.
  // Le joueur peut forcer avec localStorage twolife_qualite = "haute" | "legere".
  let QUAL = MOBILE ? "legere" : "haute";
  try { const q = localStorage.getItem("twolife_qualite"); if (q === "haute" || q === "legere") QUAL = q; } catch (e) { }
  const HQ = QUAL === "haute";
  // ciel physique (diffusion de Rayleigh et Mie) : bleu à midi, orange au coucher du soleil
  let physSky = null, envSky = null, envScene = null, pmrem = null, envRT = null, envH = -99, envAt = 0;
  const sunDir = new THREE.Vector3(0, 1, 0);
  let ENV_GAIN = .16; window.__envGain = v => { ENV_GAIN = v; envH = -99; envAt = 0; };
  if (THREE.Sky) {
    physSky = new THREE.Sky(); physSky.scale.setScalar(1400); physSky.material.depthWrite = false; physSky.renderOrder = -10;
    const u = physSky.material.uniforms;
    // le ciel du modèle physique est très lumineux : on le règle sans assombrir toute la scène
    u.skyGain = { value: .5 };
    physSky.material.fragmentShader = "uniform float skyGain;\n" + physSky.material.fragmentShader.replace("gl_FragColor = vec4( retColor, 1.0 );", "gl_FragColor = vec4( retColor * skyGain, 1.0 );");
    u.turbidity.value = 7.5; u.rayleigh.value = 1.6; u.mieCoefficient.value = .006; u.mieDirectionalG.value = .86;
    skyG.add(physSky);
    if (HQ) {
      // reflets : le ciel est « photographié » en image d'environnement (vitres, carrosseries, peaux, tissus)
      pmrem = new THREE.PMREMGenerator(renderer); pmrem.compileEquirectangularShader();
      envScene = new THREE.Scene(); envSky = new THREE.Sky(); envSky.material = physSky.material; envSky.scale.setScalar(900); envScene.add(envSky);
    }
  }
  // étoiles (la nuit)
  const stars = (() => {
    const n = 1400, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const u = Math.random() * 2 - 1, t = Math.random() * 6.283, r = 1300, k = Math.sqrt(1 - u * u); pos[i * 3] = r * k * Math.cos(t); pos[i * 3 + 1] = Math.abs(u) * r; pos[i * 3 + 2] = r * k * Math.sin(t); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color: "#ffffff", size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
    const pts = new THREE.Points(g, m); pts.renderOrder = -9; skyG.add(pts); return pts;
  })();
  // post-traitement : halo (bloom) sur les lampadaires, enseignes, phares et vitrines, puis correction gamma
  let composer = null, bloom = null, grade = null;
  // 30/11 : étalonnage « cinéma » (référence de rendu : inZOI / Unreal) — contraste doux en S, saturation,
  // lumières chaudes et ombres légèrement froides, vignette. Remplace la simple correction gamma.
  const GRADE = {
    uniforms: { tDiffuse: { value: null }, sat: { value: 1.12 }, contrast: { value: .14 }, warm: { value: .05 }, vig: { value: .28 }, lift: { value: .012 } },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: [
      "uniform sampler2D tDiffuse; uniform float sat, contrast, warm, vig, lift; varying vec2 vUv;",
      "vec3 toSRGB(vec3 c){ c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - .055, step(.0031308, c)); }",
      "void main(){",
      "  vec4 t = texture2D(tDiffuse, vUv); vec3 c = toSRGB(t.rgb);",
      "  float l = dot(c, vec3(.2126, .7152, .0722));",
      "  c = mix(vec3(l), c, sat);",                                         // couleurs plus riches
      "  c = c + contrast * (c - .5) * (1.0 - abs(2.0 * c - 1.0));",          // courbe en S douce
      "  c += vec3(warm, warm * .45, -warm * .6) * smoothstep(.45, 1.0, l);",  // hautes lumières chaudes
      "  c += vec3(-warm * .35, 0.0, warm * .5) * (1.0 - smoothstep(0.0, .35, l));", // ombres légèrement bleutées
      "  c = c * (1.0 - lift) + lift;",                                       // noirs moins bouchés
      "  vec2 d = vUv - .5; c *= 1.0 - vig * smoothstep(.25, .75, dot(d, d) * 2.2);",
      "  gl_FragColor = vec4(clamp(c, 0.0, 1.0), t.a);",
      "}"].join("\n")
  };
  if (!window.ZBOSS_NOGRADE && THREE.EffectComposer && THREE.ShaderPass && (HQ ? THREE.UnrealBloomPass : renderer.capabilities.isWebGL2)) {
    try {
      const gl2 = renderer.capabilities.isWebGL2;
      const rt = gl2 && THREE.WebGLMultisampleRenderTarget
        ? new THREE.WebGLMultisampleRenderTarget(4, 4, { format: THREE.RGBAFormat, type: THREE.HalfFloatType })
        : new THREE.WebGLRenderTarget(4, 4, { format: THREE.RGBAFormat, type: gl2 ? THREE.HalfFloatType : THREE.UnsignedByteType });
      composer = new THREE.EffectComposer(renderer, rt);
      composer.addPass(new THREE.RenderPass(scene, camera));
      if (HQ) { bloom = new THREE.UnrealBloomPass(new THREE.Vector2(256, 256), .25, .45, .86); composer.addPass(bloom); }
      grade = new THREE.ShaderPass(GRADE); composer.addPass(grade);   // téléphone : étalonnage seul, sans halo (léger)
    } catch (e) { composer = null; console.warn("post-traitement indisponible", e); }
  }
  // ombre de contact douce sous chaque personnage (ancre au sol, même sans ombres temps réel)
  const BLOB_TEX = (() => { const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d"); const g = x.createRadialGradient(64, 64, 4, 64, 64, 62); g.addColorStop(0, "rgba(0,0,0,.55)"); g.addColorStop(.55, "rgba(0,0,0,.22)"); g.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
  const BLOB_MAT = new THREE.MeshBasicMaterial({ map: BLOB_TEX, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const BLOB_GEO = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  function draw() {
    if (composer) composer.render(); else renderer.render(scene, camera);
  }

  // ------------------------------------------------------------ Textures dessinées
  function canvasTex(w, h, draw, repeat) {
    const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 4;
    if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
    return t;
  }
  const noise = (c, w, h, base, amt, n) => { c.fillStyle = base; c.fillRect(0, 0, w, h); for (let i = 0; i < n; i++) { c.fillStyle = `rgba(${Math.random() < .5 ? "255,255,255" : "0,0,0"},${Math.random() * amt})`; c.fillRect(Math.random() * w, Math.random() * h, 2, 2); } };
  const roadTex = canvasTex(128, 256, (c, w, h) => {
    noise(c, w, h, "#2c2b30", .08, 3000);
    c.fillStyle = "#d9d5cc"; c.fillRect(6, 0, 3, h); c.fillRect(w - 9, 0, 3, h);
    c.fillStyle = "#e8b335"; c.fillRect(w / 2 - 3, 0, 6, h * .55);
    c.fillStyle = "rgba(0,0,0,.25)"; c.fillRect(20, 0, 14, h); c.fillRect(w - 34, 0, 14, h); // usure
  }, true);
  const crossTex = canvasTex(256, 256, (c, w, h) => {
    noise(c, w, h, "#2c2b30", .08, 5000);
    c.fillStyle = "rgba(230,226,218,.75)";
    for (let k = 30; k < 226; k += 22) { c.fillRect(k, 4, 12, 26); c.fillRect(k, h - 30, 12, 26); c.fillRect(4, k, 26, 12); c.fillRect(w - 30, k, 26, 12); }
  });
  const earthTex = canvasTex(256, 256, (c, w, h) => noise(c, w, h, "#9a4f2e", .12, 9000), true);
  earthTex.repeat.set(60, 60);
  const lotTex = canvasTex(256, 256, (c, w, h) => { noise(c, w, h, "#8e5236", .1, 7000); c.strokeStyle = "rgba(220,210,190,.6)"; c.lineWidth = 10; c.strokeRect(4, 4, w - 8, h - 8); }, false);
  // 01/12 : façades plus réalistes — enduit taché, encadrements, appuis, grilles de fenêtres (Kinshasa), coulures
  const wallTex = (cols, rows) => canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = "#ffffff"; c.fillRect(0, 0, w, h);
    for (let k = 0; k < 2600; k++) { c.fillStyle = `rgba(${Math.random() < .5 ? "255,255,255" : "60,45,35"},${Math.random() * .07})`; c.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 3, 1 + Math.random() * 3); }
    c.fillStyle = "rgba(0,0,0,.08)"; c.fillRect(0, 0, w, 7);                 // corniche (ombre sous la dalle)
    c.fillStyle = "rgba(255,255,255,.35)"; c.fillRect(0, 7, w, 2);
    c.fillStyle = "rgba(70,50,35,.10)"; c.fillRect(0, h - 10, w, 10);        // bas de mur plus sale
    const cw = w / cols, rh = h / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = i * cw + cw * .24, y = j * rh + rh * .26, ww = cw * .52, hh = rh * .46;
      for (let k = 0; k < 7; k++) { c.fillStyle = `rgba(80,60,45,${.05 + Math.random() * .05})`; c.fillRect(x + Math.random() * ww, y + hh + 6, 2 + Math.random() * 3, 10 + Math.random() * 40); }   // coulures sous l'appui
      c.fillStyle = "rgba(255,255,255,.9)"; c.fillRect(x - 5, y - 5, ww + 10, hh + 10);   // encadrement
      const g = c.createLinearGradient(x, y, x + ww, y + hh); g.addColorStop(0, "#5d7186"); g.addColorStop(.5, "#2c3644"); g.addColorStop(1, "#3c4a5a");
      c.fillStyle = g; c.fillRect(x, y, ww, hh);                                            // vitre (reflet du ciel)
      c.fillStyle = "rgba(255,255,255,.18)"; c.beginPath(); c.moveTo(x, y + hh * .7); c.lineTo(x + ww * .45, y); c.lineTo(x + ww * .65, y); c.lineTo(x, y + hh); c.fill();
      c.fillStyle = "#2a2a2e"; c.fillRect(x + ww / 2 - 1.5, y, 3, hh);                     // montant
      c.fillStyle = "rgba(25,25,28,.75)"; for (let b = x + 7; b < x + ww; b += 9) c.fillRect(b, y, 2, hh);   // grille de sécurité
      c.fillRect(x, y + hh * .5, ww, 2);
      c.fillStyle = "rgba(0,0,0,.28)"; c.fillRect(x - 7, y + hh + 5, ww + 14, 4);          // ombre de l'appui
      c.fillStyle = "#f2efe9"; c.fillRect(x - 7, y + hh + 1, ww + 14, 5);                  // appui
    }
  });
  const wallEm = (cols, rows, p) => canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = "#000"; c.fillRect(0, 0, w, h); const cw = w / cols, rh = h / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) if (Math.random() < p) { c.fillStyle = Math.random() < .7 ? "#ffcf86" : "#bfe2ff"; c.fillRect(i * cw + cw * .24, j * rh + rh * .26, cw * .52, rh * .46); }
  });
  const towerTex = canvasTex(256, 512, (c, w, h) => {   // mur-rideau : vitrage teinté, allèges, meneaux
    const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, "#a9bccd"); g.addColorStop(.5, "#d3dee8"); g.addColorStop(1, "#9eb1c3"); c.fillStyle = g; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 16) {
      const gl = c.createLinearGradient(0, y, 0, y + 11); gl.addColorStop(0, "rgba(25,40,58,.72)"); gl.addColorStop(1, "rgba(45,65,85,.5)");
      c.fillStyle = gl; c.fillRect(0, y, w, 11);
      c.fillStyle = "rgba(0,0,0,.18)"; c.fillRect(0, y + 11, w, 1);
      for (let x = 0; x < w; x += 32) if (Math.random() < .25) { c.fillStyle = `rgba(230,225,210,${.15 + Math.random() * .25})`; c.fillRect(x + 2, y, 14 + Math.random() * 14, 11); }  // stores baissés
    }
    c.fillStyle = "rgba(235,240,245,.55)"; for (let x = 0; x < w; x += 32) c.fillRect(x, 0, 3, h);
  });
  const towerEm = canvasTex(256, 512, (c, w, h) => { c.fillStyle = "#000"; c.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 16) for (let x = 0; x < w; x += 32) if (Math.random() < .3) { c.fillStyle = Math.random() < .8 ? "#ffd7a0" : "#cfe6ff"; c.fillRect(x + 4, y, 26, 11); } });
  const lotTex2 = canvasTex(128, 128, (c, w, h) => { noise(c, w, h, "#b9a48e", .1, 2500); c.fillStyle = "rgba(0,0,0,.12)"; for (let y = 0; y < h; y += 32) c.fillRect(0, y, w, 2); }, true);
  const asphaltTex = canvasTex(128, 128, (c, w, h) => noise(c, w, h, "#2c2b30", .08, 2500), true);
  const wallTex2 = wallTex(2, 1); wallTex2.wrapS = wallTex2.wrapT = THREE.RepeatWrapping;
  const wallEm2 = wallEm(2, 1, .35); wallEm2.wrapS = wallEm2.wrapT = THREE.RepeatWrapping;
  towerTex.wrapS = towerTex.wrapT = THREE.RepeatWrapping; towerEm.wrapS = towerEm.wrapT = THREE.RepeatWrapping;
  const boardTex = text => canvasTex(512, 160, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, "#1a1020"); g.addColorStop(1, "#3a1410"); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = "#ff5a1f"; c.fillRect(0, h - 14, w, 14);
    c.font = "bold 58px 'Chakra Petch', Impact, sans-serif"; c.fillStyle = "#fff"; c.textAlign = "center"; c.fillText(text[0], w / 2, 78);
    c.font = "600 30px Inter, Arial, sans-serif"; c.fillStyle = "#ffb21f"; c.fillText(text[1], w / 2, 124);
  });

  const WS = W * S, HS = H * S; // taille du monde en mètres
  // ------------------------------------------------------------ Sol (latérite), au sud du fleuve
  earthTex.repeat.set(220, 220);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(WS + 3000, HS + 1500), new THREE.MeshStandardMaterial({ map: earthTex, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(WS / 2, -0.05, (HS + 1500) / 2); ground.receiveShadow = true; scene.add(ground);

  // ------------------------------------------------------------ Routes réelles (rubans) et carrefours
  function ribbon(list, widen, y, vLen) {
    const pos = [], uv = [], idx = [];
    list.forEach(r => {
      const pts = []; for (let i = 0; i < r.p.length; i += 2) pts.push([r.p[i] * S, r.p[i + 1] * S]);
      const hw = (r.w * S + widen) / 2; let acc = 0, base = pos.length / 3;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], c = pts[i];
        let tx = b[0] - a[0], tz = b[1] - a[1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
        let m = 1;
        if (i > 0 && i < pts.length - 1) { const sx = c[0] - a[0], sz = c[1] - a[1], sl = Math.hypot(sx, sz) || 1; m = 1 / Math.max(.5, (-tz * -sz / sl) + (tx * sx / sl)); }
        if (i > 0) acc += Math.hypot(c[0] - pts[i - 1][0], c[1] - pts[i - 1][1]);
        const nx = -tz * hw * m, nz = tx * hw * m;
        pos.push(c[0] + nx, y, c[1] + nz, c[0] - nx, y, c[1] - nz); uv.push(0, acc / vLen, 1, acc / vLen);
        if (i > 0) { const k = base + (i - 1) * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    g.computeVertexNormals(); return g;
  }
  // ---- route moderne : asphalte fin, marquages blancs nets, trottoirs surélevés avec bordures, passages piétons
  const markTex = lanes => canvasTex(256, 512, (c, w, h) => {
    noise(c, w, h, "#232428", .07, 9000);
    c.fillStyle = "rgba(0,0,0,.18)"; [.22, .36, .64, .78].forEach(f => c.fillRect(w * f - 9, 0, 18, h)); // traces de roulement
    c.fillStyle = "rgba(255,255,255,.04)"; for (let k = 0; k < 400; k++) c.fillRect(Math.random() * w, Math.random() * h, 1, 1);
    const W8 = "rgba(244,246,250,.92)";
    c.fillStyle = W8; c.fillRect(7, 0, 5, h); c.fillRect(w - 12, 0, 5, h);   // lignes de rive continues
    if (lanes >= 4) {
      c.fillRect(w / 2 - 7, 0, 4, h); c.fillRect(w / 2 + 3, 0, 4, h);          // double ligne centrale
      c.fillRect(w * .25 - 2, 0, 4, h * .3); c.fillRect(w * .75 - 2, 0, 4, h * .3); // pointillés de voies
    } else c.fillRect(w / 2 - 2, 0, 5, h * .3);                                 // ligne centrale pointillée
  }, true);
  const ROAD4 = markTex(4), ROAD2 = markTex(2);
  [ROAD4, ROAD2].forEach(t => { t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); });
  const nodeAt = new Map(); nodes.forEach(n => nodeAt.set(n.x + "," + n.y, n));
  function polyM(r) { const pts = []; for (let i = 0; i < r.p.length; i += 2) pts.push([r.p[i] * S, r.p[i + 1] * S]); return pts; }
  // raccourcit une polyligne aux carrefours (pour les trottoirs)
  function trim(pts, r) {
    const cut = (arr, n) => { if (!n || n.nb.length < 3) return arr; let left = n.w * S * .55 + 3.5; const out = arr.slice();
      while (out.length > 1 && left > 0) { const a = out[0], b = out[1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L <= left) { out.shift(); left -= L; } else { out[0] = [a[0] + (b[0] - a[0]) * left / L, a[1] + (b[1] - a[1]) * left / L]; left = 0; } }
      return out.length > 1 ? out : []; };
    let o = cut(pts, nodeAt.get(r.p[0] + "," + r.p[1])); if (!o.length) return o;
    o = cut(o.reverse(), nodeAt.get(r.p[r.p.length - 2] + "," + r.p[r.p.length - 1])); return o.reverse();
  }
  // bande parallèle à la polyligne : décalages o0/o1 (m) et hauteurs y0/y1
  // pr : décalage (m) d'un point de contrôle ; si ce point tombe sur une autre chaussée
  // (voies parallèles, bretelles), le tronçon de trottoir n'est pas posé.
  function strip(pos, idx, pts, o0, o1, y0, y1, pr) {
    if (pts.length < 2) return; const base = pos.length / 3, ok = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], c = pts[i];
      let tx = b[0] - a[0], tz = b[1] - a[1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      pos.push(c[0] - tz * o0, y0, c[1] + tx * o0, c[0] - tz * o1, y1, c[1] + tx * o1);
      ok.push(groundAt((c[0] - tz * pr) / S, (c[1] + tx * pr) / S) !== 1);
      if (i > 0 && ok[i] && ok[i - 1]) { const k = base + (i - 1) * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
    }
  }
  function geo(pos, idx) { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g; }
  {
    // chaussées
    [[ROADS.filter(r => r.w >= 150), ROAD4, 2], [ROADS.filter(r => r.w < 150), ROAD2, 1]].forEach(([list, tex, k]) => {
      const m = new THREE.Mesh(ribbon(list, 0, .04 + k * .006, 12), new THREE.MeshStandardMaterial({ map: tex, roughness: .6, metalness: .05, polygonOffset: true, polygonOffsetFactor: -1 - k, polygonOffsetUnits: -1 - k }));
      m.receiveShadow = true; scene.add(m);
    });
    // trottoirs (dessus en dalles) et bordures (faces verticales), coupés aux carrefours
    const tp = [], ti = [], cp = [], ci = [];
    ROADS.forEach(r => {
      const pts = trim(polyM(r), r), hw = r.w * S / 2, sw = r.w >= 150 ? 4 : 3;
      for (const sd of [1, -1]) { const pr = sd * (hw + sw * .8); strip(tp, ti, pts, sd * hw, sd * (hw + sw), .16, .16, pr); strip(cp, ci, pts, sd * hw, sd * hw, .02, .16, pr); }
    });
    const top = new THREE.Mesh(geo(tp, ti), new THREE.MeshStandardMaterial({ color: "#c9c3ba", roughness: .9, side: THREE.DoubleSide }));
    top.receiveShadow = true; scene.add(top);
    scene.add(new THREE.Mesh(geo(cp, ci), new THREE.MeshStandardMaterial({ color: "#e9e6e0", roughness: .7, side: THREE.DoubleSide })));
    // carrefours : asphalte propre + passages piétons sur chaque branche
    const xs = nodes.filter(n => n.nb.length >= 3);
    const disc = new THREE.CircleGeometry(1, 24); disc.rotateX(-Math.PI / 2);
    const im = new THREE.InstancedMesh(disc, new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: .6, polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -12 }), xs.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    xs.forEach((n, i) => { const r = n.w * S * .55; m4.makeScale(r, 1, r).setPosition(n.x * S, .09, n.y * S); im.setMatrixAt(i, m4); });
    im.receiveShadow = true; scene.add(im);
    const zebraTex = canvasTex(64, 256, (c, w, h) => { c.fillStyle = "#26272b"; c.fillRect(0, 0, w, h); c.fillStyle = "rgba(244,246,250,.95)"; for (let y = 0; y < h; y += 32) c.fillRect(0, y + 4, w, 16); }, true);
    const zg = new THREE.PlaneGeometry(3, 1); zg.rotateX(-Math.PI / 2);
    const zebras = []; xs.forEach(n => n.nb.forEach(id => { const o = nodes[id], L = Math.hypot(o.x - n.x, o.y - n.y); if (L > n.w * .7 + 60) zebras.push({ n, ux: (o.x - n.x) / L, uy: (o.y - n.y) / L }); }));
    const zm = new THREE.InstancedMesh(zg, new THREE.MeshStandardMaterial({ map: zebraTex, roughness: .6, polygonOffset: true, polygonOffsetFactor: -14, polygonOffsetUnits: -14 }), Math.max(1, zebras.length));
    zebraTex.repeat.set(1, 2);
    zebras.forEach((z, i) => { const d = z.n.w * S * .55 + 2; ps.set((z.n.x + z.ux * d / S) * S, .1, (z.n.y + z.uy * d / S) * S); q.setFromAxisAngle(Y, -Math.atan2(z.uy, z.ux)); sc.set(1, 1, z.n.w * S * .92); m4.compose(ps, q, sc); zm.setMatrixAt(i, m4); });
    zm.count = zebras.length; zm.receiveShadow = true; scene.add(zm);
  }

  // ------------------------------------------------------------ Bâtiments réels (empreintes extrudées), regroupés par tuiles
  const PAINT = ["#e9c46a", "#f4a261", "#e76f51", "#2a9d8f", "#8ab17d", "#e5989b", "#ffd166", "#06d6a0", "#73a5c6", "#f1faee", "#cdb4db", "#d4a373"];
  const ROOF = ["#7c4a32", "#8a8580", "#6b3e2a", "#9a6a4a", "#5d5a55"];
  const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, .5, 0);
  const towers = [], boards = [], palms = [], BLDM = [];
  {
    const TILE = 400, tiles = new Map(), col = new THREE.Color();
    const T = (tw, key) => { let t = tiles.get(key); if (!t) tiles.set(key, t = { tower: { p: [], n: [], u: [], c: [] }, house: { p: [], n: [], u: [], c: [] } }); return tw ? t.tower : t.house; };
    MAP.buildings.forEach(b => {
      if (b[0] < 0) return; // repère dessiné à part
      const h = b[0] / 10, tw = h > 20, pts = [];
      for (let i = 1; i < b.length; i += 2) pts.push([b[i] * S, b[i + 1] * S]);
      let area = 0, cx = 0, cz = 0, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      pts.forEach((q, i) => { const r = pts[(i + 1) % pts.length]; area += q[0] * r[1] - r[0] * q[1]; cx += q[0]; cz += q[1]; x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); });
      cx /= pts.length; cz /= pts.length;
      const sgn = area > 0 ? 1 : -1, G = T(tw, ((cx / TILE) | 0) + "_" + ((cz / TILE) | 0));
      col.set(tw ? pick(["#c9d4de", "#b7c3cf", "#d8dee6", "#a9b8c6"]) : pick(PAINT));
      const uw = tw ? 24 : 6, vh = tw ? 112 : 3.2;
      let acc = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], c = pts[(i + 1) % pts.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < .01) continue;
        const nx = (c[1] - a[1]) / L * sgn, nz = (a[0] - c[0]) / L * sgn; // normale extérieure
        const u0 = acc / uw, u1 = (acc + L) / uw; acc += L; const V = h / vh;
        if (sgn < 0) { G.p.push(a[0], 0, a[1], c[0], 0, c[1], c[0], h, c[1], a[0], 0, a[1], c[0], h, c[1], a[0], h, a[1]); G.u.push(u0, 0, u1, 0, u1, V, u0, 0, u1, V, u0, V); }
        else { G.p.push(c[0], 0, c[1], a[0], 0, a[1], a[0], h, a[1], c[0], 0, c[1], a[0], h, a[1], c[0], h, c[1]); G.u.push(u1, 0, u0, 0, u0, V, u1, 0, u0, V, u1, V); }
        for (let k = 0; k < 6; k++) { G.n.push(nx, 0, nz); G.c.push(col.r, col.g, col.b); }
      }
      // toit
      col.set(tw ? "#4a4f5a" : pick(ROOF));
      const tri = THREE.ShapeUtils.triangulateShape(pts.map(q => new THREE.Vector2(q[0], q[1])), []);
      tri.forEach(t => {
        const [i, j, k] = t, A = pts[i], Bq = pts[j], Cq = pts[k];
        const up = (Bq[1] - A[1]) * (Cq[0] - A[0]) - (Bq[0] - A[0]) * (Cq[1] - A[1]); // composante y du produit vectoriel
        (up > 0 ? [i, j, k] : [i, k, j]).forEach(q => { G.p.push(pts[q][0], h, pts[q][1]); G.n.push(0, 1, 0); G.u.push(.02, .02); G.c.push(col.r, col.g, col.b); });
      });
      if (tw) towers.push({ x: cx, z: cz, h, w: x1 - x0, d: z1 - z0 });
    });
    const hMat = new THREE.MeshStandardMaterial({ map: wallTex2, emissiveMap: wallEm2, emissive: new THREE.Color("#ffffff"), emissiveIntensity: .9, roughness: .9, vertexColors: true });
    const tMat = new THREE.MeshStandardMaterial({ map: towerTex, emissiveMap: towerEm, emissive: new THREE.Color("#ffffff"), emissiveIntensity: .8, roughness: .25, metalness: .55, vertexColors: true });
    // occlusion au pied des murs (les façades « se posent » sur le trottoir) + léger dégradé vers le haut
    const groundAO = m => { m.onBeforeCompile = sh => {
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying float vBH;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvBH = position.y;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vBH;").replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb *= mix(.55, 1.0, smoothstep(0.0, 2.6, vBH)) * mix(1.0, 1.06, smoothstep(6.0, 40.0, vBH));");
    }; m.customProgramCacheKey = () => "groundAO"; };
    if (!window.ZBOSS_NOAO) { groundAO(hMat); groundAO(tMat); }
    BLDM.push([hMat, .9], [tMat, .8]);
    tiles.forEach(t => [[t.house, hMat], [t.tower, tMat]].forEach(([d, mat]) => {
      if (!d.p.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(d.p, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(d.n, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(d.u, 2)); g.setAttribute("color", new THREE.Float32BufferAttribute(d.c, 3));
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, mat); m.castShadow = true; m.receiveShadow = true; scene.add(m);
    }));
  }
  // antenne sur la plus haute tour + panneaux sur quelques tours proches du boulevard
  { const t = towers.reduce((a, b) => b.h > a.h ? b : a, towers[0]); if (t) { const m = new THREE.Mesh(new THREE.CylinderGeometry(.3, .5, 18, 6), new THREE.MeshStandardMaterial({ color: "#ddd" })); m.position.set(t.x, t.h + 9, t.z); scene.add(m); const l = new THREE.Mesh(new THREE.SphereGeometry(.8), new THREE.MeshBasicMaterial({ color: "#ff3030" })); l.position.set(t.x, t.h + 18.5, t.z); scene.add(l); } }
  {
    const st = MAP.start, near = towers.filter(t => t.h > 30).sort((a, b) => Math.hypot(a.x - st.x * S, a.z - st.y * S) - Math.hypot(b.x - st.x * S, b.z - st.y * S)).slice(0, 10);
    near.forEach(t => boards.push({ x: t.x, z: t.z, y: t.h + .2, w: Math.min(16, Math.max(t.w, t.d) * .8), ry: t.w > t.d ? 0 : Math.PI / 2, top: true, text: pick([["NAÎTRE À KINSHASA", "La vie réelle, en jeu"], ["BÊTA OUVERTE", "Inscris-toi sur le site"], ["TA MARQUE ICI", "Espace partenaire"], ["KIN LA BELLE", "Roule prudemment"]]) }));
  }
  boards.forEach(b => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(b.w, b.w * .31), new THREE.MeshBasicMaterial({ map: boardTex(b.text), side: THREE.DoubleSide }));
    m.position.set(b.x, b.y + (b.top ? b.w * .2 + 1 : 0), b.z); m.rotation.y = b.ry; scene.add(m);
    if (b.top) { const pole = new THREE.Mesh(new THREE.BoxGeometry(.2, 1.2, .2), new THREE.MeshStandardMaterial({ color: "#333" })); pole.position.set(b.x, b.y + .6, b.z); scene.add(pole); }
  });
  // ------------------------------------------------------------ Enseignes des vrais commerces de Kinshasa (noms inventés)
  // Une enseigne lumineuse sur la façade côté rue. Construites par quartiers (carrés de 300 m) autour de la caméra,
  // libérées quand on s'éloigne : quelques centaines d'enseignes sans exploser la mémoire du téléphone.
  const SIGN_COL = { resto: "#ff8a3d", club: "#d946ef", eglise: "#60a5fa", magasin: "#f472b6", phones: "#22d3ee", alim: "#4ade80", hopital: "#f87171", office: "#fbbf24", openspace: "#a3a3a3" };
  const SIGNS = { cells: new Map(), byCell: new Map(), t: 0, n: 0 };
  {
    const SC = 300;
    MAP.buildings.forEach(b => { const l = b.lieu; if (!l || b[0] < 0) return; const k = ((l[5] * S / SC) | 0) + "_" + ((l[6] * S / SC) | 0); let a = SIGNS.byCell.get(k); if (!a) SIGNS.byCell.set(k, a = []); a.push({ l, h: b[0] / 10 }); });
    SIGNS.SC = SC;
  }
  function signCell(list) {
    const SW = 512, SH = 112, cv = document.createElement("canvas"); cv.width = SW; cv.height = SH * list.length; const c = cv.getContext("2d");
    list.forEach(({ l }, i) => {
      const y = i * SH, col = SIGN_COL[l[1]] || "#ff8a3d";
      c.fillStyle = "#111318"; c.fillRect(0, y, SW, SH);
      c.fillStyle = col; c.fillRect(0, y, 14, SH); c.fillRect(0, y + SH - 6, SW, 6);
      c.font = "60px sans-serif"; c.textBaseline = "middle"; c.textAlign = "center"; c.fillStyle = "#fff"; c.fillText(l[2], 62, y + SH / 2 - 2);
      c.textAlign = "left"; let fs = 44; c.font = `800 ${fs}px sans-serif`; while (c.measureText(l[3]).width > SW - 120 && fs > 22) { fs -= 2; c.font = `800 ${fs}px sans-serif`; }
      c.fillStyle = "#fff"; c.fillText(l[3], 104, y + SH * .38);
      c.font = "500 24px sans-serif"; c.fillStyle = col; c.fillText(l[4].toUpperCase(), 106, y + SH * .76);
    });
    const tex = new THREE.CanvasTexture(cv); tex.encoding = THREE.sRGBEncoding; tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter; tex.anisotropy = 4;
    const P = [], U = [], I = [];
    list.forEach(({ l, h }, i) => {
      const [, , , , , fx, fy, an, fl] = l, nx = Math.cos(an), nz = Math.sin(an), tx = -nz, tz = nx;
      const w = Math.max(3, Math.min(fl * S * .7, 8)), hh = w * SH / SW, cy = Math.max(2.2, Math.min(h - hh / 2 - .3, 3.6));
      const x = fx * S + nx * .12, z = fy * S + nz * .12, v0 = 1 - (i + 1) / list.length, v1 = 1 - i / list.length, n0 = P.length / 3;
      // face visible depuis la rue (même sens que la normale extérieure)
      [[-1, -1, 0, v0], [1, -1, 1, v0], [1, 1, 1, v1], [-1, 1, 0, v1]].forEach(([a, b2, u, v]) => { P.push(x - tx * a * w / 2, cy + b2 * hh / 2, z - tz * a * w / 2); U.push(u, v); });
      I.push(n0, n0 + 1, n0 + 2, n0, n0 + 2, n0 + 3);
    });
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })); scene.add(m); return m;
  }
  function updateSigns(cx, cz) {
    const SC = SIGNS.SC, gx = (cx / SC) | 0, gz = (cz / SC) | 0;
    for (let i = gx - 1; i <= gx + 1; i++) for (let j = gz - 1; j <= gz + 1; j++) { const k = i + "_" + j, L = SIGNS.byCell.get(k); if (L && !SIGNS.cells.has(k)) SIGNS.cells.set(k, signCell(L)); }
    SIGNS.cells.forEach((m, k) => { const [i, j] = k.split("_").map(Number); if (Math.abs(i - gx) > 2 || Math.abs(j - gz) > 2) { scene.remove(m); m.geometry.dispose(); m.material.map.dispose(); m.material.dispose(); SIGNS.cells.delete(k); } });
  }
  function instanced(list, geo, mat, fn, shadow) {
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length)), m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
    im.count = list.length;
    list.forEach((o, i) => { const r = fn(o, p, s, c); m.compose(p, r || q, s); im.setMatrixAt(i, m); if (o.c !== undefined) im.setColorAt(i, c); });
    im.castShadow = !!shadow; im.receiveShadow = true; scene.add(im); return im;
  }

  // ------------------------------------------------------------ Palmiers (boulevard du 30 Juin et bords de route) et lampadaires
  const lamps = [], lampHeadMat = new THREE.MeshBasicMaterial({ color: "#f2f6ff" });
  ROADS.forEach(r => {
    const blvd = r.name === "Boulevard du 30 Juin", big = r.cls === "primary" || r.cls === "secondary" || r.cls === "trunk";
    if (!blvd && !big && rnd() > .25) return;
    const step = blvd ? 14 : big ? 34 : 45;
    for (let i = 2; i < r.p.length; i += 2) {
      const ax = r.p[i - 2], ay = r.p[i - 1], bx = r.p[i], by = r.p[i + 1], L = Math.hypot(bx - ax, by - ay) * S, nx = -(by - ay) / (L / S), ny = (bx - ax) / (L / S);
      for (let d = step / 2; d < L; d += step) {
        const t = d / L, x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
        for (const sd of [1, -1]) {
          const ox = x + nx * (r.w / 2 + 22) * sd, oy = y + ny * (r.w / 2 + 22) * sd;
          if (groundAt(ox, oy) !== 0 || (WORLD.SHOPS || []).some(o => WORLD.SHOPS.inShop(o, ox, oy, 120))) continue;
          // chaque tronc et chaque mât est aussi un obstacle : on ne passe pas au travers
          if (blvd || (!big && rnd() < .5)) { palms.push({ x: ox * S, z: oy * S, h: 8 + rnd() * 4 }); if (WORLD.addObst) WORLD.addObst({ x: ox, y: oy, r: 3 }); }
          else if (sd === 1 || r.w >= 150) { lamps.push({ x: ox * S, z: oy * S, a: Math.atan2(-ny * sd, -nx * sd) }); if (WORLD.addObst) WORLD.addObst({ x: ox, y: oy, r: 2 }); }
        }
      }
    }
  });
  {
    const trunk = new THREE.CylinderGeometry(.16, .28, 1, 6); trunk.translate(0, .5, 0);
    instanced(palms, trunk, new THREE.MeshStandardMaterial({ color: "#7a5a3a", roughness: 1 }), (o, p, s) => { p.set(o.x, 0, o.z); s.set(1, o.h, 1); }, true);
    const pos = [];
    for (let k = 0; k < 7; k++) {
      const a = k / 7 * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), L = 3.6;
      const pts = [[0, 0, 0], [ca * L * .55 - sa * .5, .5, sa * L * .55 + ca * .5], [ca * L, -1.2, sa * L], [ca * L * .55 + sa * .5, .5, sa * L * .55 - ca * .5]];
      pos.push(...pts[0], ...pts[1], ...pts[2], ...pts[0], ...pts[2], ...pts[3]);
    }
    const crown = new THREE.BufferGeometry(); crown.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); crown.computeVertexNormals();
    instanced(palms, crown, new THREE.MeshStandardMaterial({ color: "#2f6b33", side: THREE.DoubleSide, roughness: .9 }), (o, p, s) => { p.set(o.x, o.h, o.z); s.set(1, 1, 1); return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.28); }, true);
    // lampadaires LED modernes : mât fin, crosse vers la chaussée, tête plate lumineuse
    const Yax = new THREE.Vector3(0, 1, 0), rot = o => new THREE.Quaternion().setFromAxisAngle(Yax, -o.a);
    const pole = new THREE.CylinderGeometry(.07, .11, 9, 8); pole.translate(0, 4.5, 0);
    instanced(lamps, pole, new THREE.MeshStandardMaterial({ color: "#4a4e57", metalness: .6, roughness: .4 }), (o, p, s) => { p.set(o.x, 0, o.z); s.set(1, 1, 1); });
    const arm = new THREE.BoxGeometry(2.2, .1, .1); arm.translate(1.1, 9, 0);
    instanced(lamps, arm, new THREE.MeshStandardMaterial({ color: "#4a4e57", metalness: .6, roughness: .4 }), (o, p, s) => { p.set(o.x, 0, o.z); s.set(1, 1, 1); return rot(o); });
    const head = new THREE.BoxGeometry(.9, .08, .32); head.translate(2.3, 8.96, 0);
    instanced(lamps, head, lampHeadMat, (o, p, s) => { p.set(o.x, 0, o.z); s.set(1, 1, 1); return rot(o); });
  }
  // éclairage de nuit : quelques vraies lumières sur les lampadaires les plus proches
  const lampLights = []; for (let i = 0; i < (MOBILE ? 3 : 6); i++) { const L = new THREE.PointLight("#ffd9a0", 0, 26, 1.6); scene.add(L); lampLights.push(L); }
  const lampByCell = new Map(); lamps.forEach(o => { const k = Math.floor(o.x / 40) + "," + Math.floor(o.z / 40); if (!lampByCell.has(k)) lampByCell.set(k, []); lampByCell.get(k).push(o); });
  // jour et nuit selon l'heure du jeu
  const C_DAY = { hemiS: new THREE.Color("#ffd0b0"), hemiG: new THREE.Color("#5a3a2a"), sun: new THREE.Color("#ffbe8a"), fog: FOG.clone() };
  const C_NIGHT = { hemiS: new THREE.Color("#5a6a9a"), hemiG: new THREE.Color("#141018"), fog: new THREE.Color("#121826") };
  const C_NOON = new THREE.Color("#fff4e6"), tmpC = new THREE.Color();
  const C_GOLD = new THREE.Color("#ff9a4a"), C_GOLD_FOG = new THREE.Color("#e39a6a"), C_HAZE = new THREE.Color("#a9b9c9");
  let dayF = 1;
  function setDay(h, cx, cz) {
    if (h === undefined) return;
    const el = Math.sin((h - 6) / 12 * Math.PI);          // hauteur du soleil (-1 la nuit, 1 à midi)
    dayF = Math.max(0, Math.min(1, (el + .12) / .4));   // 0 la nuit, 1 le jour, crépuscule entre les deux
    const noon = Math.max(0, el), gold = Math.max(0, 1 - Math.abs(el - .12) / .3) * dayF;   // heure dorée : soleil bas
    const az = (h - 6) / 12 * Math.PI;
    sunDir.set(-Math.cos(az), Math.max(-.3, el), -.45).normalize();
    hemi.color.copy(C_NIGHT.hemiS).lerp(C_DAY.hemiS, dayF); hemi.groundColor.copy(C_NIGHT.hemiG).lerp(C_DAY.hemiG, dayF);
    hemi.intensity = (.32 + .43 * dayF) * (envRT ? .6 : 1);   // le reflet du ciel éclaire déjà une partie
    sunLight.intensity = 1.6 * dayF; sunLight.color.copy(C_DAY.sun).lerp(C_NOON, noon * .8).lerp(C_GOLD, gold * .6);
    sunLight.position.set(cx + sunDir.x * 200, Math.max(25, sunDir.y * 200), cz + sunDir.z * 200); sunLight.target.position.set(cx, 0, cz);
    // brume de l'horizon : orangée au lever et au coucher, bleutée à midi, nuit profonde
    scene.fog.color.copy(C_NIGHT.fog).lerp(C_DAY.fog, dayF).lerp(C_HAZE, noon * .3).lerp(C_GOLD_FOG, gold * .5);
    scene.fog.density = .0042 - .0012 * noon;
    if (physSky) {
      physSky.material.uniforms.sunPosition.value.copy(sunDir).multiplyScalar(1000);
      physSky.visible = dayF > .12; if (skyMesh) skyMesh.visible = !physSky.visible;
      if (envScene && (Math.abs(h - envH) > .25 || !envRT) && performance.now() - envAt > 1500) {
        envH = h; envAt = performance.now();
        const gU = physSky.material.uniforms.skyGain, g0 = gU.value; gU.value = ENV_GAIN;   // reflets plus doux que le ciel visible
        const old = envRT; envRT = pmrem.fromScene(envScene, 0, .1, 2000); gU.value = g0; scene.environment = envRT.texture; if (old) old.dispose();
      }
      if (envRT) scene.environment = dayF > .12 ? envRT.texture : null;
    }
    if (skyMesh) skyMesh.material.color.setRGB(.1 + .9 * dayF, .12 + .88 * dayF, .22 + .78 * dayF);
    if (sunDisc) { sunDisc.visible = !physSky && dayF > .05; sunDisc.position.set(-Math.cos(az) * 1100, 60 + 900 * noon, -700); sunDisc.lookAt(0, 0, 0); }
    stars.material.opacity = Math.max(0, 1 - dayF * 2.5) * .9;
    renderer.toneMappingExposure = .95 + .1 * dayF - .17 * noon;   // midi : on évite les murs blancs « brûlés »
    if (bloom) { bloom.strength = .12 + .55 * (1 - dayF); bloom.threshold = .98 - .2 * (1 - dayF); }
    for (const [m, k] of BLDM) m.emissiveIntensity = k * (.06 + .94 * Math.min(1, (1 - dayF) * 1.4));   // fenêtres allumées surtout le soir
    if (grade) { const u = grade.uniforms; u.warm.value = .02 + .04 * dayF; u.vig.value = .26 + .04 * (1 - dayF); u.lift.value = .012 + .025 * (1 - dayF); u.sat.value = 1.14 - .08 * (1 - dayF); }
    const night = 1 - dayF;
    lampHeadMat.color.copy(tmpC.set("#9aa0aa")).lerp(new THREE.Color("#fff2c8"), night);
    // allume les lampadaires proches de la caméra
    if (night > .2) {
      const near = []; const kx = Math.floor(cx / 40), kz = Math.floor(cz / 40);
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) { const L = lampByCell.get((kx + i) + "," + (kz + j)); if (L) near.push(...L); }
      near.sort((a, b) => (a.x - cx) ** 2 + (a.z - cz) ** 2 - ((b.x - cx) ** 2 + (b.z - cz) ** 2));
      lampLights.forEach((L, i) => { const o = near[i]; if (!o) { L.intensity = 0; return; } L.intensity = 1.6 * night; L.position.set(o.x + Math.cos(o.a) * 2.2, 8.4, o.z + Math.sin(o.a) * 2.2); });
    } else lampLights.forEach(L => { L.intensity = 0; });
  }

  const FILL_TILES = [];
  function fillCull() { const x = camera.position.x, z = camera.position.z; FILL_TILES.forEach(t => { const v = Math.abs(t.x - x) < 1300 && Math.abs(t.z - z) < 1300; if (t.ims[0].visible !== v) t.ims.forEach(m => { m.visible = v; }); }); }
  // ------------------------------------------------------------ Quartiers de remplissage (maisons basses, hors carte détaillée)
  if (WORLD.FILL && WORLD.FILL.length) {
    const fm = new THREE.MeshStandardMaterial({ map: wallTex(3, 2), roughness: .9 });
    // par tuiles de 1 km : seules les tuiles proches de la caméra sont dessinées (le brouillard cache le reste), léger sur téléphone
    const tiles = new Map(), rm = new THREE.MeshStandardMaterial({ roughness: .6, metalness: .4 }), roofGeo = new THREE.BoxGeometry(1, .3, 1);
    WORLD.FILL.forEach(o => { const k = Math.floor(o.x * S / 1000) + "_" + Math.floor(o.y * S / 1000); let t = tiles.get(k); if (!t) tiles.set(k, t = []); t.push(o); });
    tiles.forEach((list, k) => {
      const [i, j] = k.split("_").map(Number);
      const a1 = instanced(list, box, fm, (o, p, s, c) => { p.set(o.x * S, 0, o.y * S); s.set(o.w * S, o.h * S, o.d * S); c.set(PAINT[o.c]); });
      const a2 = instanced(list, roofGeo, rm, (o, p, s, c) => { p.set(o.x * S, o.h * S + .15, o.y * S); s.set(o.w * S + .5, 1, o.d * S + .5); c.set(ROOF[o.c % ROOF.length]); });
      a1.frustumCulled = a2.frustumCulled = false; FILL_TILES.push({ x: (i + .5) * 1000, z: (j + .5) * 1000, ims: [a1, a2] });
    });
  }
  // ------------------------------------------------------------ Repère : la tour de l'Échangeur (Limete)
  (MAP.landmarks || []).forEach(L => {
    if (L.type !== "echangeur") return;
    const g = new THREE.Group(), H = L.h / 10, con = new THREE.MeshStandardMaterial({ color: "#ddd6cb", roughness: .8 });
    const plaza = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 8, .4, 24), new THREE.MeshStandardMaterial({ color: "#bdb5a8", roughness: .9 })); plaza.position.y = .2; g.add(plaza);
    for (const [px, pz] of [[2.6, 2.6], [-2.6, 2.6], [2.6, -2.6], [-2.6, -2.6]]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(1.4, H, 1.4), con); pil.position.set(px, H / 2, pz); pil.castShadow = true; g.add(pil);
    }
    for (let y = 18; y < H - 10; y += 18) { const ring = new THREE.Mesh(new THREE.BoxGeometry(6.8, .8, 6.8), con); ring.position.y = y; g.add(ring); }
    const cab = new THREE.Mesh(new THREE.BoxGeometry(8, 5, 8), con); cab.position.y = H + 1; cab.castShadow = true; g.add(cab);
    const win = new THREE.Mesh(new THREE.BoxGeometry(8.1, 1.6, 8.1), new THREE.MeshStandardMaterial({ color: "#1a2a3a", metalness: .8, roughness: .15 })); win.position.y = H + 1.4; g.add(win);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(.15, .3, 14, 6), con); ant.position.y = H + 10.5; g.add(ant);
    const red = new THREE.Mesh(new THREE.SphereGeometry(.6, 8, 6), new THREE.MeshBasicMaterial({ color: "#ff2020" })); red.position.y = H + 17.8; g.add(red);
    g.position.set(L.x * S, 0, L.y * S); scene.add(g);
  });

  // ------------------------------------------------------------ Concessions « Zboss Motors » (showrooms où l'on entre à pied)
  const SHOPS = window.TWOLIFE_WALK ? [] : (WORLD.SHOPS || []), shopCars = [];   // visite de la ville : pas de concessions
  const shopLight = new THREE.PointLight("#fff4e6", 0, 46, 1.6); scene.add(shopLight);
  if (SHOPS.length) {
    const SW = WORLD.SHOP_W * S, SD = WORLD.SHOP_D * S, DOOR = WORLD.SHOP_DOOR * S, HT = 7;
    const tileTex = canvasTex(256, 256, (c, w, h) => { c.fillStyle = "#e9e7e3"; c.fillRect(0, 0, w, h); c.fillStyle = "#dcd9d3"; c.fillRect(0, 0, w / 2, h / 2); c.fillRect(w / 2, h / 2, w / 2, h / 2); c.strokeStyle = "rgba(0,0,0,.12)"; c.lineWidth = 2; c.strokeRect(0, 0, w, h); c.beginPath(); c.moveTo(w / 2, 0); c.lineTo(w / 2, h); c.moveTo(0, h / 2); c.lineTo(w, h / 2); c.stroke(); }, true);
    tileTex.repeat.set(SW / 2.4, SD / 2.4);
    const floorM = new THREE.MeshStandardMaterial({ map: tileTex, roughness: .12, metalness: .05, envMapIntensity: 1 });
    const darkM = new THREE.MeshStandardMaterial({ color: "#16181e", roughness: .45, metalness: .5 });
    const wallM = new THREE.MeshStandardMaterial({ color: "#2a2d35", roughness: .7 });
    const whiteM = new THREE.MeshStandardMaterial({ color: "#f2f1ee", roughness: .6 });
    const glassM = new THREE.MeshStandardMaterial({ color: "#a9c7dc", roughness: .05, metalness: .6, transparent: true, opacity: .28, depthWrite: false, side: THREE.DoubleSide });
    const ledM = new THREE.MeshBasicMaterial({ color: "#fff6e8" }), orangeM = new THREE.MeshBasicMaterial({ color: "#ff5a1f" });
    const signTex = (w, h, big) => canvasTex(w, h, (c, W_, H_) => { c.fillStyle = "#0d0f14"; c.fillRect(0, 0, W_, H_); c.fillStyle = "#ff5a1f"; c.font = `900 ${H_ * .5}px sans-serif`; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("KIN", W_ / 2, H_ * (big ? .36 : .5)); if (big) { c.fillStyle = "#fff"; c.font = `700 ${H_ * .2}px sans-serif`; c.fillText("M O T O R S", W_ / 2, H_ * .76); } });
    const sign = new THREE.MeshBasicMaterial({ map: signTex(1024, 256, true) });
    const box = (g, w, h, d, x, y, z, m, sh) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); if (sh) o.castShadow = o.receiveShadow = true; g.add(o); return o; };
    SHOPS.forEach(o => {
      const g = new THREE.Group(); g.position.set(o.x * S, 0, o.y * S); g.rotation.y = -o.a;
      // parvis et sol carrelé
      box(g, SW + 6, .12, SD + 8, 0, .06, -1, whiteM).receiveShadow = true;
      const fl = new THREE.Mesh(new THREE.PlaneGeometry(SW, SD), floorM); fl.rotation.x = -Math.PI / 2; fl.position.y = .13; fl.receiveShadow = true; g.add(fl);
      // murs : fond plein, côtés vitrés, façade vitrée avec grande porte
      box(g, SW, HT, .4, 0, HT / 2, SD / 2, wallM, true);
      [-1, 1].forEach(k => { box(g, .3, HT, SD, k * SW / 2, HT / 2, 0, glassM); for (let z = -SD / 2; z <= SD / 2 + .01; z += SD / 4) box(g, .25, HT, .25, k * SW / 2, HT / 2, z, darkM); });
      const seg = (SW / 2 - DOOR);
      [-1, 1].forEach(k => { box(g, seg, HT, .2, k * (DOOR + seg / 2), HT / 2, -SD / 2, glassM); for (let x = DOOR; x <= SW / 2 + .01; x += seg / 3) box(g, .22, HT, .3, k * x, HT / 2, -SD / 2, darkM); });
      box(g, DOOR * 2, 1.4, .4, 0, HT - .7, -SD / 2, darkM);
      // toit, bandeau d'enseigne, éclairage LED au plafond
      box(g, SW + 1.2, .6, SD + 2, 0, HT + .3, -.5, darkM, true);
      const sg = new THREE.Mesh(new THREE.PlaneGeometry(14, 3.5), sign); sg.position.set(0, HT + .2, -SD / 2 - 1.55); sg.rotation.y = Math.PI; g.add(sg);
      const sgb = sg.clone(); sgb.position.set(0, HT - 2.2, SD / 2 - .25); sgb.rotation.y = Math.PI; sgb.scale.set(1.2, 1.2, 1); g.add(sgb);
      const sgf = sg.clone(); sgf.rotation.y = 0; sgf.position.set(0, HT + .2, -SD / 2 - 1.52); g.add(sgf);
      for (let x = -SW / 2 + 4; x < SW / 2 - 2; x += 6) box(g, 4, .06, .5, x + 1, HT - .05, 0, ledM), box(g, 4, .06, .5, x + 1, HT - .05, -SD / 3, ledM), box(g, 4, .06, .5, x + 1, HT - .05, SD / 3, ledM);
      // comptoir d'accueil
      box(g, 6, 1.1, 1.4, 0, .68, SD / 2 - 3.2, whiteM, true); box(g, 6.2, .08, 1.6, 0, 1.26, SD / 2 - 3.2, darkM);
      box(g, 6, .06, .06, 0, 1.1, SD / 2 - 3.95, orangeM);
      // podiums et voitures exposées
      (o.slots || []).forEach((sl, i) => {
        const pd = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.9, .22, 40), darkM); pd.position.set(sl.u * S, .24, sl.v * S); pd.receiveShadow = true; g.add(pd);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(2.85, .035, 6, 48), orangeM); ring.rotation.x = Math.PI / 2; ring.position.set(sl.u * S, .36, sl.v * S); g.add(ring);
        shopCars.push({ shop: o, sl, i, g, m: null, ver: -1 });
      });
      // totem extérieur
      const tot = new THREE.Group(); tot.position.set(SW / 2 + 2, 0, -SD / 2 - 4); g.add(tot);
      box(tot, 1.4, 10, .8, 0, 5, 0, darkM, true);
      const ts = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 4.8), new THREE.MeshBasicMaterial({ map: canvasTex(128, 512, (c, W_, H_) => { c.fillStyle = "#0d0f14"; c.fillRect(0, 0, W_, H_); c.fillStyle = "#ff5a1f"; c.font = "900 86px sans-serif"; c.textAlign = "center"; "2LIFE".split("").forEach((ch, k) => c.fillText(ch, W_ / 2, 96 + k * 92)); }) }));
      ts.position.set(0, 6.6, -.41); ts.rotation.y = Math.PI; tot.add(ts); const ts2 = ts.clone(); ts2.position.z = .41; ts2.rotation.y = 0; tot.add(ts2);
      scene.add(g); o.g3 = g;
    });
  }
  function updateShops(G) {
    const C3 = window.ZBOSS_CARS3D; if (!C3) return;
    const CARS = window.ZBOSS_CARS.list, focus = G.foot || G.player;
    let near = null, nd = 1e9;
    SHOPS.forEach(o => { const d = Math.hypot(o.x - focus.x, o.y - focus.y); if (d < nd) { nd = d; near = o; } });
    shopCars.forEach(sc => {
      const show = Math.hypot(sc.shop.x - focus.x, sc.shop.y - focus.y) < 900;
      if (!show) { if (sc.m) { sc.g.remove(sc.m); sc.m = null; } return; }
      if (!sc.m || sc.ver !== C3.version) {
        if (sc.m) sc.g.remove(sc.m);
        const car = CARS[sc.i % CARS.length];
        sc.m = C3.build(car.id, { color: car.color }); sc.ver = C3.version;
        sc.m.position.set(sc.sl.u * S, .35, sc.sl.v * S); sc.m.rotation.y = -(sc.sl.a - sc.shop.a); sc.g.add(sc.m);
      }
    });
    if (near && nd < 700) { shopLight.position.set(near.x * S, 5.5, near.y * S); shopLight.intensity = 1.6; } else shopLight.intensity = 0;
  }

  // ------------------------------------------------------------ Lieux de la ville (sport, loisirs, commerces, partenaires, État) et panneaux LED
  const PLACES3 = WORLD.PLACES || [], BOARDS3 = WORLD.BILLBOARDS || [], placeGroups = [];
  const PL = (() => {
    const M = (c, o) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: .7 }, o || {}));
    const txt = (w, h, bg, lines) => canvasTex(w, h, (c, W_, H_) => {
      if (typeof bg === "function") bg(c, W_, H_); else { c.fillStyle = bg; c.fillRect(0, 0, W_, H_); }
      c.textAlign = "center"; c.textBaseline = "middle";
      lines.forEach(l => { c.font = l.f; c.fillStyle = l.c; if (l.glow) { c.shadowColor = l.c; c.shadowBlur = l.glow; } else c.shadowBlur = 0; c.fillText(l.t, W_ / 2, H_ * l.y, W_ * .94); });
    });
    return {
      txt, M, white: M("#f1eee8"), cream: M("#efe2c4"), dark: M("#1b1c21", { roughness: .45, metalness: .4 }), black: M("#0c0c10", { roughness: .5 }),
      metal: M("#9aa1aa", { roughness: .35, metalness: .7 }), wood: M("#8a5a35"), red: M("#c0392b"), yellow: M("#f2c230"), blue: M("#2b6cb0"), green: M("#2f8f46"),
      glass: new THREE.MeshStandardMaterial({ color: "#9fc3d8", roughness: .05, metalness: .6, transparent: true, opacity: .45 }),
      glow: c => new THREE.MeshBasicMaterial({ color: c }),
    };
  })();
  const pbox = (g, w, h, d, x, y, z, m, sh) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); if (sh && !MOBILE) o.castShadow = o.receiveShadow = true; g.add(o); return o; };
  const pplane = (g, w, h, mat, x, y, z, ry) => { const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); o.position.set(x, y, z); o.rotation.y = ry || 0; g.add(o); return o; };
  const flagTex = canvasTex(192, 128, (c, w, h) => {   // drapeau de la RD Congo
    c.fillStyle = "#007fff"; c.fillRect(0, 0, w, h);
    c.save(); c.translate(0, h); c.rotate(-Math.atan2(h, w));
    const L = Math.hypot(w, h); c.fillStyle = "#f7d618"; c.fillRect(0, -h * .2, L, h * .4); c.fillStyle = "#ce1021"; c.fillRect(0, -h * .13, L, h * .26); c.restore();
    c.fillStyle = "#f7d618"; c.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 9 : 22, a = -Math.PI / 2 + i * Math.PI / 5; c.lineTo(34 + Math.cos(a) * r, 30 + Math.sin(a) * r); } c.fill();
  });
  function fence(g, W2, D2, gap) {   // clôture basse sur 4 côtés, ouverture côté rue
    const m = P_FENCE;
    pbox(g, W2, .9, .12, 0, .45, D2 / 2, m); [-1, 1].forEach(k => pbox(g, .12, .9, D2, k * W2 / 2, .45, 0, m));
    const s = (W2 - gap) / 2; [-1, 1].forEach(k => pbox(g, s, .9, .12, k * (gap / 2 + s / 2), .45, -D2 / 2, m));
    for (let x = -W2 / 2; x <= W2 / 2 + .01; x += 4) pbox(g, .14, 1.3, .14, x, .65, D2 / 2, PL.metal);
  }
  const P_FENCE = new THREE.MeshStandardMaterial({ color: "#6b7a6f", roughness: .5, metalness: .5, transparent: true, opacity: .55 });
  function signBoard(g, text, sub, w, y, z, bg, fg) {
    const t = PL.txt(1024, 256, bg, [{ t: text, f: "900 96px 'Chakra Petch', Impact, sans-serif", c: fg, y: sub ? .38 : .5, glow: 18 }].concat(sub ? [{ t: sub, f: "700 46px Inter, Arial, sans-serif", c: bg === "#ffffff" ? "#2a2d35" : "#ffffff", y: .78 }] : []));
    pplane(g, w, w / 4, new THREE.MeshBasicMaterial({ map: t }), 0, y, z, Math.PI);
  }
  // ---- portes qui s'ouvrent, intérieurs éclairés, panneau OUVERT / FERMÉ
  const INT_TEX = {};
  function interiorTex(kind) {
    if (INT_TEX[kind]) return INT_TEX[kind];
    const pal = { alim: ["#f6efe1", "#c9b89a"], resto: ["#f3e2c0", "#8a5a35"], magasin: ["#fbeef4", "#d8c5cf"], phones: ["#eaf3ff", "#b9c9de"], club: ["#1a0622", "#0a0010"], bureau: ["#eef1f5", "#b7c0cc"],
      etat: ["#efe6d2", "#b9a98a"], hopital: ["#f4f8f8", "#c6d6d6"], police: ["#e6ebf3", "#9aa7bd"], eglise: ["#f5ecd8", "#9b6a3c"], partenaire: ["#f1f1f1", "#cfcfcf"] }[kind] || ["#eee", "#bbb"];
    const t = canvasTex(512, 256, (c, w, h) => {
      c.fillStyle = pal[0]; c.fillRect(0, 0, w, h); c.fillStyle = pal[1]; c.fillRect(0, h * .72, w, h * .28);
      const person = (x, y, s, col) => { c.fillStyle = "#3b2219"; c.beginPath(); c.arc(x, y - 52 * s, 11 * s, 0, 6.3); c.fill(); c.fillStyle = col; c.fillRect(x - 13 * s, y - 40 * s, 26 * s, 40 * s); c.fillStyle = "#1f2430"; c.fillRect(x - 11 * s, y, 22 * s, 30 * s); };
      const R = (x, y, ww, hh, col) => { c.fillStyle = col; c.fillRect(x, y, ww, hh); };
      if (kind === "alim" || kind === "partenaire") { for (let r = 0; r < 4; r++) { R(20, 30 + r * 40, w - 40, 6, "#8a6a4a"); for (let i = 0; i < 26; i++) R(26 + i * 18, 6 + r * 40, 12, 24, ["#d63031", "#0984e3", "#fdcb6e", "#00b894", "#e17055", "#ffffff"][(i + r) % 6]); } R(w * .55, h * .5, 150, 60, "#7a4a2e"); person(w * .62, h * .5, 1, "#d63031"); person(w * .3, h * .78, 1.1, "#1e3a8a"); }
      else if (kind === "resto") { R(w * .1, h * .2, w * .35, 50, "#5a3a22"); R(w * .1, h * .2 + 50, w * .35, 8, "#2a1a10"); for (let i = 0; i < 3; i++) { R(w * (.52 + i * .15), h * .62, 50, 8, "#ffffff"); R(w * (.52 + i * .15) + 22, h * .62, 6, 30, "#dddddd"); person(w * (.52 + i * .15) + 10, h * .66, .8, ["#e8a317", "#16a085", "#8e44ad"][i]); } person(w * .25, h * .58, 1, "#ffffff"); }
      else if (kind === "magasin" || kind === "phones") { for (let i = 0; i < 6; i++) { R(30 + i * 78, 30, 4, 110, "#888"); for (let k = 0; k < 4; k++) R(18 + i * 78 + k * 7, 40, 24, 80, kind === "phones" ? "#1b1d22" : ["#ff4f9a", "#f2c230", "#3fa9ff", "#2ecc71", "#e8a317", "#8e44ad"][(i + k) % 6]); } R(w * .6, h * .55, 140, 50, "#ffffff"); person(w * .68, h * .56, 1, "#ff4f9a"); person(w * .2, h * .8, 1.1, "#0f766e"); }
      else if (kind === "club") { for (let i = 0; i < 40; i++) { c.fillStyle = ["#ff2bd6", "#18e0ff", "#ffd23f", "#7dff8a"][i % 4]; c.globalAlpha = .55; c.beginPath(); c.arc(Math.random() * w, Math.random() * h * .6, 3 + Math.random() * 6, 0, 6.3); c.fill(); } c.globalAlpha = 1; R(w * .4, h * .3, 110, 34, "#2a0a3a"); for (let i = 0; i < 7; i++) person(40 + i * 66, h * .82 - (i % 2) * 8, .9, ["#ff2bd6", "#18e0ff", "#ffd23f", "#ffffff"][i % 4]); }
      else if (kind === "eglise") { R(w * .45, 20, 12, 70, "#d4af37"); R(w * .45 - 22, 40, 56, 12, "#d4af37"); R(w * .3, h * .35, w * .4, 22, "#ffffff"); for (let i = 0; i < 6; i++) person(w * .3 + i * 34, h * .5, .7, "#6c2bd9"); for (let r = 0; r < 3; r++) R(30, h * .66 + r * 24, w - 60, 10, "#6b4423"); }
      else { R(w * .15, h * .42, w * .7, 50, kind === "hopital" ? "#ffffff" : "#6b4423"); c.fillStyle = kind === "hopital" ? "#16a085" : "#3b2f1e"; c.font = "800 26px Arial"; c.textAlign = "center"; c.fillText(kind === "hopital" ? "✚ ACCUEIL" : kind === "police" ? "PERMANENCE" : "GUICHET", w / 2, h * .36); for (let i = 0; i < 3; i++) person(w * (.3 + i * .2), h * .5, .9, kind === "police" ? "#22345c" : "#ffffff"); for (let i = 0; i < 4; i++) person(w * (.18 + i * .2), h * .92, 1, ["#e8a317", "#1e3a8a", "#c0392b", "#16a085"][i]); }
      c.fillStyle = "rgba(255,240,200,.12)"; c.fillRect(0, 0, w, h);
    });
    return (INT_TEX[kind] = t);
  }
  const SIGN_OPEN = PL.txt(256, 96, "#0e3b1e", [{ t: "OUVERT", f: "900 54px Inter, Arial, sans-serif", c: "#7dff8a", y: .55, glow: 10 }]);
  const SIGN_SHUT = PL.txt(256, 96, "#3b0e0e", [{ t: "FERMÉ", f: "900 54px Inter, Arial, sans-serif", c: "#ff6b6b", y: .55 }]);
  const kindOf = o => o.resto ? "resto" : o.id === "phones" ? "phones" : o.id === "hopital" ? "hopital" : o.id === "police" ? "police" : o.type;
  function addDoor(g, o, w, h, fz, style, panelMat) {
    const back = pplane(g, w, h, new THREE.MeshBasicMaterial({ map: interiorTex(kindOf(o)) }), 0, h / 2 + .1, fz - .02, Math.PI);
    pbox(g, w + .3, .18, .25, 0, h + .2, fz - .08, PL.dark); [-1, 1].forEach(k => pbox(g, .15, h + .2, .25, k * (w / 2 + .08), h / 2 + .1, fz - .08, PL.dark));
    const pm2 = panelMat || (style === "swing" ? PL.wood : new THREE.MeshStandardMaterial({ color: "#2b4a5c", roughness: .05, metalness: .6, transparent: true, opacity: .62 }));
    const mk = k => { const piv = new THREE.Group(); const p = new THREE.Mesh(new THREE.BoxGeometry(w / 2 - .04, h, .07), pm2); if (style === "swing") { piv.position.set(k * w / 2, h / 2 + .1, fz - .1); p.position.x = -k * w / 4; } else { piv.position.set(k * w / 4, h / 2 + .1, fz - .12); } piv.add(p); g.add(piv); return piv; };
    const sign = pplane(g, 1.1, .41, new THREE.MeshBasicMaterial({ map: SIGN_OPEN }), w / 2 + .95, 1.75, fz - .1, Math.PI);
    o.doorM = { style, w, l: mk(-1), r: mk(1), back, sign, open: true };
  }
  function animDoors(o, t) {
    const D = o.doorM; if (!D) return; const L = o.life || { door: 0, open: true }, k = L.door || 0;
    if (D.style === "swing") { D.l.rotation.y = k * 1.35; D.r.rotation.y = -k * 1.35; }
    else { D.l.position.x = -D.w / 4 - k * D.w * .47; D.r.position.x = D.w / 4 + k * D.w * .47; }
    const op = L.open !== false;
    if (D.open !== op) { D.open = op; D.back.material.color.setStyle(op ? "#ffffff" : "#26262c"); if (D.vit) D.vit.material.color.setStyle(op ? "#ffffff" : "#26262c"); D.sign.material.map = op ? SIGN_OPEN : SIGN_SHUT; D.sign.material.needsUpdate = true; }
    if (o.neon) { o.neon.color.setStyle(o.neonC); o.neon.color.multiplyScalar(op ? .7 + .3 * Math.abs(Math.sin(t * 3.1)) : .18); }
  }
  // vitrine éclairée derrière le verre
  function addVitrine(g, o, w, h, fz) { const v = pplane(g, w, h, new THREE.MeshBasicMaterial({ map: interiorTex(kindOf(o)) }), 0, h / 2 + .1, fz + .03, Math.PI); if (o.doorM) o.doorM.vit = v; return v; }
  // terrasse du maquis : tables, chaises en plastique, parasols
  function addTerrace(g, o) {
    const chairM = PL.M("#d63031", { roughness: .5 }), tabM = PL.M("#f4f4f2", { roughness: .4 });
    (o.terrace || []).forEach((tb, i) => {
      const x = tb.u * S, z = tb.v * S;
      const top = new THREE.Mesh(new THREE.CylinderGeometry(.55, .55, .05, 20), tabM); top.position.set(x, .74, z); g.add(top); pbox(g, .06, .72, .06, x, .36, z, PL.metal);
      [[-12, 0], [12, 0], [0, -10]].forEach(([du, dv]) => { const cx = x + du * S, cz = z + dv * S; pbox(g, .46, .06, .46, cx, .44, cz, chairM, true); const bx = cx + Math.sign(du) * .22, bz = cz + (du ? 0 : -.22); pbox(g, du ? .06 : .46, .5, du ? .46 : .06, bx, .7, bz, chairM); [-1, 1].forEach(a => [-1, 1].forEach(b2 => pbox(g, .04, .42, .04, cx + a * .19, .21, cz + b2 * .19, chairM))); });
      pbox(g, .05, 2.4, .05, x, 1.2, z, PL.metal); const can = new THREE.Mesh(new THREE.ConeGeometry(1.5, .55, 8), PL.M(["#f2c230", "#2b6cb0"][i % 2], { roughness: .7 })); can.position.set(x, 2.5, z); if (!MOBILE) can.castShadow = true; g.add(can);
    });
  }
  function buildPlace(o) {
    const g = new THREE.Group(); g.position.set(o.x * S, 0, o.y * S); g.rotation.y = -o.a;
    const W2 = o.w * S, D2 = o.d * S, H2 = (o.h || 60) * S, front = -D2 / 2;
    pbox(g, W2 + 1.2, .1, D2 + 1.2, 0, .05, 0, PL.M("#b9b2a6"));   // dalle
    if (o.type === "foot" || o.type === "basket") {
      const foot = o.type === "foot";
      const t = canvasTex(1024, 640, (c, w, h) => {
        if (foot) { for (let i = 0; i < 12; i++) { c.fillStyle = i % 2 ? "#3f9a45" : "#46a64c"; c.fillRect(i * w / 12, 0, w / 12 + 1, h); } } else { c.fillStyle = "#1f5f99"; c.fillRect(0, 0, w, h); c.fillStyle = "#d9792b"; c.fillRect(40, 40, w - 80, h - 80); }
        c.strokeStyle = "#fff"; c.lineWidth = 8; c.strokeRect(40, 40, w - 80, h - 80); c.beginPath(); c.moveTo(w / 2, 40); c.lineTo(w / 2, h - 40); c.stroke();
        c.beginPath(); c.arc(w / 2, h / 2, h * .16, 0, 6.3); c.stroke();
        if (foot) { [40, w - 40].forEach((x, k) => { const s = k ? -1 : 1; c.strokeRect(Math.min(x, x + s * 150), h / 2 - 160, 150, 320); c.strokeRect(Math.min(x, x + s * 55), h / 2 - 80, 55, 160); }); }
        else { [40, w - 40].forEach((x, k) => { const s = k ? -1 : 1; c.fillStyle = "rgba(31,95,153,.85)"; c.fillRect(Math.min(x, x + s * 190), h / 2 - 70, 190, 140); c.beginPath(); c.arc(x, h / 2, 250, k ? Math.PI / 2 : -Math.PI / 2, k ? Math.PI * 1.5 : Math.PI / 2); c.stroke(); }); }
      });
      const f = pplane(g, W2 - 2, D2 - 2, new THREE.MeshStandardMaterial({ map: t, roughness: .9 }), 0, .12, 0); f.rotation.x = -Math.PI / 2; f.receiveShadow = true;
      const L = W2 - 2;
      [-1, 1].forEach(k => {
        if (foot) {   // buts
          const gz = 7.3;
          const x = k * (L / 2 - .4);
          [-1, 1].forEach(s => pbox(g, .12, 2.44, .12, x, 1.22, s * gz / 2, PL.white, true)); pbox(g, .12, .12, gz, x, 2.44, 0, PL.white, true);
          const net = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.4, gz), new THREE.MeshStandardMaterial({ color: "#fff", transparent: true, opacity: .25, wireframe: true })); net.position.set(x + k * .8, 1.2, 0); g.add(net);
        } else {   // paniers
          const x = k * (L / 2 + .2);
          pbox(g, .2, 3.4, .2, x, 1.7, 0, PL.dark, true); pbox(g, .1, 1.05, 1.8, x - k * .9, 3.4, 0, PL.white, true);
          const ring = new THREE.Mesh(new THREE.TorusGeometry(.23, .025, 6, 20), PL.glow("#ff6a00")); ring.rotation.x = Math.PI / 2; ring.position.set(x - k * 1.25, 3.05, 0); g.add(ring);
        }
      });
      fence(g, W2, D2, 6);
      // gradins : tribune au fond (stade), petite tribune pour le basket ; projecteurs aux coins du stade
      const tiers = foot ? 6 : 3, tw = foot ? W2 * .8 : W2 * .5;
      for (let i = 0; i < tiers; i++) pbox(g, tw, .45, .9, 0, .22 + i * .45, D2 / 2 + .4 + i * .9, PL.M(["#c0392b", "#f2c230", "#2b6cb0"][i % 3]), true);
      if (foot) {
        pbox(g, tw, .2, tiers * .9 + .6, 0, tiers * .45 + 2.6, D2 / 2 + .2 + tiers * .45, PL.dark, true);
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => { const x = a * (W2 / 2 + .8), z = b * (D2 / 2 + (b > 0 ? tiers * .9 + 1.2 : .8)); pbox(g, .35, 14, .35, x, 7, z, PL.metal, true); pbox(g, 2.4, 1.2, .3, x, 14, z, PL.glow("#fffbe8")); });
      }
      signBoard(g, foot ? "STADE DE QUARTIER" : "BASKET DE QUARTIER", o.nom, 8, 3.4, front - .3, "#0d1a12", foot ? "#7dff8a" : "#ffb347");
      [-1, 1].forEach(k => pbox(g, .2, 3, .2, k * 3.6, 1.5, front - .3, PL.dark));
    } else if (o.type === "marche") {
      // marché : sol de terre battue, étals sous bâches colorées, marchandises
      const f = pplane(g, W2 - .6, D2 - .6, new THREE.MeshStandardMaterial({ roughness: 1, map: canvasTex(256, 256, (c, w, h) => noise(c, w, h, "#b48a5a", .2, 3000)) }), 0, .11, 0); f.rotation.x = -Math.PI / 2; f.receiveShadow = true;
      const TARP = ["#d63031", "#0984e3", "#fdcb6e", "#00b894", "#e17055", "#6c5ce7", "#e84393", "#2d3436"], GOODS = ["#27ae60", "#c0392b", "#f39c12", "#8e44ad", "#d35400", "#16a085", "#f1c40f", "#7f8c8d"];
      let k = 0;
      for (const v of [-50, 50]) for (const u of [-120, -40, 40, 120]) {
        const x = u * S, z = v * S;
        pbox(g, 5.4, .9, 2.2, x, .45, z, PL.wood, true);                                           // table
        for (let i = 0; i < 5; i++) { const gm = PL.M(GOODS[(k + i) % GOODS.length]); const b = new THREE.Mesh(new THREE.SphereGeometry(.32, 8, 6), gm); b.position.set(x - 2 + i, 1.05, z + (i % 2 ? .4 : -.4)); b.scale.y = .7; g.add(b); }
        [-1, 1].forEach(sx => [-1, 1].forEach(sz => pbox(g, .08, 2.6, .08, x + sx * 2.6, 1.3, z + sz * 1.3, PL.dark)));
        const t = pbox(g, 6, .06, 3.2, x, 2.65, z, PL.M(TARP[k % TARP.length], { roughness: .8 }), true); t.rotation.x = v < 0 ? .12 : -.12; k++;
      }
      signBoard(g, "MARCHÉ DE LA GOMBE", "Légumes · poisson · pagnes · téléphones", Math.min(W2 * .5, 10), 3.4, front - .2, "#7a2b12", "#ffd23f");
      [-1, 1].forEach(s2 => pbox(g, .2, 3.4, .2, s2 * Math.min(W2 * .5, 10) * .46, 1.7, front - .2, PL.dark));
      o.light = "#ffcf8a";
    } else if (o.type === "parking") {
      // parking : bitume, places tracées en épi sur deux rangées, borne et panneau P
      const f = pplane(g, W2 - .6, D2 - .6, new THREE.MeshStandardMaterial({ roughness: .95, map: canvasTex(512, 300, (c, w, h) => {
        noise(c, w, h, "#2b2d31", .12, 4000); c.strokeStyle = "rgba(255,255,255,.85)"; c.lineWidth = 3;
        const sx = w / o.w, sy = h / o.d;
        for (const row of [-1, 1]) { const y0 = h / 2 + row * (o.d / 2 - 14) * sy, y1 = h / 2 + row * (o.d / 2 - 66) * sy; for (let u = -o.w / 2 + 7; u <= o.w / 2 - 7; u += 34) { const x = w / 2 + u * sx; c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y1); c.stroke(); } }
        c.fillStyle = "rgba(255,255,255,.7)"; for (let x = 20; x < w; x += 60) c.fillRect(x, h / 2 - 2, 30, 4);
      }) }), 0, .11, 0); f.rotation.x = -Math.PI / 2; f.receiveShadow = true;
      [-1, 1].forEach(k => pbox(g, W2 - 1, .25, .3, 0, .12, k * (D2 / 2 - .2), PL.M("#c8c2b6")));
      pbox(g, .2, 4, .2, -W2 / 2 + 1, 2, front + .3, PL.metal, true);
      pplane(g, 1.6, 1.6, new THREE.MeshBasicMaterial({ map: PL.txt(256, 256, "#1d4fa0", [{ t: "P", f: "900 200px Inter, Arial, sans-serif", c: "#fff", y: .55 }]) }), -W2 / 2 + 1, 4.4, front + .18, Math.PI);
      pbox(g, .6, 1.3, .5, W2 / 2 - 1.5, .65, front + .6, PL.M("#e8e8e8"), true);
      signBoard(g, o.nom.toUpperCase(), "Parking public · Naître à Kinshasa", 6, 3.6, front - .2, "#0d2a5c", "#ffffff");
      [-1, 1].forEach(k => pbox(g, .18, 3.6, .18, k * 2.7, 1.8, front - .2, PL.dark));
    } else if (o.type === "jeux") {
      const f = pplane(g, W2 - 1, D2 - 1, new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, (c, w, h) => { noise(c, w, h, "#d9b35c", .15, 3000); c.fillStyle = "rgba(220,60,60,.75)"; c.beginPath(); c.arc(w * .3, h * .55, 60, 0, 6.3); c.fill(); c.fillStyle = "rgba(60,140,220,.75)"; c.beginPath(); c.arc(w * .72, h * .4, 50, 0, 6.3); c.fill(); }), roughness: .95 }), 0, .12, 0); f.rotation.x = -Math.PI / 2;
      // balançoires
      const sx = -W2 * .25; [-1, 1].forEach(s => { const l = pbox(g, .12, 2.8, .12, sx + s * 2, 1.4, -1, PL.red, true); l.rotation.x = .25; const l2 = pbox(g, .12, 2.8, .12, sx + s * 2, 1.4, 1, PL.red, true); l2.rotation.x = -.25; });
      pbox(g, 4.2, .12, .12, sx, 2.7, 0, PL.red, true);
      [-1, 1].forEach(s => { [-.25, .25].forEach(dx => pbox(g, .03, 2, .03, sx + s * 1 + dx, 1.65, 0, PL.metal)); pbox(g, .6, .06, .3, sx + s, .65, 0, PL.yellow, true); });
      // toboggan
      const tx = W2 * .2; pbox(g, 1.4, 1.8, 1.4, tx, .9, 1.5, PL.blue, true); pbox(g, 1.5, .1, 1.5, tx, 1.85, 1.5, PL.yellow, true);
      const sl = pbox(g, .9, .1, 3.6, tx, .95, -.5, PL.M("#e74c3c", { roughness: .3 }), true); sl.rotation.x = -.5;
      for (let i = 0; i < 5; i++) pbox(g, 1, .06, .06, tx, .3 + i * .36, 2.3, PL.metal);
      // tape-cul (bascule) et tourniquet
      pbox(g, .3, .5, .3, 0, .25, D2 * .25, PL.dark); const sw = pbox(g, 3.4, .1, .3, 0, .55, D2 * .25, PL.green, true); sw.rotation.z = .12;
      const mg = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, .15, 20), PL.yellow); mg.position.set(-W2 * .25, .3, D2 * .25); g.add(mg);
      // bancs et arbres
      [-1, 1].forEach(k => pbox(g, 2, .45, .5, k * (W2 / 2 - 2), .25, 0, PL.wood, true));
      fence(g, W2, D2, 4);
      signBoard(g, "AIRE DE JEUX", "Pour les bébés et enfants de Naître à Kinshasa", 7, 3.2, front - .3, "#2a1240", "#ffd23f");
      [-1, 1].forEach(k => pbox(g, .2, 2.8, .2, k * 3.2, 1.4, front - .3, PL.dark));
    } else {
      // bâtiments : corps, toit, façade côté rue (z = -D2/2)
      const T = o.type;
      const body = T === "maison" ? PL.M("#e8d8bd") : T === "bureau" ? PL.M("#1d2a3a", { roughness: .2, metalness: .6 }) : T === "club" || T === "concert" ? PL.black : T === "piscine" ? PL.M("#f6f1e6") : T === "alim" ? PL.M(o.id === "alim1" ? "#f4b63f" : "#3aa77a") : T === "etat" ? PL.cream : T === "partenaire" ? PL.white : T === "eglise" ? PL.M("#f3efe6") : PL.M("#e9e6e0");
      pbox(g, W2, H2, D2, 0, H2 / 2, 0, body, true);
      pbox(g, W2 + .6, .5, D2 + .6, 0, H2 + .25, 0, T === "etat" ? PL.M("#b5a37c") : PL.dark, true);
      const fz = front - .05;
      if (T === "maison") {
        // ta maison : toit en tôle rouge, porte, fenêtres, clôture et portail
        g.children[g.children.length - 1].visible = false;   // pas de toit plat
        const rr = (D2 + 1.2) / 1.732, roof = new THREE.Mesh(new THREE.CylinderGeometry(rr, rr, W2 + .8, 3, 1, false, Math.PI / 2), PL.M("#9b2d20", { roughness: .5, metalness: .3 }));
        roof.rotation.set(0, 0, Math.PI / 2); roof.scale.set(.45, 1, 1); roof.position.set(0, H2 + rr * .45 * .5, 0); if (!MOBILE) roof.castShadow = true; g.add(roof);
        pbox(g, 1.4, 2.4, .15, 0, 1.2, fz - .02, PL.wood);
        [-1, 1].forEach(k => { pbox(g, 1.6, 1.2, .12, k * W2 * .28, 2, fz - .02, PL.glass); pbox(g, 1.8, .12, .2, k * W2 * .28, 1.35, fz - .06, PL.white); });
        const fm = PL.M("#d9cbb0"); const yd = 3.2;
        pbox(g, W2 + 2, 1.4, .2, 0, .7, D2 / 2 + 1, fm); [-1, 1].forEach(k => pbox(g, .2, 1.4, D2 + yd + 1, k * (W2 / 2 + 1), .7, -yd / 2 + .5, fm));
        [-1, 1].forEach(k => pbox(g, W2 / 2 - 1.2, 1.4, .2, k * (W2 / 4 + .6), .7, fz - yd, fm)); pbox(g, 2.2, 1.6, .08, 0, .8, fz - yd, PL.M("#2f6b3a", { metalness: .5 }));
        pplane(g, 3.6, .9, new THREE.MeshBasicMaterial({ map: PL.txt(512, 128, "#2a1a10", [{ t: "🏠 TA MAISON", f: "800 60px Inter, Arial, sans-serif", c: "#ffe6b0", y: .52 }]) }), 0, 2.9, fz - .06, Math.PI);
        o.light = "#ffe2b0";
      } else if (T === "bureau") {
        // Zboss Sarlu : immeuble de bureaux vitré, enseigne lumineuse, auvent d'entrée
        const gl = new THREE.MeshStandardMaterial({ map: canvasTex(128, 256, (c, w, h) => { c.fillStyle = "#24435e"; c.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 16) { c.fillStyle = "#0f1c29"; c.fillRect(0, y, w, 3); for (let x = 0; x < w; x += 32) { c.fillStyle = Math.random() < .35 ? "#ffe2a8" : "#3e6a8f"; c.fillRect(x + 3, y + 5, 26, 9); } } c.fillStyle = "#0f1c29"; for (let x = 0; x < w; x += 32) c.fillRect(x, 0, 3, h); }, true), roughness: .15, metalness: .5 });
        gl.map.repeat.set(W2 / 6, H2 / 4);
        [[W2, H2, fz + .02, 0], [W2, H2, D2 / 2 + .02, Math.PI]].forEach(([w, hh, z, ry]) => pplane(g, w - .2, hh - 4.4, gl, 0, 4.4 + (hh - 4.4) / 2, z, ry === 0 ? Math.PI : 0));
        [-1, 1].forEach(k => pplane(g, D2 - .2, H2 - 4.4, gl, k * (W2 / 2 + .02), 4.4 + (H2 - 4.4) / 2, 0, k * Math.PI / 2));
        pbox(g, W2 * .7, 3.6, .15, 0, 1.9, fz, PL.glass); addDoor(g, o, 3, 3, fz - .1, "slide"); addVitrine(g, o, W2 * .68, 3.4, fz);
        pbox(g, 8, .25, 3.2, 0, 4, fz - 1.6, PL.dark, true); [-1, 1].forEach(k => pbox(g, .18, 4, .18, k * 3.8, 2, fz - 3, PL.metal, true));
        pbox(g, W2 + .2, .3, D2 + .2, 0, 4.3, 0, PL.glow("#ff5a1f"));
        const sw = Math.min(W2 * .8, 16); signBoard(g, "ZBOSS SARLU", "Bureau d'aide aux joueurs · Naître à Kinshasa", sw, H2 - sw / 8 - .6, fz - .1, "#0b0d12", "#ff5a1f");
        pplane(g, 4.8, 1.2, new THREE.MeshBasicMaterial({ map: PL.txt(640, 160, "#ff5a1f", [{ t: "GUICHET D'AIDE · E", f: "900 64px Inter, Arial, sans-serif", c: "#fff", y: .5 }]) }), 0, 4.6 + .6, fz - 1.6 - 1.62, Math.PI);
        const tot = pbox(g, 1.2, 7, .6, -W2 / 2 + 1.5, 3.5, fz - 4, PL.dark, true);
        pplane(g, 1, 5, new THREE.MeshBasicMaterial({ map: canvasTex(128, 640, (c, W_, H_) => { c.fillStyle = "#0b0d12"; c.fillRect(0, 0, W_, H_); c.fillStyle = "#ff5a1f"; c.font = "900 80px sans-serif"; c.textAlign = "center"; "ZBOSS".split("").forEach((ch, k) => c.fillText(ch, W_ / 2, 100 + k * 110)); }) }), -W2 / 2 + 1.5, 3.8, fz - 4.31, Math.PI);
        o.light = "#ffd9b0";
      } else if (T === "club") {
        const nc = o.id === "club1" ? "#ff2bd6" : "#18e0ff";
        o.neonC = nc; o.neon = PL.glow(nc);
        [H2 * .35, H2 * .7].forEach(y => pbox(g, W2 + .1, .15, D2 + .1, 0, y, 0, o.neon));
        addDoor(g, o, 3, 3, fz, "slide", PL.M("#120016", { roughness: .3, metalness: .5 })); pbox(g, 3.6, .2, .4, 0, 3.3, fz - .1, o.neon);
        { const sw = Math.min(W2 * .85, 14); signBoard(g, o.nom.toUpperCase(), "Boîte de nuit · 18+", sw, Math.max(H2 - sw / 8 - .4, 3.4 + sw / 8), fz - .06, "#0a0010", nc); }
        // corde et poteaux de l'entrée VIP
        [-2.2, -1, 1, 2.2].forEach(x => pbox(g, .12, 1, .12, x, .5, fz - 1.6, PL.yellow));
        pbox(g, 4.4, .05, .05, 0, .9, fz - 1.6, PL.red);
        o.light = nc;
      } else if (T === "concert") {   // salle de concert : grand écran LED en façade, néons rouges, sécurité à l'entrée
        o.neonC = "#ff3b6b"; o.neon = PL.glow("#ff3b6b");
        [H2 * .3, H2 * .62].forEach(y => pbox(g, W2 + .1, .2, D2 + .1, 0, y, 0, o.neon));
        addDoor(g, o, 4, 3.2, fz, "slide", PL.M("#120016", { roughness: .3, metalness: .5 }));
        const sw = Math.min(W2 * .85, 18); signBoard(g, o.nom.toUpperCase(), "Concert ce soir · rumba · ndombolo · 19 h – 1 h", sw, Math.max(H2 - sw / 8 - .6, 4 + sw / 8), fz - .06, "#0a0010", "#ff3b6b");
        pplane(g, 6, 2.6, new THREE.MeshBasicMaterial({ map: PL.txt(900, 390, "#140020", [{ t: "LIVE", f: "900 170px 'Chakra Petch', Impact, sans-serif", c: "#ffd23f", y: .42, glow: 20 }, { t: "Orchestre · danseuses · atalaku", f: "700 44px Inter, Arial, sans-serif", c: "#ffffff", y: .8 }]) }), -W2 * .3, 3.6 + 1.3, fz - .07, Math.PI);
        [-2.6, -1.2, 1.2, 2.6].forEach(x => pbox(g, .12, 1, .12, x, .5, fz - 1.8, PL.yellow)); pbox(g, 5.2, .05, .05, 0, .9, fz - 1.8, PL.red);
        o.light = "#ff3b6b";
      } else if (T === "piscine") {   // piscine : mur blanc, bandeau bleu, palmiers à l'entrée
        pbox(g, W2 + .1, .4, D2 + .1, 0, H2 - .5, 0, PL.M("#2fb6e0"), true);
        addDoor(g, o, 3, 2.6, fz, "slide");
        signBoard(g, o.nom.toUpperCase(), "Baignade · transats · cocktails · 9 h – 19 h", Math.min(W2 * .7, 11), H2 + 1.4, fz - .06, "#0d5f86", "#ffffff");
        [-1, 1].forEach(k => { const tr = new THREE.Mesh(new THREE.CylinderGeometry(.15, .25, 5, 8), PL.M("#8a6a45")); tr.position.set(k * 4, 2.5, fz - 1.5); g.add(tr); for (let i = 0; i < 6; i++) { const lf = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 5), PL.M("#2f8f46")); lf.scale.set(1.7, .12, .45); lf.position.set(k * 4 + Math.cos(i) * 1, 5, fz - 1.5 + Math.sin(i) * 1); lf.rotation.y = -i; lf.rotation.z = -.35; g.add(lf); } });
        o.light = "#bfefff";
      } else if (T === "alim" || T === "magasin" || T === "partenaire") {
        const sh = T !== "alim";
        pbox(g, W2 * .8, Math.min(3.4, H2 * .55), .15, 0, Math.min(3.4, H2 * .55) / 2 + .1, fz, PL.glass);
        addDoor(g, o, 2.2, 2.6, fz - .1, "slide");
        addVitrine(g, o, W2 * .78, Math.min(3.3, H2 * .55) - .1, fz);
        if (o.resto) addTerrace(g, o);
        if (T === "alim") {
          const aw = canvasTex(256, 64, (c, w, h) => { for (let i = 0; i < 16; i++) { c.fillStyle = i % 2 ? "#fff" : (o.id === "alim1" ? "#d63031" : "#0b7a4b"); c.fillRect(i * w / 16, 0, w / 16 + 1, h); } });
          const a = new THREE.Mesh(new THREE.BoxGeometry(W2 * .9, .1, 2.4), new THREE.MeshStandardMaterial({ map: aw })); a.position.set(0, 3.7, fz - 1.1); a.rotation.x = -.25; g.add(a);
          const CR = ["#e67e22", "#27ae60", "#f1c40f", "#c0392b"];
          for (let i = 0; i < 6; i++) { const x = -W2 * .38 + i * W2 * .15; if (Math.abs(x) < 1.6) continue; pbox(g, 1, .6, .7, x, .3, fz - 1, PL.wood, true); pbox(g, .9, .25, .6, x, .72, fz - 1, PL.M(CR[i % 4])); }
          signBoard(g, o.nom.replace("Alimentation", "ALIMENTATION").replace("Super", "SUPER"), "Nourriture · boissons · produits du quotidien", Math.min(W2 * .8, 12), H2 - Math.min(W2 * .8, 12) / 8 - .3, fz - .06, o.id === "alim1" ? "#7a1010" : "#063d26", "#fff3b0");
        } else if (T === "magasin") {
          const sc = o.id === "mode" ? "#ff4f9a" : "#3fa9ff";
          pbox(g, W2, .35, .3, 0, 3.7, fz - .1, PL.glow(sc));
          signBoard(g, o.nom.toUpperCase(), o.id === "mode" ? "Vêtements · chaussures · wax" : "Téléphones · accessoires · réparations", Math.min(W2 * .8, 12), H2 - Math.min(W2 * .8, 12) / 8 - .3, fz - .06, "#111318", sc);
          for (let i = 0; i < 4; i++) pbox(g, .5, 1.7, .5, -W2 * .3 + i * W2 * .2 + (i > 1 ? 1.6 : -1.6) * 0, .95, fz + 1.2, PL.M(["#ff4f9a", "#f2c230", "#3fa9ff", "#2ecc71"][i]));
        } else {
          // espace partenaire : panneau neutre, aucun logo ni nom tant qu'aucun accord n'est signé
          const cat = o.nom.split("·")[1].trim().toUpperCase();
          pbox(g, W2 + .2, .25, D2 + .2, 0, H2 * .5, 0, PL.glow("#ff5a1f"));
          signBoard(g, "ESPACE PARTENAIRE", cat + " · bientôt disponible", Math.min(W2 * .8, 12), H2 - Math.min(W2 * .8, 12) / 8 - .3, fz - .06, "#ffffff", "#ff5a1f");
          pplane(g, 3, 1.1, new THREE.MeshBasicMaterial({ map: PL.txt(512, 192, "#1b1c21", [{ t: "Bientôt ouvert", f: "800 64px Inter, Arial, sans-serif", c: "#ffffff", y: .5 }]) }), 0, 3, fz - .08, Math.PI);
        }
        if (sh) o.light = "#fff1dc";
      } else if (T === "eglise") {
        // église : toit à deux pans, clocher avec croix, vitraux, grande porte en bois, marches
        g.children[g.children.length - 1].visible = false;
        const rr = (D2 + 1.2) / 1.732, roof = new THREE.Mesh(new THREE.CylinderGeometry(rr, rr, W2 + .8, 3, 1, false, Math.PI / 2), PL.M("#5b6b7a", { roughness: .5, metalness: .4 }));
        roof.rotation.set(0, 0, Math.PI / 2); roof.scale.set(.6, 1, 1); roof.position.set(0, H2 + rr * .6 * .5, 0); if (!MOBILE) roof.castShadow = true; g.add(roof);
        const tx = -W2 / 2 + 2.6; pbox(g, 4, H2 + 9, 4, tx, (H2 + 9) / 2, fz + 2.2, PL.M("#efe8da"), true);
        const tip = new THREE.Mesh(new THREE.ConeGeometry(3, 4, 4), PL.M("#5b6b7a")); tip.position.set(tx, H2 + 11, fz + 2.2); tip.rotation.y = Math.PI / 4; g.add(tip);
        const gold = PL.M("#d4af37", { metalness: .8, roughness: .3 }); pbox(g, .25, 2.6, .25, tx, H2 + 14.2, fz + 2.2, gold); pbox(g, 1.4, .25, .25, tx, H2 + 14.7, fz + 2.2, gold);
        for (let i = 0; i < 3; i++) pbox(g, 7 - i * .8, .3, 1.2, 0, .15 + i * .3, fz - 2.6 + i * .6, PL.M("#dcd3c0"), true);
        const vit = PL.txt(128, 256, "#1a1a40", [{ t: "✝", f: "900 120px serif", c: "#ffd23f", y: .5, glow: 12 }]);
        [-1, 1].forEach(k => [.28, .42].forEach(f2 => pplane(g, 1.4, 3, new THREE.MeshBasicMaterial({ map: vit }), k * W2 * f2, 4.2, fz - .06, Math.PI)));
        addDoor(g, o, 3.4, 3.8, fz, "swing");
        signBoard(g, "ÉGLISE DU RÉVEIL", "Culte le dimanche · prière en semaine", Math.min(W2 * .7, 12), 6.6, fz - .08, "#2a1a40", "#ffd23f");
        o.light = "#ffe2b0";
      } else if (T === "etat") {
        // marches, colonnes, fronton, drapeau, bannière « ouvre après le lancement »
        for (let i = 0; i < 3; i++) pbox(g, W2 * .7 - i * .8, .3, 1.2, 0, .15 + i * .3, fz - 2.6 + i * .6, PL.M("#dcd3c0"), true);
        pbox(g, W2 * .75, .5, 3.6, 0, H2 * .82, fz - 1.8, PL.cream, true);
        const nC = Math.max(4, Math.round(W2 * .7 / 3));
        for (let i = 0; i < nC; i++) { const c = new THREE.Mesh(new THREE.CylinderGeometry(.42, .5, H2 * .82 - .9, 14), PL.white); c.position.set(-W2 * .35 + i * W2 * .7 / (nC - 1), .9 + (H2 * .82 - .9) / 2, fz - 3.1); if (!MOBILE) c.castShadow = true; g.add(c); }
        const pg = new THREE.Mesh(new THREE.BoxGeometry(W2 * .78, 1.4, 3.8), PL.M("#d8c9a6")); pg.position.set(0, H2 * .82 + .95, fz - 1.8); g.add(pg);
        const nt = PL.txt(1024, 160, "#d8c9a6", [{ t: o.nom.toUpperCase(), f: "800 70px Georgia, serif", c: "#3b2f1e", y: .52 }]);
        pplane(g, W2 * .76, W2 * .76 * 160 / 1024, new THREE.MeshBasicMaterial({ map: nt }), 0, H2 * .82 + .95, fz - 3.75, Math.PI);
        const bn = PL.txt(1024, 192, "#7a1515", [{ t: "OUVRE APRÈS LE LANCEMENT", f: "900 80px Inter, Arial, sans-serif", c: "#fff", y: .4 }, { t: "Institution de l'État · Naître à Kinshasa", f: "600 44px Inter, Arial, sans-serif", c: "#ffd27a", y: .8 }]);
        pplane(g, 7, 1.3, new THREE.MeshBasicMaterial({ map: bn }), 0, H2 * .82 - 1.1, fz - 3.6, Math.PI);
        addDoor(g, o, 3.2, 3.4, fz, "swing");
        const px = W2 / 2 + 1.5; pbox(g, .15, 10, .15, px, 5, fz - 3, PL.metal, true);
        const fl = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.6), new THREE.MeshStandardMaterial({ map: flagTex, side: THREE.DoubleSide })); fl.position.set(px - 1.25, 9.1, fz - 3); fl.rotation.y = Math.PI; g.add(fl); o.flag = fl;
        o.light = "#ffe2b0";
      }
    }
    scene.add(g); o.g3 = g; placeGroups.push(o);
  }
  PLACES3.forEach(buildPlace);
  // panneaux LED doubles faces (publicités inventées, aucune marque réelle)
  const ADS = [
    ["NAÎTRE À KINSHASA", "Naître avant tout le monde", "#ff5a1f", "#120806"],
    ["MOKILI CLUB", "Ce soir · 18+ · entrée libre", "#ff2bd6", "#0a0010"],
    ["MAMA KITOKO", "Alimentation · prix doux", "#ffd23f", "#4a0f0f"],
    ["VOTRE PUB ICI", "Espace partenaire · contactez Naître à Kinshasa", "#18e0ff", "#04161c"],
    ["ÉLECTIONS", "Vote tous les 6 mois · 18 ans et +", "#7dff8a", "#06210e"],
    ["KIN PHONES", "Téléphones et accessoires", "#3fa9ff", "#071426"],
  ].map(([a, b, c, bg]) => new THREE.MeshBasicMaterial({ map: canvasTex(768, 384, (x, w, h) => {
    const gr = x.createLinearGradient(0, 0, w, h); gr.addColorStop(0, bg); gr.addColorStop(1, "#000"); x.fillStyle = gr; x.fillRect(0, 0, w, h);
    x.strokeStyle = c; x.lineWidth = 10; x.strokeRect(14, 14, w - 28, h - 28);
    x.textAlign = "center"; x.textBaseline = "middle"; x.shadowColor = c; x.shadowBlur = 24; x.fillStyle = c; x.font = "900 104px 'Chakra Petch', Impact, sans-serif"; x.fillText(a, w / 2, h * .42, w * .9);
    x.shadowBlur = 0; x.fillStyle = "#fff"; x.font = "600 40px Inter, Arial, sans-serif"; x.fillText(b, w / 2, h * .74, w * .9);
    x.fillStyle = "rgba(255,255,255,.06)"; for (let y = 0; y < h; y += 4) x.fillRect(0, y, w, 1);   // trame LED
  }) }));
  // annonces payantes des commerçants partenaires : elles s'ajoutent aux panneaux LED (serveur, ou espace admin de la démo)
  function adMaterial(a) {
    const c = a.couleur || "#ffd23f";
    return new THREE.MeshBasicMaterial({ map: canvasTex(768, 384, (x, w, h) => {
      const gr = x.createLinearGradient(0, 0, w, h); gr.addColorStop(0, "#111"); gr.addColorStop(1, "#000"); x.fillStyle = gr; x.fillRect(0, 0, w, h);
      x.strokeStyle = c; x.lineWidth = 10; x.strokeRect(14, 14, w - 28, h - 28);
      x.textAlign = "center"; x.textBaseline = "middle"; x.shadowColor = c; x.shadowBlur = 24; x.fillStyle = c; x.font = "900 92px 'Chakra Petch', Impact, sans-serif"; x.fillText(String(a.titre).toUpperCase(), w / 2, h * .38, w * .9);
      x.shadowBlur = 0; x.fillStyle = "#fff"; x.font = "600 34px Inter, Arial, sans-serif"; x.fillText(String(a.texte || a.annonceur).slice(0, 48), w / 2, h * .66, w * .9);
      x.fillStyle = "rgba(255,255,255,.55)"; x.font = "500 24px Inter, Arial, sans-serif"; x.fillText("Annonce · " + a.annonceur + (a.commune ? " · " + a.commune : ""), w / 2, h * .86, w * .9);
      x.fillStyle = "rgba(255,255,255,.06)"; for (let y = 0; y < h; y += 4) x.fillRect(0, y, w, 1);
    }) });
  }
  (async () => {
    let pubs = [];
    try {
      const API = (window.TWO_LIFE_API || "").replace(/\/$/, "");
      if (API) pubs = (await (await fetch(API + "/api/pubs")).json()).pubs || [];
      else { const n = Date.now(); pubs = JSON.parse(localStorage.getItem("twolife_demo_pubs") || "[]").filter(a => a.actif && a.debut <= n && a.fin > n && ["panneau", "tous"].includes(a.emplacement)); }
    } catch (e) { pubs = []; }
    // une annonce payée prend la place de « VOTRE PUB ICI », puis s'ajoute à la rotation
    pubs.slice(0, 12).forEach((a, i) => { const m = adMaterial(a); if (i === 0) ADS[3] = m; else ADS.push(m); });
  })();
  const ledBoards = BOARDS3.map(b => {
    const g = new THREE.Group(); g.position.set(b.x * S, 0, b.y * S); g.rotation.y = -b.a;
    pbox(g, .45, 6, .45, 0, 3, 0, PL.metal, true);
    pbox(g, 8.4, 4.4, .5, 0, 7.6, 0, PL.dark, true);
    const fA = pplane(g, 8, 4, ADS[b.i % ADS.length], 0, 7.6, -.26, Math.PI), fB = pplane(g, 8, 4, ADS[(b.i + 3) % ADS.length], 0, 7.6, .26, 0);
    scene.add(g); return { b, g, fA, fB };
  });
  // bancs publics (instanciés) : assise en bois, dossier, pieds en métal ; le dossier est derrière la personne assise
  const BENCH3 = WORLD.BENCHES || [];
  if (BENCH3.length) {
    const seat = new THREE.InstancedMesh(new THREE.BoxGeometry(1.8, .08, .46), PL.wood, BENCH3.length), back = new THREE.InstancedMesh(new THREE.BoxGeometry(1.8, .42, .06), PL.wood, BENCH3.length);
    const legL = new THREE.InstancedMesh(new THREE.BoxGeometry(.08, .44, .42), PL.M("#30343b", { metalness: .6, roughness: .4 }), BENCH3.length * 2);
    const m4 = new THREE.Matrix4(), m5 = new THREE.Matrix4();
    BENCH3.forEach((b, i) => {
      // repère du banc : x = longueur, z = vers l'avant (là où regarde la personne assise)
      const base = new THREE.Matrix4().makeRotationY(Math.PI / 2 - b.a).setPosition(b.x * S, 0, b.y * S);
      seat.setMatrixAt(i, m4.copy(base).multiply(m5.makeTranslation(0, .44, -.05)));
      back.setMatrixAt(i, m4.copy(base).multiply(m5.makeTranslation(0, .72, -.27)).multiply(m5.makeRotationX(-.12)));
      [-1, 1].forEach((k, j) => legL.setMatrixAt(i * 2 + j, m4.copy(base).multiply(m5.makeTranslation(k * .8, .22, -.05))));
    });
    [seat, back, legL].forEach(im => { im.castShadow = !MOBILE; im.receiveShadow = true; scene.add(im); });
  }
  const balls = new Map();
  const placeLight = new THREE.PointLight("#fff1dc", 0, 60, 1.6); scene.add(placeLight);
  function updatePlaces(G) {
    const focus = G.foot || G.player, t = performance.now() / 1000;
    let near = null, nd = 1e9;
    placeGroups.forEach(o => { const d = Math.hypot(o.x - focus.x, o.y - focus.y); o.g3.visible = d < 4200; if (d < nd) { nd = d; near = o; } if (o.flag && o.g3.visible) o.flag.rotation.y = Math.PI + Math.sin(t * 2 + o.x) * .15; if (o.g3.visible) animDoors(o, t); });
    const k = Math.floor(t / 7);
    ledBoards.forEach(q => { const d = Math.hypot(q.b.x - focus.x, q.b.y - focus.y); q.g.visible = d < 4200; if (!q.g.visible) return; q.fA.material = ADS[(q.b.i + k) % ADS.length]; q.fB.material = ADS[(q.b.i + k + 3) % ADS.length]; });
    // nouvelle partie / retour au menu : les ballons des anciens matchs disparaissent (plus de ballons fantômes)
    for (const [g, m] of balls) if (!(G.games || []).includes(g)) { scene.remove(m); m.geometry.dispose(); m.material.dispose(); balls.delete(g); }
    (G.games || []).forEach(g => {
      let m = balls.get(g);
      if (!m) { m = new THREE.Mesh(new THREE.SphereGeometry(g.foot ? .11 : .12, 16, 12), new THREE.MeshStandardMaterial({ color: g.foot ? "#f4f4f2" : "#d9661f", roughness: .45 })); m.castShadow = !MOBILE; scene.add(m); balls.set(g, m); }
      const B = g.ball; m.visible = B.x !== undefined && Math.hypot(g.o.x - focus.x, g.o.y - focus.y) < 2500;
      if (m.visible) { m.position.set(B.x * S, B.z * S + (g.foot ? .11 : .12), B.y * S); m.rotation.x += (Math.abs(B.vu) + Math.abs(B.vv)) * S * .05; }
    });
    if (near && near.light && nd < 800) { placeLight.color.set(near.light); placeLight.position.set((near.x - near.nx * (near.d / 2 + 40)) * S, 5, (near.y - near.ny * (near.d / 2 + 40)) * S); placeLight.intensity = 1.4; } else placeLight.intensity = 0;
  }

  // ------------------------------------------------------------ Piétons (instanciés : 1 appel de dessin par partie du corps)
  const PEDMAX = 96;
  const SKIN = ["#5a3826", "#6b4430", "#7a4e36", "#8a5c40", "#4a2c1f", "#9a6a4c"];   // un peu plus clairs (v94)
  const WAX = ["#e8a317", "#1f7a8c", "#c0392b", "#8e44ad", "#16a085", "#d35400", "#2c3e50", "#f1c40f"];
  const SHIRT = ["#f4f4f2", "#1e3a8a", "#b91c1c", "#0f766e", "#f59e0b", "#374151", "#7c3aed", "#e11d48"];
  const PANTS = ["#1f2937", "#3f3f46", "#1e3a5f", "#4b3621", "#d6d3d1"];
  // tenues de ville coordonnées (haut, bas, chaussures) : couleurs qui vont ensemble, comme en vrai à Kinshasa
  const OUTFIT_M = [["#f4f1ea", "#1e3a5f", "#f5f5f5"], ["#1e3a8a", "#d6c7a1", "#5b3a1e"], ["#0f172a", "#e7e2d6", "#f5f5f5"], ["#7a1f2b", "#1f2937", "#111"],
    ["#e9d8a6", "#3b2a1e", "#3b2a1e"], ["#14532d", "#d6d3d1", "#f5f5f5"], ["#f8fafc", "#3f3f46", "#111"], ["#c2410c", "#1e293b", "#f5f5f5"], ["#334155", "#c8b68e", "#5b3a1e"], ["#111827", "#111827", "#e5e7eb"]];
  const OUTFIT_F = [["#f8f1e7", "#1e3a5f", "#c9a227"], ["#be123c", "#111827", "#111"], ["#fde68a", "#f8fafc", "#f5f5f5"], ["#0f766e", "#e7e2d6", "#5b3a1e"],
    ["#1f2937", "#c2410c", "#111"], ["#f5d0e1", "#334155", "#f5f5f5"], ["#ffffff", "#7c2d12", "#c9a227"], ["#6d28d9", "#1f2937", "#111"]];
  // tenue de ville (centre-ville) : costumes et tailleurs sombres, cravates
  const SUIT = ["#111a33", "#1b1d22", "#0d0e11", "#16264a", "#3b2a1e", "#262a31", "#b9a582", "#4b4f56", "#5a5e66"];
  const BAGC = new THREE.Color("#140d08").convertSRGBToLinear();
  const TIE = ["#8b1e2d", "#1e3a8a", "#b8860b", "#0f5132", "#5b2a86", "#c0392b"];
  const waxTex = canvasTex(64, 64, (c, w, h) => { c.fillStyle = "#fff"; c.fillRect(0, 0, w, h); c.fillStyle = "rgba(0,0,0,.35)"; for (let y = 0; y < h; y += 16) for (let x = (y / 16 % 2) * 8; x < w; x += 16) { c.beginPath(); c.arc(x, y, 5, 0, 6.3); c.fill(); } c.strokeStyle = "rgba(255,255,255,.6)"; c.lineWidth = 2; for (let y = 8; y < h; y += 16) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); } }, true);
  const pm = (o) => new THREE.MeshStandardMaterial(Object.assign({ roughness: .8 }, o));
  const cyl = (r1, r2, h, n, sx, sz) => { const g = new THREE.CylinderGeometry(r1, r2, h, n || 10); if (sx || sz) g.scale(sx || 1, 1, sz || 1); return g; };
  // visage peint (sourcils, nez, bouche) multiplié par la couleur de peau ; le centre de la texture regarde vers l'avant (+x)
  const faceTex = canvasTex(256, 128, (c, w, h) => {
    c.fillStyle = "#fff"; c.fillRect(0, 0, w, h);
    const cx = w / 2;
    c.fillStyle = "rgba(20,10,6,.75)"; [-1, 1].forEach(k => { c.beginPath(); c.ellipse(cx + k * 6.5, 55, 4.6, 1.3, k * -.12, 0, 6.3); c.fill(); });
    c.fillStyle = "rgba(40,20,12,.35)"; c.beginPath(); c.ellipse(cx, 71, 3.2, 2, 0, 0, 6.3); c.fill();
    c.fillStyle = "rgba(70,28,26,.85)"; c.beginPath(); c.ellipse(cx, 81, 6.5, 1.9, 0, 0, 6.3); c.fill();
    c.fillStyle = "rgba(25,10,8,.8)"; c.fillRect(cx - 6, 80.6, 12, .9);
  });
  function headGeo() { const g = new THREE.SphereGeometry(.115, 18, 14); g.scale(.95, 1.12, .86); return g; }
  const PART = {
    torso: new THREE.InstancedMesh(cyl(.15, .12, .6, 12, 1, 1.45), pm({}), PEDMAX),
    skirt: new THREE.InstancedMesh(cyl(.16, .3, .66, 12), pm({ map: waxTex }), PEDMAX),
    head: new THREE.InstancedMesh(headGeo(), pm({ roughness: .55, map: faceTex }), PEDMAX),
    nose: new THREE.InstancedMesh(new THREE.SphereGeometry(.024, 8, 6), pm({ roughness: .55 }), PEDMAX),
    eye: new THREE.InstancedMesh(new THREE.SphereGeometry(.019, 8, 6), pm({ color: "#f2ede6", roughness: .2 }), PEDMAX * 2),
    pupil: new THREE.InstancedMesh(new THREE.SphereGeometry(.011, 8, 6), pm({ color: "#120a06", roughness: .15 }), PEDMAX * 2),
    hand: new THREE.InstancedMesh(new THREE.SphereGeometry(.045, 8, 6), pm({ roughness: .6 }), PEDMAX * 2),
    wrap: new THREE.InstancedMesh(new THREE.SphereGeometry(.14, 10, 8), pm({ map: waxTex }), PEDMAX),
    hair: new THREE.InstancedMesh(new THREE.SphereGeometry(.12, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), pm({ color: "#120c0a", roughness: .9 }), PEDMAX),
    thigh: new THREE.InstancedMesh(cyl(.085, .066, .46, 8), pm({}), PEDMAX * 2),
    calf: new THREE.InstancedMesh(cyl(.064, .045, .44, 8), pm({}), PEDMAX * 2),
    shoe: new THREE.InstancedMesh(new THREE.BoxGeometry(.26, .08, .11), pm({ roughness: .5 }), PEDMAX * 2),
    arm: new THREE.InstancedMesh(cyl(.052, .042, .6, 8), pm({}), PEDMAX * 2),
    collar: new THREE.InstancedMesh(new THREE.BoxGeometry(.03, .16, .11), pm({ color: "#f4f4f2" }), PEDMAX),
    tie: new THREE.InstancedMesh(new THREE.BoxGeometry(.02, .3, .05), pm({ roughness: .4 }), PEDMAX),
    bag: new THREE.InstancedMesh(new THREE.BoxGeometry(.36, .26, .08), pm({ color: "#2a1a10", roughness: .4 }), PEDMAX),
  };
  for (const k in PART) { const im = PART[k]; im.frustumCulled = false; im.castShadow = !MOBILE; im.setColorAt(0, new THREE.Color()); im.count = 0; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(im); }
  // Les habits changent chaque jour (jour de jeu) : le corps (sexe, peau, taille) reste le même,
  // seule la tenue est retirée au sort avec le numéro du jour. Les uniformes (police, maillots) restent.
  let LOOK_DAY = 0;
  const SUNDAY_SUIT = ["#f4f1e8", "#d8cdb4", "#9fb7d8", "#7a7f88", "#111a33", "#1b1d22", "#5b2a86"];
  const SUNDAY_WAX = ["#e8a317", "#1f7a8c", "#c0392b", "#8e44ad", "#16a085", "#d35400", "#f1c40f", "#1e3a8a"];
  const SAT_TOP = ["#f4f4f2", "#f59e0b", "#e11d48", "#22c55e", "#0ea5e9", "#a855f7", "#111827", "#facc15"];
  const SAT_LOW = ["#1e3a5f", "#2b4c7e", "#d6d3d1", "#111827", "#4b3621"];
  const PLAYER_TOP = ["#ff5a1f", "#f4f4f2", "#1e3a8a", "#0f766e", "#b91c1c", "#f59e0b", "#7c3aed", "#14532d"];
  const pedLook = q => {
    if (q.lookC && q.lookDay === LOOK_DAY) return q.lookC;
    if (q.story === "plamedie-lutumba") { // personnage scénarisé : tenue fixe de sa fiche (wax bleu canard, jupe longue noire unie, baskets blanches)
      const L = q.lookC = { woman: true, story: true, solidLow: true, skin: new THREE.Color("#7a4e36"), top: new THREE.Color("#0f766e"), low: new THREE.Color("#141416"), wrap: null, sleeve: false, h: 1.0, shoe: new THREE.Color("#f2f2f2") }; q.lookDay = LOOK_DAY;
      const lin = c => c && c.clone().convertSRGBToLinear(); L.fb = { skin: lin(L.skin), top: lin(L.top), low: lin(L.low), wrap: null, shoe: lin(L.shoe) }; return L;
    }
    q.lookDay = LOOK_DAY;
    if (q.lookSeed === undefined) q.lookSeed = ((q.look || 0) * 2654435761 + (q.staff ? 99 : 0) + Math.floor((q.x0 || q.x || 0) * 7)) >>> 0;   // fixé une fois : le corps ne change pas quand il se déplace
    let h = q.lookSeed; const r = () => ((h = (h * 1103515245 + 12345) >>> 0) / 4294967296);
    let hd = (h ^ Math.imul(LOOK_DAY + 1, 2246822519)) >>> 0; const rd = () => ((hd = (hd * 1103515245 + 12345) >>> 0) / 4294967296); rd(); rd();
    if (q.kit) { // joueurs de foot / basket : maillot de l'équipe, short
      q.lookC = { woman: false, skin: new THREE.Color(SKIN[(r() * SKIN.length) | 0]), top: new THREE.Color(q.kit[0]), low: new THREE.Color(q.kit[1]), wrap: null, sleeve: false, h: .96 + r() * .1, shoe: new THREE.Color(["#111", "#f5f5f5", "#e11d48"][(r() * 3) | 0]) };
      const L = q.lookC, lin = c => c && c.clone().convertSRGBToLinear();
      L.fb = { skin: lin(L.skin), top: lin(L.top), low: lin(L.low), wrap: null, shoe: lin(L.shoe) };
      return L;
    }
    const w0 = r(), woman = q.fem !== undefined ? !!q.fem : q.player ? false : w0 < (q.cop ? .25 : q.vendor || q.market ? .75 : .48);
    if (q.cop) { // police nationale : uniforme bleu marine, béret
      q.lookC = { woman, cop: true, skin: new THREE.Color(SKIN[(r() * SKIN.length) | 0]), top: new THREE.Color("#22345c"), low: new THREE.Color("#1a2744"), wrap: null, sleeve: true, h: .98 + r() * .08, shoe: new THREE.Color("#0b0b0d"), biz: false };
      const L = q.lookC, lin = c => c && c.clone().convertSRGBToLinear();
      L.fb = { skin: lin(L.skin), top: lin(L.top), low: lin(L.low), wrap: null, shoe: lin(L.shoe) };
      return L;
    }
    if (q.lookBiz === undefined) q.lookBiz = !q.player && !q.staff && !q.vendor && ((((q.look || 0) * 7919 + Math.floor((q.x0 || q.x) * 3)) >>> 0) % 100) < (window.TWOLIFE_WALK ? 40 : 18);
    const biz = q.lookBiz;   // le métier (tenue de bureau) ne change pas d'un jour à l'autre, seule la couleur du costume
    const fin = (L, wrap) => { const lin = c => c && c.clone().convertSRGBToLinear(); L.fb = { skin: lin(L.skin), top: lin(L.top), low: lin(L.low), wrap: wrap ? lin(L.wrap) : null, shoe: lin(L.shoe), tie: lin(L.tie) }; return L; };
    // jour de la semaine (jour 0 du calendrier = jeudi) : 6 = samedi, 0 = dimanche
    const wd = (((LOOK_DAY + 4) % 7) + 7) % 7, civil = !q.staff && !q.vendor;
    if (wd === 0 && civil) { // dimanche : tenue du culte, on s'habille bien pour l'église
      const skin = SKIN[(r() * SKIN.length) | 0], tall = .94 + r() * .12; r();
      if (woman) { // ensemble en pagne assorti (haut, jupe et foulard du même tissu) ou robe blanche
        const white = rd() < .25, c = white ? "#f6f3ec" : SUNDAY_WAX[(rd() * SUNDAY_WAX.length) | 0];
        q.lookC = { woman, sunday: true, skin: new THREE.Color(skin), top: new THREE.Color(c), low: new THREE.Color(c), wrap: new THREE.Color(white ? "#f6f3ec" : c), sleeve: true, h: tall, shoe: new THREE.Color(rd() < .5 ? "#0e0e10" : "#c9a227") };
        return fin(q.lookC, true);
      }
      if (q.player || rd() < .7) { // costume clair ou sombre, cravate
        const suit = SUNDAY_SUIT[(rd() * SUNDAY_SUIT.length) | 0];
        q.lookC = { woman, biz: true, sunday: true, skin: new THREE.Color(skin), top: new THREE.Color(suit), low: new THREE.Color(suit), wrap: null, sleeve: true, h: tall, shoe: new THREE.Color(rd() < .6 ? "#0e0e10" : "#5b3a1e"), tie: new THREE.Color(TIE[(rd() * TIE.length) | 0]), bag: false };
        return fin(q.lookC);
      }
      q.lookC = { woman, sunday: true, skin: new THREE.Color(skin), top: new THREE.Color("#f6f3ec"), low: new THREE.Color(PANTS[(rd() * 3) | 0]), wrap: null, sleeve: true, h: tall, shoe: new THREE.Color("#0e0e10") };
      return fin(q.lookC);
    }
    if (wd === 6 && civil) { // samedi : détente, sorties et fêtes (même les gens de bureau quittent le costume)
      const skin = SKIN[(r() * SKIN.length) | 0], tall = .94 + r() * .12; r();
      q.lookC = { woman, saturday: true, skin: new THREE.Color(skin),
        top: new THREE.Color(q.player ? PLAYER_TOP[LOOK_DAY % PLAYER_TOP.length] : woman && rd() < .85 ? WAX[(rd() * WAX.length) | 0] : SAT_TOP[(rd() * SAT_TOP.length) | 0]),
        low: new THREE.Color(woman ? WAX[(rd() * WAX.length) | 0] : SAT_LOW[(rd() * SAT_LOW.length) | 0]),
        wrap: woman && rd() < .7 ? new THREE.Color(WAX[(rd() * WAX.length) | 0]) : null,
        sleeve: rd() < .3, h: tall, shoe: new THREE.Color(["#f5f5f5", "#f5f5f5", "#111", "#e11d48", "#1d4ed8"][(rd() * 5) | 0]) };
      return fin(q.lookC, true);
    }
    if (biz) {
      const skin = SKIN[(r() * SKIN.length) | 0], tall = .94 + r() * .12, bag = r() < .55, suit = SUIT[(rd() * SUIT.length) | 0];
      q.lookC = { woman, biz: true, skin: new THREE.Color(skin), top: new THREE.Color(suit), low: new THREE.Color(woman && rd() < .5 ? SUIT[(rd() * SUIT.length) | 0] : suit), wrap: null,
        sleeve: true, h: tall, shoe: new THREE.Color(rd() < .7 ? "#0e0e10" : "#3b2414"), tie: new THREE.Color(woman ? "#f4f4f2" : TIE[(rd() * TIE.length) | 0]), bag };
      const L = q.lookC, lin = c => c && c.clone().convertSRGBToLinear();
      L.fb = { skin: lin(L.skin), top: lin(L.top), low: lin(L.low), wrap: null, shoe: lin(L.shoe), tie: lin(L.tie) };
      return L;
    }
    const skin = SKIN[(r() * SKIN.length) | 0], tall = .94 + r() * .12; r();
    q.lookC = {
      woman, skin: new THREE.Color(skin),
      top: new THREE.Color(q.player ? PLAYER_TOP[LOOK_DAY % PLAYER_TOP.length] : q.staff ? "#14161c" : woman && rd() < .6 ? WAX[(rd() * WAX.length) | 0] : SHIRT[(rd() * SHIRT.length) | 0]),
      low: new THREE.Color(q.staff ? "#14161c" : woman ? WAX[(rd() * WAX.length) | 0] : PANTS[(rd() * PANTS.length) | 0]),
      wrap: woman && rd() < .55 ? new THREE.Color(WAX[(rd() * WAX.length) | 0]) : null,
      sleeve: rd() < .5, h: tall, shoe: new THREE.Color(["#111", "#f5f5f5", "#5b3a1e", "#1d4ed8"][(rd() * 4) | 0]),
    };
    // v94 : la moitié des passants (hors joueur, personnel, femmes en wax) porte une tenue de ville coordonnée
    if (!q.player && !q.staff && rd() < .6) {
      const O = woman ? OUTFIT_F : OUTFIT_M, o = O[(rd() * O.length) | 0];
      if (!woman || !q.lookC.wrap) { q.lookC.top.set(o[0]); q.lookC.low.set(o[1]); q.lookC.shoe.set(o[2]); q.lookC.sleeve = rd() < .6; }
    }
    // mêmes couleurs en espace linéaire pour les silhouettes simplifiées (sinon la peau sort beige à l'écran)
    const L = q.lookC, lin = c => c && c.clone().convertSRGBToLinear();
    L.fb = { skin: lin(L.skin), top: lin(L.top), low: lin(L.low), wrap: lin(L.wrap), shoe: lin(L.shoe) };
    return q.lookC;
  };
  // ------------------------------------------------------------ Personnages réalistes (Blender + MakeHuman CC0, riggés et animés)
  // Les piétons les plus proches de la caméra (et le chauffeur à pied) utilisent des modèles humains
  // animés ; les plus lointains gardent la version instanciée, bien plus légère.
  const HUM = { ready: false, tpl: {}, clips: {}, pool: {}, byPed: new Map(), max: MOBILE ? 12 : 24, range: MOBILE ? 55 : 75 };
  const BONE_SET = new Set(["Root", "pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head", "clavicle_l", "clavicle_r", "upperarm_l", "upperarm_r", "lowerarm_l", "lowerarm_r", "hand_l", "hand_r", "thigh_l", "thigh_r", "calf_l", "calf_r", "foot_l", "foot_r", "ball_l", "ball_r"]);
  const realName = n => (BONE_SET.has(n) ? n : BONE_SET.has(n.replace(/_\d+$/, "")) ? n.replace(/_\d+$/, "") : n);
  if (THREE.GLTFLoader && THREE.SkeletonUtils) {
    const ld = new THREE.GLTFLoader();
    if (window.MeshoptDecoder) ld.setMeshoptDecoder(window.MeshoptDecoder);
    ld.load("assets/models/humans" + (window.ZBOSS_MODEL_EXT || ".glb"), gl => {
      const owner = {};
      gl.scene.traverse(o => { if (o.userData && o.userData.variant) o.traverse(b => { if (b.isBone) owner[b.name] = o; }); });
      gl.scene.children.slice().forEach(r => {
        if (!r.userData.variant) return;
        r.traverse(o => {
          if (o.isBone) o.name = realName(o.name);
          if (o.isMesh) { o.castShadow = !MOBILE; o.frustumCulled = false; if (o.material) o.material = humPBR(o.material); }
        });
        HUM.tpl[r.userData.variant] = r; HUM.pool[r.userData.variant] = [];
      });
      gl.animations.forEach(c => {
        let own = null;
        c.tracks.forEach(t => { const i = t.name.indexOf("."), node = t.name.slice(0, i); if (!own && owner[node]) own = owner[node]; t.name = realName(node) + t.name.slice(i); });
        const base = own && own.getObjectByName("pelvis");
        // une copie par personnage : la translation du bassin est recalée sur sa propre taille
        for (const v in HUM.tpl) {
          const cc = c.clone(), pv = HUM.tpl[v].getObjectByName("pelvis");
          if (base && pv) cc.tracks.forEach(t => { if (t.name === "pelvis.position") for (let i = 0; i < t.values.length; i += 3) { t.values[i] += pv.position.x - base.position.x; t.values[i + 1] += pv.position.y - base.position.y; t.values[i + 2] += pv.position.z - base.position.z; } });
          (HUM.clips[v] = HUM.clips[v] || {})[c.name] = cc;
        }
      });
      HUM.ready = Object.keys(HUM.tpl).length > 0;
    }, undefined, () => { HUM.ready = false; });
  }
  // matériaux physiques des personnages (v72) : peau légèrement satinée, tissus avec trame et reflet doux,
  // chaussures cirées, cheveux avec reflet ; une trame procédurale donne du relief aux vêtements
  const WEAVE = (() => { const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d"); const d = x.createImageData(128, 128);
    for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) { const k = (j * 128 + i) * 4, wv = Math.sin(i * 1.57) * .5 + Math.sin(j * 1.57 + (i % 8 < 4 ? 1.57 : 0)) * .5, n = (Math.random() - .5) * .25;
      d.data[k] = 128 + (wv + n) * 26; d.data[k + 1] = 128 + (Math.cos(j * 1.57) * .5 + n) * 26; d.data[k + 2] = 255; d.data[k + 3] = 255; }
    x.putImageData(d, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(10, 10); return t; })();
  const SKIN_BUMP = (() => { const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d"); const d = x.createImageData(128, 128);
    for (let k = 0; k < d.data.length; k += 4) { const n = (Math.random() - .5) * 16; d.data[k] = 128 + n; d.data[k + 1] = 128 + (Math.random() - .5) * 16; d.data[k + 2] = 255; d.data[k + 3] = 255; }
    x.putImageData(d, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(24, 24); return t; })();
  // cheveux crépus courts : petites boucles serrées en relief (texture procédurale répétée)
  const HAIR_COIL = (() => { const N = 128, c = document.createElement("canvas"); c.width = c.height = N; const x = c.getContext("2d"); const h = new Float32Array(N * N);
    for (let k = 0; k < 700; k++) { const cx = Math.random() * N, cy = Math.random() * N, r = 1.5 + Math.random() * 2.2;
      for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) { const d = Math.hypot(i, j) / r; if (d < 1) { const X = (Math.floor(cx) + i + N) % N, Y = (Math.floor(cy) + j + N) % N; h[Y * N + X] = Math.max(h[Y * N + X], Math.sqrt(1 - d * d)); } } }
    const d = x.createImageData(N, N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const k = (j * N + i) * 4, gx = h[j * N + (i + 1) % N] - h[j * N + (i + N - 1) % N], gy = h[((j + 1) % N) * N + i] - h[((j + N - 1) % N) * N + i];
      d.data[k] = 128 - gx * 90; d.data[k + 1] = 128 + gy * 90; d.data[k + 2] = 255; d.data[k + 3] = 255; }
    x.putImageData(d, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(36, 36); return t; })();
  let DENIM_MAP = null;
  function humPBR(m) {
    const name = (m.name || "").replace(/\..*$/, "");
    if (!m.isMeshStandardMaterial || name === "eye") { if (m.isMeshStandardMaterial) { m.roughness = .08; m.envMapIntensity = 1.2; } return m; }
    const P = new THREE.MeshPhysicalMaterial({ name: m.name, map: m.map, color: m.color, skinning: true, roughness: m.roughness, metalness: 0, transparent: m.transparent, alphaTest: m.alphaTest, side: m.side });
    if (name === "skin" || name === "face") {
      // v92 : cartes du glb (pores, rides, sourcils / zone T et lèvres brillantes) ; sinon relief procédural
      if (m.normalMap) { P.normalMap = m.normalMap; P.normalScale.copy(m.normalScale); P.roughnessMap = m.roughnessMap; P.roughness = 1; }
      else { P.roughness = .5; P.normalMap = SKIN_BUMP; P.normalScale.set(.12, .12); }
      P.clearcoat = .06; P.clearcoatRoughness = .5; P.envMapIntensity = .5; P.sheen = new THREE.Color(.1, .085, .075);
    }
    else if (name === "shirt" || name === "pants" || name === "wax") {
      P.roughness = name === "pants" ? .78 : .85; P.normalMap = WEAVE; P.normalScale.set(.35, .35); P.sheen = new THREE.Color(.12, .12, .12); P.envMapIntensity = .35;
      // v99 : cartes cuites dans le glb (plis, coutures, surpiqûres, col côtelé, poches ; occlusion + rugosité)
      if (m.normalMap) { P.normalMap = m.normalMap; P.normalScale.copy(m.normalScale); }
      if (m.roughnessMap) { P.roughnessMap = m.roughnessMap; P.roughness = 1; }
      if (m.aoMap) { P.aoMap = m.aoMap; P.aoMapIntensity = 1; }
      if (name === "pants" && P.map) DENIM_MAP = P.map;   // trame de denim (retirée en jeu pour les pantalons de ville unis)
    }
    else if (name === "shoes") {
      P.roughness = .32; P.clearcoat = .5; P.clearcoatRoughness = .25; P.envMapIntensity = .9;
      // v99 : semelle mate, lacets, surpiqûres (cartes du glb) ; cuir moins « plastique »
      if (m.normalMap) { P.normalMap = m.normalMap; P.normalScale.copy(m.normalScale); P.clearcoat = .2; P.clearcoatRoughness = .4; P.envMapIntensity = .7; }
      if (m.roughnessMap) { P.roughnessMap = m.roughnessMap; P.roughness = .85; }
      if (m.aoMap) { P.aoMap = m.aoMap; P.aoMapIntensity = 1; }
    }
    else if (/^hair/.test(name)) { P.roughness = .55; P.sheen = new THREE.Color(.25, .22, .2); P.envMapIntensity = .5; if (m.normalMap) { P.normalMap = m.normalMap; P.normalScale.copy(m.normalScale); P.sheen = new THREE.Color(.06, .05, .045); P.roughness = Math.max(.62, m.roughness); P.envMapIntensity = .3; } else { P.normalMap = HAIR_COIL; P.normalScale.set(.9, .9); } }
    return P;
  }
  // accessoires du personnage du joueur : montre, sac à dos, smartphone à la main quand il s'arrête
  function playerKit(h) {
    const B = boneMap(h); if (h.kit || !B.hand_l || !B.spine_03) return;
    h.obj.updateMatrixWorld(true);
    const inv = b => 1 / (b.getWorldScale(humV1).x || 1);
    const metal = new THREE.MeshStandardMaterial({ color: "#c9ccd2", metalness: 1, roughness: .22 });
    const watch = new THREE.Group(), si = inv(B.hand_l);
    const band = new THREE.Mesh(new THREE.TorusGeometry(.036, .009, 8, 20), new THREE.MeshStandardMaterial({ color: "#151515", roughness: .5 })); band.rotation.y = Math.PI / 2; watch.add(band);
    const face = new THREE.Mesh(new THREE.CylinderGeometry(.017, .017, .008, 20), metal); face.rotation.z = Math.PI / 2; face.position.x = .04; watch.add(face);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(.014, 20), new THREE.MeshPhysicalMaterial({ color: "#0b1d33", roughness: .05, clearcoat: 1, metalness: .2 })); glass.rotation.y = Math.PI / 2; glass.position.x = .0445; watch.add(glass);
    watch.scale.setScalar(si); watch.position.set(0, -.02 * si, 0); B.hand_l.add(watch);
    // sac à dos (v99) : même sac gris à poche avant jaune, mais en volume : coins arrondis, face rembourrée,
    // passepoil, fermetures éclair avec tirettes, poignée, bretelles matelassées qui passent sur les épaules
    const pack = new THREE.Group(), cloth = new THREE.MeshPhysicalMaterial({ color: "#1d2b3a", roughness: .7, sheen: new THREE.Color(.1, .1, .12), normalMap: WEAVE, normalScale: new THREE.Vector2(.4, .4) });
    const trim = new THREE.MeshStandardMaterial({ color: "#101820", roughness: .8 }), yel = new THREE.MeshPhysicalMaterial({ color: "#e8a317", roughness: .6, sheen: new THREE.Color(.12, .1, .05), normalMap: WEAVE, normalScale: new THREE.Vector2(.3, .3) });
    const PW = .3, PH = .38, PD = .12, PUFF = .03;
    // point de la surface d'une boîte -> sac arrondi (rayon r), haut rétréci, face extérieure (-z) bombée
    const packPt = (x, y, z, r, w, hh, d, puff, out) => {
      const ix = Math.max(-w / 2 + r, Math.min(w / 2 - r, x)), iy = Math.max(-hh / 2 + r, Math.min(hh / 2 - r, y)), iz = Math.max(-d / 2 + r, Math.min(d / 2 - r, z));
      let nx = x - ix, ny = y - iy, nz = z - iz; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      let px = ix + nx * r, py = iy + ny * r, pz = iz + nz * r;
      const ty = Math.max(0, (py - (hh / 2 - .12)) / .12); px *= 1 - .22 * ty * ty;                    // haut arrondi en dôme
      const u = Math.max(0, 1 - (px / (w / 2)) ** 2) * Math.max(0, 1 - (py / (hh / 2)) ** 2);
      if (pz < 0) pz -= puff * u * Math.min(1, -pz / (d / 2));                                          // rembourrage
      if (out) out.set(nx, ny, nz);
      return [px, py, pz];
    };
    const softBox = (w, hh, d, r, puff, sx, sy, sz) => {
      const g = new THREE.BoxGeometry(w, hh, d, sx, sy, sz), p = g.attributes.position, n = g.attributes.normal, nv = new THREE.Vector3();
      for (let k = 0; k < p.count; k++) { const q = packPt(p.getX(k), p.getY(k), p.getZ(k), r, w, hh, d, puff, nv); p.setXYZ(k, q[0], q[1], q[2]); n.setXYZ(k, nv.x, nv.y, nv.z); }
      return g;
    };
    const ribbon = (pts, w, th, n, closed) => {   // bande souple (section elliptique) le long d'une courbe
      const c = new THREE.CatmullRomCurve3(pts, !!closed), M = 8, pos = [], idx = [], side0 = new THREE.Vector3(1, 0, 0), T = new THREE.Vector3(), S = new THREE.Vector3(), N = new THREE.Vector3(), P = new THREE.Vector3();
      for (let i = 0; i <= n; i++) {
        c.getPointAt(i / n, P); c.getTangentAt(i / n, T);
        S.copy(side0).addScaledVector(T, -side0.dot(T)).normalize(); N.crossVectors(T, S).normalize();
        for (let j = 0; j < M; j++) { const a = j / M * Math.PI * 2; pos.push(P.x + S.x * Math.cos(a) * w / 2 + N.x * Math.sin(a) * th / 2, P.y + S.y * Math.cos(a) * w / 2 + N.y * Math.sin(a) * th / 2, P.z + S.z * Math.cos(a) * w / 2 + N.z * Math.sin(a) * th / 2); }
      }
      for (let i = 0; i < n; i++) for (let j = 0; j < M; j++) { const a = i * M + j, b = i * M + (j + 1) % M; idx.push(a, a + M, b, b, a + M, b + M); }
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
    };
    const onPack = (x, y, z, off) => { const nv = new THREE.Vector3(), q = packPt(x, y, z, .045, PW, PH, PD, PUFF, nv); return new THREE.Vector3(q[0], q[1], q[2]).addScaledVector(nv, off); };
    const body = new THREE.Mesh(softBox(PW, PH, PD, .045, PUFF, 8, 10, 4), cloth); pack.add(body);
    // passepoil sombre le long de l'arête côté dos, fermeture éclair principale sur l'arête extérieure du haut
    const rim = []; for (let i = 0; i < 48; i++) { const a = i / 48 * Math.PI * 2; rim.push(onPack(Math.cos(a) * PW, Math.sin(a) * PH, PD / 2 - .014, .002)); }
    pack.add(new THREE.Mesh(ribbon(rim, .008, .008, 96, true), trim));
    const zp = []; for (let i = 0; i <= 24; i++) { const a = Math.PI * i / 24; zp.push(onPack(-Math.cos(a) * PW * .75, -PH * .12 + (PH * .9) * Math.sin(a), -PD / 2 + .014, .003)); }
    pack.add(new THREE.Mesh(ribbon(zp, .016, .006, 48), trim));
    const pull = (p0, rot) => { const g = new THREE.Group(); const sl = new THREE.Mesh(new THREE.BoxGeometry(.016, .01, .012), metal); g.add(sl);
      const tab = new THREE.Mesh(new THREE.BoxGeometry(.01, .034, .004), trim); tab.position.set(0, -.02, -.006); tab.rotation.x = .25; g.add(tab); g.position.copy(p0); g.rotation.z = rot; return g; };
    pack.add(pull(zp[16], -.6)); pack.add(pull(zp[19], -.9));
    // poche avant jaune (arrondie et bombée) avec sa fermeture et sa tirette
    const pk = new THREE.Mesh(softBox(.22, .15, .04, .022, .012, 6, 5, 2), yel), pkZ = -(PD / 2 + PUFF * .78) + .006;
    pk.position.set(0, -.08, pkZ); pack.add(pk);
    const pz = []; for (let i = 0; i <= 12; i++) { const x = -.085 + .17 * i / 12; pz.push(new THREE.Vector3(x, -.08 + .055 - Math.abs(x) * .05, pkZ - .022 - .012 * (1 - (x / .11) ** 2))); }
    pack.add(new THREE.Mesh(ribbon(pz, .012, .005, 24), trim)); pack.add(pull(pz[9].clone().add(new THREE.Vector3(0, 0, -.004)), 0));
    // poignée sur le dessus
    const hd = []; for (let i = 0; i <= 10; i++) { const a = Math.PI * i / 10; hd.push(new THREE.Vector3(-Math.cos(a) * .045, PH / 2 + .002 + Math.sin(a) * .035, .0)); }
    pack.add(new THREE.Mesh(ribbon(hd, .022, .008, 20), trim));
    // bretelles matelassées : du haut du sac, par-dessus l'épaule, jusque sur la poitrine (avec boucle de réglage)
    [-1, 1].forEach(k => {
      const P = [[.03, .12], [.035, .21], [.045, .31], [.07, .37], [.115, .415], [.175, .418], [.235, .368], [.285, .295], [.328, .21], [.335, .11], [.328, .05]]
        .map(([z, y], i) => new THREE.Vector3(k * (.078 + i * .0035), y, z));
      pack.add(new THREE.Mesh(ribbon(P, .05, .014, 48), trim));
      const bk = new THREE.Mesh(new THREE.BoxGeometry(.04, .012, .008), metal); bk.position.set(k * .113, .13, .347); bk.rotation.x = -.1; pack.add(bk);
      const web = [new THREE.Vector3(k * .113, .13, .345), new THREE.Vector3(k * .115, .07, .342), new THREE.Vector3(k * .118, .02, .33)];
      pack.add(new THREE.Mesh(ribbon(web, .028, .004, 8), trim));
    });
    pack.traverse(o => { if (o.isMesh) o.castShadow = !MOBILE; });
    h.packG = pack;
    // le sac est accroché à l'os spine_03 (il suit l'inclinaison et la rotation du buste) ; repère pris dans la pose de repos du modèle
    // (os du gabarit, jamais animé), contre le dos, 3 cm sous l'os et 12,5 cm derrière (mesuré sur le modèle m1)
    { const tb = [], cb = []; if (HUM.tpl[h.v]) HUM.tpl[h.v].traverse(o => { if (o.isBone) tb.push(o); }); h.obj.traverse(o => { if (o.isBone) cb.push(o); });
      const saved = cb.map(o => [o.position.clone(), o.quaternion.clone(), o.scale.clone()]), rest = tb.length === cb.length;
      if (rest) { cb.forEach((o, i) => { o.position.copy(tb[i].position); o.quaternion.copy(tb[i].quaternion); o.scale.copy(tb[i].scale); }); h.obj.updateMatrixWorld(true); }
      // os -> repère du personnage, en composant les matrices locales (indépendant de la position dans le monde)
      const s3 = B.spine_03, S3 = new THREE.Matrix4(); for (let o = s3; o && o !== h.obj; o = o.parent) { o.updateMatrix(); S3.premultiply(o.matrix); }
      const pl = new THREE.Vector3().setFromMatrixPosition(S3).add(new THREE.Vector3(0, -.03, -.125));
      h.packA = true; pack.matrixAutoUpdate = false; pack.matrix.copy(S3.clone().invert().multiply(new THREE.Matrix4().makeTranslation(pl.x, pl.y, pl.z))); s3.add(pack);
      if (rest) { cb.forEach((o, i) => { o.position.copy(saved[i][0]); o.quaternion.copy(saved[i][1]); o.scale.copy(saved[i][2]); }); h.obj.updateMatrixWorld(true); } }
    // smartphone (verre et cadre métal) dans la main droite à l'arrêt
    const ph = new THREE.Group(); ph.add(new THREE.Mesh(new THREE.BoxGeometry(.075, .155, .009), new THREE.MeshStandardMaterial({ color: "#2a2d33", metalness: .9, roughness: .3 })));
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(.068, .146), new THREE.MeshBasicMaterial({ color: "#7fb6ff" })); scr.position.z = .0051; ph.add(scr);
    h.phone = ph; scene.add(ph);
    h.kit = [watch, pack, ph];
  }
  function dropKit(h) { if (!h.kit) return; h.kit.forEach(o => { if (o.parent) o.parent.remove(o); }); h.kit = null; h.packG = h.phone = h.packA = null; }
  // regard et respiration : la tête suit ce qui est intéressant à côté (un passant, le joueur), le buste respire
  const lkQ = new THREE.Quaternion(), lkQ2 = new THREE.Quaternion(), lkUp = new THREE.Vector3(0, 1, 0), lkV = new THREE.Vector3();
  function turnBone(b, yaw) {
    if (!b || !b.parent || !yaw) return;
    b.getWorldQuaternion(lkQ); lkQ2.setFromAxisAngle(lkUp, yaw); lkQ.premultiply(lkQ2);
    b.parent.getWorldQuaternion(lkQ2); b.quaternion.copy(lkQ2.invert().multiply(lkQ)); b.updateMatrixWorld(true);
  }
  function lifeMotion(h, q, list, dt, moving) {
    const B = boneMap(h), t = performance.now() / 1000 + (h.phase || (h.phase = Math.random() * 9));
    h.obj.updateMatrixWorld(true);
    if (!moving && B.spine_03) { const br = Math.sin(t * 1.7) * .018; B.spine_03.rotation.x += br; B.spine_03.updateMatrixWorld(true); }
    // cible du regard : le plus proche à moins de 6 m devant (le joueur attire le regard des passants)
    if (!h.lookAt || (h.lookT = (h.lookT || 0) - dt) < 0) {
      h.lookT = 1.2 + Math.random() * 2; h.lookAt = null; let best = 36;
      for (const o of list) { if (o === q || o.inside !== q.inside) continue; const d = ((o.x - q.x) ** 2 + (o.y - q.y) ** 2) * S * S * (o.player ? .5 : 1); if (d < best && d > .3) { best = d; h.lookAt = o; } }
    }
    let want = 0;
    // tête (30/11) : le signe était inversé (les passants tournaient la tête du mauvais côté, à l'opposé de la personne regardée).
    // rotation du modèle = PI/2 - q.a : pour regarder la cible, la tête tourne de (q.a - angle de la cible).
    if (h.lookAt && q.state !== "sit" && q.state !== "down" && q.state !== "dance") { const a = Math.atan2(h.lookAt.y - q.y, h.lookAt.x - q.x); want = angDiff(a, q.a); if (Math.abs(want) > 1.4) want = 0; want = Math.max(-.9, Math.min(.9, want)); }
    // 30/11 soir : l'utilisateur trouve les têtes qui tournent peu professionnelles. La tête reste droite, dans l'axe du corps
    // (on garde le calcul pour le réactiver un jour avec window.ZBOSS_HEADLOOK = true).
    if (!window.ZBOSS_HEADLOOK) { h.yaw = 0; return; }
    h.yaw = (h.yaw || 0) + (want - (h.yaw || 0)) * Math.min(1, dt * 2.2);
    turnBone(B.neck_01, h.yaw * .4); turnBone(B.head, h.yaw * .6);
  }
  const MEN = ["m1", "m2", "m3", "m4"], WOMEN = ["f1", "f2", "f3"];
  function humInstance(v) {
    const pool = HUM.pool[v];
    let h = pool.find(x => !x.ped);
    if (!h) {
      const obj = THREE.SkeletonUtils.clone(HUM.tpl[v]);
      obj.position.set(0, 0, 0);
      const mats = {};
      obj.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); mats[o.material.name.replace(/\..*$/, "")] = o.material; o.castShadow = !MOBILE; o.frustumCulled = false; } });
      const restLA = {}; obj.traverse(b => { if (b.isBone) { const n = realName(b.name); if (n === "lowerarm_l" || n === "lowerarm_r") restLA[n.slice(-1)] = b.quaternion.clone(); if (n === "upperarm_l" || n === "upperarm_r") restLA["u" + n.slice(-1)] = b.quaternion.clone(); } });
      const mixer = new THREE.AnimationMixer(obj), acts = {};
      for (const k in HUM.clips[v]) acts[k] = mixer.clipAction(HUM.clips[v][k]);
      const blob = new THREE.Mesh(BLOB_GEO, BLOB_MAT); blob.scale.set(.85, 1, .85); blob.position.y = .01; blob.renderOrder = 1; obj.add(blob);
      h = { v, obj, mats, mixer, acts, cur: null, ped: null, blob, restLA };
      pool.push(h);
    }
    return h;
  }
  function humPlay(h, name, ts) {
    const a = h.acts[name] || h.acts.idle;
    if (!a) return;
    a.timeScale = ts;
    if (h.cur === a) return;
    a.reset().play();
    if (h.cur) a.crossFadeFrom(h.cur, .25, false);
    h.cur = a;
  }
  // pose assise : on oriente les os (cuisses à l'horizontale, mollets vers le bas, mains sur les genoux)
  const sv1 = new THREE.Vector3(), sv2 = new THREE.Vector3(), sq1 = new THREE.Quaternion(), sq2 = new THREE.Quaternion(), sq3 = new THREE.Quaternion(), sDir = new THREE.Vector3();
  function boneMap(h) { if (!h.bones) { h.bones = {}; h.obj.traverse(b => { if (b.isBone) h.bones[realName(b.name)] = b; }); } return h.bones; }
  function aimBone(bone, child, dir) {
    if (!bone || !child || !bone.parent) return;
    bone.updateMatrixWorld(true);
    const a = bone.getWorldPosition(sv1), b = child.getWorldPosition(sv2).sub(a).normalize();
    sq1.setFromUnitVectors(b, dir);
    bone.getWorldQuaternion(sq2); bone.parent.getWorldQuaternion(sq3);
    bone.quaternion.copy(sq3.invert().multiply(sq1.multiply(sq2)));
    bone.updateMatrixWorld(true);
  }
  // coudes (30/11) : les clips du modèle faisaient tourner l'avant-bras (coude vers l'extérieur, main qui pivote).
  // Après l'animation, on repart de l'avant-bras au repos (sans torsion) et on le plie seulement vers l'avant,
  // dans le plan du bras et de la direction de marche : ~10° à l'arrêt, ~22° en marchant, ~75° en courant.
  const eU = new THREE.Vector3(), eF = new THREE.Vector3(), eD = new THREE.Vector3(), eO = new THREE.Vector3(), eL = new THREE.Vector3();
  function elbowFix(h) {
    if (!h.restLA || !h.cur || window.__noElbowFix) return;
    const B = boneMap(h), run = h.cur === h.acts.run, walk = h.cur === h.acts.walk;
    const ry = h.obj.rotation.y;
    h.obj.updateMatrixWorld(true);
    const op = h.obj.getWorldPosition(eO), lat = eL.set(Math.cos(ry), 0, -Math.sin(ry));
    ["l", "r"].forEach((s, i) => {
      const ua = B["upperarm_" + s], la = B["lowerarm_" + s], hd = B["hand_" + s]; if (!ua || !la || !hd || !h.restLA[s]) return;
      // bras : on garde seulement le balancement avant/arrière du clip (le clip écartait les bras sur les côtés en courant),
      // bras près du corps, sans torsion de l'épaule
      if (h.restLA["u" + s]) {
        ua.getWorldPosition(eU); la.getWorldPosition(eD); eD.sub(eU).normalize();
        eF.set(Math.sin(ry), 0, Math.cos(ry));
        const lim = (run ? 38 : 28) * Math.PI / 180, sw = Math.max(-lim, Math.min(lim, Math.atan2(eD.dot(eF), -eD.y))); h.swDeg = sw * 57.3;
        const out = Math.sign(eU.sub(op).dot(lat)) || (s === "l" ? 1 : -1);
        ua.quaternion.copy(h.restLA["u" + s]); ua.updateMatrixWorld(true);
        eD.set(0, -Math.cos(sw), 0).addScaledVector(eF, Math.sin(sw)).addScaledVector(lat, out * .14).normalize();
        aimBone(ua, la, eD);
      }
      la.quaternion.copy(h.restLA[s]); la.updateMatrixWorld(true);
      la.getWorldPosition(eD); ua.getWorldPosition(eU); eU.subVectors(eD, eU).normalize();   // direction du bras
      eF.set(Math.sin(ry), 0, Math.cos(ry)); eF.addScaledVector(eU, -eF.dot(eU));
      if (eF.lengthSq() < 1e-4) return; eF.normalize();
      const deg = run ? 85 - Math.max(0, h.swDeg || 0) : walk ? 22 : 10, th = deg * Math.PI / 180;
      eD.copy(eU).multiplyScalar(Math.cos(th)).addScaledVector(eF, Math.sin(th));
      aimBone(la, hd, eD);
    });
  }
  function sitPose(h) {
    const B = boneMap(h), ry = h.obj.rotation.y, fx = Math.sin(ry), fz = Math.cos(ry);
    h.obj.position.y -= .44; h.obj.updateMatrixWorld(true);
    ["l", "r"].forEach(s => {
      aimBone(B["thigh_" + s], B["calf_" + s], sDir.set(fx, -.08, fz).normalize());
      aimBone(B["calf_" + s], B["foot_" + s], sDir.set(fx * .12, -1, fz * .12).normalize());
      aimBone(B["upperarm_" + s], B["lowerarm_" + s], sDir.set(fx * .35, -1, fz * .35).normalize());
      aimBone(B["lowerarm_" + s], B["hand_" + s], sDir.set(fx, -.35, fz).normalize());
    });
  }
  const humTmp = new THREE.Color(), WHITE = new THREE.Color("#ffffff"), humV1 = new THREE.Vector3(), humV2 = new THREE.Vector3();
  // v99 : la trame de denim assombrit en moyenne (carte multipliée) : on compense pour garder la teinte choisie
  const DENIM_GAIN = 1.3, WOOL_SHEEN = new THREE.Color(.05, .05, .06), COTTON_SHEEN = new THREE.Color(.12, .12, .12);
  let TIE_Z = .1; window.__setTieZ = v => { TIE_Z = v; }; window.__pedLook = q => pedLook(q);   // avancée de la cravate devant la colonne (réglée sur le modèle)
  // place les personnages animés ; renvoie l'ensemble des piétons pris en charge
  function updateHumans(list, camX, camZ, dt) {
    const done = new Set();
    if (!HUM.ready) return done;
    const r2 = HUM.range * HUM.range;
    const cand = list.map(q => ({ q, d: (q.x * S - camX) ** 2 + (q.y * S - camZ) ** 2 })).filter(o => o.d < r2 || o.q.player).sort((a, b) => (b.q.player ? 1 : 0) - (a.q.player ? 1 : 0) || a.d - b.d).slice(0, HUM.max).map(o => o.q);
    const keep = new Set(cand);
    for (const [q, h] of HUM.byPed) if (!keep.has(q)) { h.ped = null; scene.remove(h.obj); HUM.byPed.delete(q); dropKit(h); }
    cand.forEach(q => {
      let h = HUM.byPed.get(q);
      const L = pedLook(q);
      if (!h) {
        const hash = ((q.look || 0) * 2654435761 + Math.floor((q.x0 || q.x) * 7)) >>> 0;
        const v = q.storyV && HUM.tpl[q.storyV] ? q.storyV : q.player ? "m1" : q.kit ? (hash % 2 ? "m3" : "m1") : L.cop ? (L.woman ? "f2" : (hash % 2 ? "m2" : "m4")) : q.lookBiz ? (L.woman ? "f2" : (hash % 3 ? "m4" : "m2")) : L.woman ? WOMEN[hash % WOMEN.length] : MEN[hash % MEN.length];
        if (!HUM.tpl[v]) return;
        h = humInstance(v); h.v = v; h.ped = q; h.cur = null; h.mixer.stopAllAction(); HUM.byPed.set(q, h); scene.add(h.obj);
        if (!q.player) dropKit(h);
        const m = h.mats;
        // couleurs du jeu (sRGB) -> espace linéaire des matériaux glTF
        if (m.shirt) m.shirt.color.copy(L.top).convertSRGBToLinear();
        if (m.pants) {
          m.pants.color.copy(L.low).convertSRGBToLinear();
          // v99 : trame de denim (fils flammés, usure) pour les jeans ; toile unie pour costumes, uniformes et pantalons clairs
          const lo = L.low, jean = !L.biz && !L.cop && !L.solidLow && !q.staff && (q.player || lo.b > lo.r + .04);
          if (DENIM_MAP) { const want = jean ? DENIM_MAP : null; if (m.pants.map !== want) { m.pants.map = want; m.pants.needsUpdate = true; } if (want) m.pants.color.multiplyScalar(DENIM_GAIN); }
        }
        if (m.shirt) { m.shirt.roughness = L.biz ? .8 : 1; m.shirt.sheen = L.biz ? WOOL_SHEEN : COTTON_SHEEN; }
        if (m.wax) m.wax.color.copy(humTmp.copy(WHITE).lerp(L.wrap || L.low, .45));
        if (m.shoes) m.shoes.color.copy(L.shoe).convertSRGBToLinear();
        if (m.wax) { if (!m.wax.userData.map0) m.wax.userData.map0 = m.wax.map || "none"; const solid = L.biz || L.cop || L.solidLow; m.wax.map = solid ? null : (m.wax.userData.map0 === "none" ? null : m.wax.userData.map0); if (solid) m.wax.color.copy(L.low).convertSRGBToLinear(); m.wax.needsUpdate = true; }
        h.mixer.update(Math.random() * 2);
        if (h.acc) h.acc.forEach(o => { if (o.parent) o.parent.remove(o); });
        h.acc = null; h.bag = h.tie = h.knot = h.cap = h.badge = null; h.basin = false;
        if (q.vendor) { // vendeuse ambulante : bassine de marchandises sur la tête
          if (!h.bones) { h.bones = {}; h.obj.traverse(b => { if (b.isBone) h.bones[realName(b.name)] = b; }); }
          const cap = new THREE.Mesh(new THREE.CylinderGeometry(.3, .2, .12, 16), new THREE.MeshStandardMaterial({ color: ["#e74c3c", "#2980b9", "#27ae60", "#f39c12"][(q.id || 0) % 4], roughness: .4, metalness: .2 }));
          const badge = new THREE.Mesh(new THREE.SphereGeometry(.24, 10, 6), new THREE.MeshStandardMaterial({ color: ["#c8a165", "#f1c40f", "#d35400", "#ecf0f1"][(q.id || 0) % 4], roughness: .9 })); badge.scale.y = .45;
          h.acc = [cap, badge]; h.acc.forEach(o => { o.castShadow = !MOBILE; h.obj.add(o); }); h.cap = cap; h.badge = badge; h.basin = true;
        }
        if (L.cop) { // béret de police sur la tête
          if (!h.bones) { h.bones = {}; h.obj.traverse(b => { if (b.isBone) h.bones[realName(b.name)] = b; }); }
          const cap = new THREE.Mesh(new THREE.CylinderGeometry(.11, .12, .07, 14), new THREE.MeshStandardMaterial({ color: new THREE.Color("#141c33").convertSRGBToLinear(), roughness: .7 }));
          const badge = new THREE.Mesh(new THREE.BoxGeometry(.04, .04, .01), new THREE.MeshStandardMaterial({ color: "#d4af37", metalness: .8, roughness: .3 }));
          h.acc = [cap, badge]; h.acc.forEach(o => { o.castShadow = !MOBILE; h.obj.add(o); }); h.cap = cap; h.badge = badge;
        }
        if (L.biz) {
          // cravate (ou col blanc) fixée sur la poitrine, mallette dans la main droite
          if (!h.bones) { h.bones = {}; h.obj.traverse(b => { if (b.isBone) h.bones[realName(b.name)] = b; }); }
          const tie = L.woman ? null : new THREE.Mesh(new THREE.BoxGeometry(.06, .36, .02), new THREE.MeshStandardMaterial({ color: L.tie.clone().convertSRGBToLinear(), roughness: .35 }));
          const knot = L.woman ? null : new THREE.Mesh(new THREE.BoxGeometry(.075, .06, .03), tie.material);
          const bag = L.bag ? new THREE.Mesh(new THREE.BoxGeometry(.08, .28, .38), new THREE.MeshStandardMaterial({ color: "#140d08", roughness: .3, metalness: .15 })) : null;
          h.acc = [tie, knot, bag].filter(Boolean); h.acc.forEach(o => { o.castShadow = !MOBILE; h.obj.add(o); });
          h.tie = tie; h.knot = knot; h.bag = bag;
        }
        if (q.shopBag && !h.bag) { // sac de courses en plastique à la main
          if (!h.bones) { h.bones = {}; h.obj.traverse(b => { if (b.isBone) h.bones[realName(b.name)] = b; }); }
          const bag = new THREE.Mesh(new THREE.BoxGeometry(.22, .3, .14), new THREE.MeshStandardMaterial({ color: ["#f4f4f2", "#2b6cb0", "#111111"][(q.id || 0) % 3], roughness: .6 }));
          bag.castShadow = !MOBILE; h.obj.add(bag); h.acc = (h.acc || []).concat([bag]); h.bag = bag;
        }
      }
      if (h.acc) {
        const sp3 = h.bones && (h.bones.spine_03 || h.bones.spine_02), nk = h.bones && h.bones.neck_01, hr = h.bones && h.bones.hand_r;
        h.obj.updateMatrixWorld(true);
        if (h.tie && sp3 && nk) {
          const a = sp3.getWorldPosition(humV1), b = nk.getWorldPosition(humV2); h.obj.worldToLocal(a); h.obj.worldToLocal(b);
          const sc = h.obj.scale.x || 1;
          h.knot.position.set(b.x, b.y - .09 / sc, b.z + TIE_Z / sc);
          h.tie.position.set((a.x + b.x) / 2, b.y - .3 / sc, Math.max(a.z, b.z) + (TIE_Z + .045) / sc); h.tie.rotation.x = -.18;
        }
        if (h.cap) { const hd = h.bones && h.bones.head; if (hd) { const c = hd.getWorldPosition(humV1); h.obj.worldToLocal(c); const sc = h.obj.scale.x || 1; if (h.basin) { h.cap.position.set(c.x, c.y + .2 / sc, c.z); h.badge.position.set(c.x, c.y + .27 / sc, c.z); } else { h.cap.position.set(c.x, c.y + .13 / sc, c.z); h.badge.position.set(c.x, c.y + .13 / sc, c.z + .11 / sc); } } }
        if (h.bag && hr) { const c = hr.getWorldPosition(humV1); h.obj.worldToLocal(c); h.bag.position.set(c.x, c.y - .17, c.z); }
      }
      const sp = Math.abs(q.v || 0) * S * (q.player ? 1 : 1);
      if (q.state === "down") humPlay(h, "idle", 0);   // blessé : allongé au sol
      else if (q.state === "cower") humPlay(h, "cower", 1);
      else if (q.state === "dodge" || sp > 2.4) humPlay(h, "run", Math.min(1.8, Math.max(.7, sp / 3.1)));
      else if (q.state === "walk" && sp > .2) humPlay(h, "walk", Math.min(2.2, Math.max(.5, sp / 1.05)));
      else if (q.state === "dance") humPlay(h, "walk", .85);
      else humPlay(h, "idle", 1);
      h.mixer.update(dt);
      if (window.ZBOSS_ELBOWFIX && q.state !== "sit" && q.state !== "down" && q.state !== "cower" && q.state !== "dance") elbowFix(h);   // désactivé (30/11) : l'utilisateur préfère les bras d'origine
      if (HQ || q.player) try { lifeMotion(h, q, list, dt, sp > .2 || q.state === "dance"); } catch (e) { }
      if (q.player && HUM.tpl[h.v]) { playerKit(h); if (h.kit) {
        const B = boneMap(h); h.obj.updateMatrixWorld(true);
        const s3 = B.spine_03, fw = humV2.set(Math.cos(q.a), 0, Math.sin(q.a));
        if (s3 && h.packG) {
          if (!h.packA) { if (!h.packG.parent) scene.add(h.packG); s3.getWorldPosition(humV1); h.packG.position.copy(humV1).addScaledVector(fw, -.2); h.packG.position.y -= .05; h.packG.rotation.set(0, Math.PI / 2 - q.a, 0); }
          h.packG.visible = h.obj.visible && q.state !== "sit" && q.state !== "down";
        }
        const still = sp < .2 && q.state !== "sit" && q.state !== "down" && q.state !== "dance" && !q.inside;
        if (h.phone && B.hand_r) { B.hand_r.getWorldPosition(humV1); h.phone.position.copy(humV1).addScaledVector(fw, .05); h.phone.position.y += .02; h.phone.rotation.set(-.9, Math.PI / 2 - q.a, 0); h.phone.visible = still && h.obj.visible; }
      } }
      h.obj.position.set(q.x * S, .02 + (q.state === "dodge" ? Math.sin((.55 - (q.st || 0)) / .55 * Math.PI) * .25 : 0), q.y * S);
      h.obj.rotation.y = Math.PI / 2 - q.a; h.obj.rotation.z = q.state === "down" ? 1.45 : 0;
      if (q.state === "down") h.obj.position.y = .14;
      if (q.z) h.obj.position.y += q.z * S;   // sur l'estrade, sur un lit…
      if (q.state === "dance" || q.sway) { const tt = performance.now() / 1000 + (typeof q.id === "number" ? q.id : 3); if (q.state === "dance") { h.obj.rotation.y += Math.sin(tt * 2.6) * .7; h.obj.position.y += Math.abs(Math.sin(tt * 5.2)) * .05; } else h.obj.rotation.z = Math.sin(tt * 2) * .06; }
      h.obj.scale.setScalar(q.kid || (q.player ? 1 : .96 + (L.h - .94) * .6));
      if (q.state === "sit") sitPose(h);
      done.add(q);
    });
    return done;
  }

  const mP = new THREE.Matrix4(), mA = new THREE.Matrix4(), mB = new THREE.Matrix4(), HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
  // bulles de conversation au-dessus des passants qui discutent
  const BUB = [], bubTex = canvasTex(128, 96, (c, w, h) => {
    c.fillStyle = "#ffffff"; c.strokeStyle = "#1b1e26"; c.lineWidth = 5;
    c.beginPath(); c.moveTo(24, 8); c.lineTo(104, 8); c.quadraticCurveTo(120, 8, 120, 24); c.lineTo(120, 52); c.quadraticCurveTo(120, 68, 104, 68); c.lineTo(52, 68); c.lineTo(34, 88); c.lineTo(38, 68); c.lineTo(24, 68); c.quadraticCurveTo(8, 68, 8, 52); c.lineTo(8, 24); c.quadraticCurveTo(8, 8, 24, 8); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = "#1b1e26"; [40, 64, 88].forEach(x => { c.beginPath(); c.arc(x, 38, 7, 0, 6.3); c.fill(); });
  });
  const bubMat = new THREE.SpriteMaterial({ map: bubTex, depthTest: true, transparent: true });
  // feux tricolores : mât au coin du carrefour, une tête par axe
  const TLP = [], tlOn = { r: new THREE.MeshBasicMaterial({ color: "#ff2a2a" }), y: new THREE.MeshBasicMaterial({ color: "#ffb300" }), g: new THREE.MeshBasicMaterial({ color: "#2bff6a" }) }, tlOff = new THREE.MeshStandardMaterial({ color: "#1a1c20", roughness: .5 });
  function makeTL() {
    const g = new THREE.Group(), dark = PL.dark || new THREE.MeshStandardMaterial({ color: "#22252b" });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(.09, .11, 4.4, 8), dark); pole.position.y = 2.2; g.add(pole);
    g.userData.heads = [0, 1].map(k => {
      const hd = new THREE.Group(); hd.position.set(0, 3.6, 0); hd.rotation.y = k * Math.PI / 2;
      const box = new THREE.Mesh(new THREE.BoxGeometry(.34, 1.05, .3), dark); box.position.z = .2; hd.add(box);
      const bulbs = ["r", "y", "g"].map((c, i) => { const b = new THREE.Mesh(new THREE.CircleGeometry(.11, 12), tlOff); b.position.set(0, .32 - i * .32, .36); hd.add(b); const b2 = b.clone(); b2.position.z = .04; b2.rotation.y = Math.PI; hd.add(b2); return [b, b2]; });
      g.add(hd); return bulbs;
    });
    g.scale.setScalar(1.5); scene.add(g); return g;
  }
  function updateLights(G) {
    const W = WORLD, L = W.LIGHTS; if (!L || !L.length) return;
    const f = G.foot || G.player; let n = 0;
    for (const o of L) {
      if (n >= 14) break; if (Math.abs(o.x - f.x) > 1100 || Math.abs(o.y - f.y) > 1100) continue;
      const g = TLP[n] || (TLP[n] = makeTL()); n++;
      const ca = Math.cos(o.ax), sa = Math.sin(o.ax), off = o.w / 2 + 10;
      g.visible = true; g.position.set((o.x + (ca - sa) * off * .75) * S, 0, (o.y + (sa + ca) * off * .75) * S); g.rotation.y = -o.ax + Math.PI / 2;
      const st = W.lightState(o, G.t);
      [st.a, st.b].forEach((c, k) => g.userData.heads[k].forEach((pair, i) => { const m = ["r", "y", "g"][i] === c ? tlOn[c] : tlOff; pair[0].material = m; pair[1].material = m; }));
    }
    for (let k = n; k < TLP.length; k++) TLP[k].visible = false;
  }
  // prénom des vrais joueurs au-dessus de leur tête (ou de leur voiture)
  const TAGS = new Map();
  function tagSprite(o) {
    const tex = canvasTex(256, 64, (c, w, h) => {
      c.font = "700 30px Inter, Arial, sans-serif"; const nm = String(o.nom || "Habitant").slice(0, 16), tw = Math.min(w - 8, c.measureText(nm).width + 52);
      const x0 = (w - tw) / 2, ac = o.pio ? "#ffd23f" : "#18e0ff"; c.fillStyle = o.pio ? "rgba(40,28,4,.86)" : "rgba(4,22,28,.82)"; c.strokeStyle = ac; c.lineWidth = 3;   // pionnier : étiquette dorée
      c.beginPath(); c.moveTo(x0 + 16, 6); c.lineTo(x0 + tw - 16, 6); c.quadraticCurveTo(x0 + tw - 2, 6, x0 + tw - 2, 32); c.quadraticCurveTo(x0 + tw - 2, 58, x0 + tw - 16, 58); c.lineTo(x0 + 16, 58); c.quadraticCurveTo(x0 + 2, 58, x0 + 2, 32); c.quadraticCurveTo(x0 + 2, 6, x0 + 16, 6); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = ac; if (o.pio) { c.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 4.5 : 11, a = -Math.PI / 2 + i * Math.PI / 5; c.lineTo(x0 + 22 + Math.cos(a) * r, 32 + Math.sin(a) * r); } c.fill(); } else { c.beginPath(); c.arc(x0 + 22, 32, 7, 0, 6.3); c.fill(); }
      c.fillStyle = "#fff"; c.textAlign = "left"; c.textBaseline = "middle"; c.fillText(nm, x0 + 36, 33);
    });
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })); sp.scale.set(2.3, .58, 1); sp.renderOrder = 10; scene.add(sp); return sp;
  }
  function updateTags(G, camX, camZ) {
    const live = new Set();
    for (const o of G.others || []) {
      const q = o.ped || o; if (q.x === undefined || o.m === "bus") continue;
      const d = Math.hypot(q.x * S - camX, q.y * S - camZ); if (d > 90) continue;
      let t = TAGS.get(o.id); if (!t) { t = tagSprite(o); TAGS.set(o.id, t); }
      t.visible = true; t.position.set(q.x * S, o.m === "auto" ? 2.6 : 2.35, q.y * S); live.add(o.id);
    }
    for (const [id, t] of TAGS) if (!live.has(id)) { if ((G.others || []).some(o => o.id === id)) t.visible = false; else { scene.remove(t); t.material.map.dispose(); t.material.dispose(); TAGS.delete(id); } }
  }
  function updateBubbles(G) {
    const f = G.room ? { x: G.room.ox, y: G.room.oy } : G.foot || G.player; let n = 0;
    for (const q of G.room ? ROOM3.proxies.values() : G.peds) {
      if (n >= 16) break;
      if (!((q.chat && q.speak) || q.talk || q.hail) || Math.abs(q.x - f.x) > 700 || Math.abs(q.y - f.y) > 700) continue;
      let b = BUB[n]; if (!b) { b = new THREE.Sprite(bubMat); b.scale.set(.9, .68, 1); scene.add(b); BUB[n] = b; }
      b.visible = true; b.position.set(q.x * S, 2.25 + (q.z || 0) * S + Math.sin(G.t * 3 + (+q.id || 3)) * .04, q.y * S); n++;
    }
    for (let k = n; k < BUB.length; k++) BUB[k].visible = false;
  }
  function updatePeds(G, camX, camZ, dt) {
    const day = Math.max(0, Math.floor(G.day || 0));
    if (day !== LOOK_DAY) { LOOK_DAY = day; for (const [q, h] of HUM.byPed) { h.ped = null; scene.remove(h.obj); HUM.byPed.delete(q); dropKit(h); } }   // nouveau jour : tout le monde se rhabille
    let list = G.room ? roomPeds(G).slice(0, PEDMAX - 1) : G.peds.filter(q => Math.abs(q.x * S - camX) < 140 && Math.abs(q.y * S - camZ) < 140).slice(0, PEDMAX - 1);
    if (G.room) { /* dans la pièce : seulement les gens de l'intérieur */ }
    else if (G.foot && (G.foot.inBus || G.foot.inside)) { for (const [q, h] of HUM.byPed) if (q.player) { h.ped = null; scene.remove(h.obj); HUM.byPed.delete(q); dropKit(h); } }
    else if (G.foot) list.push(Object.assign(G.foot, { player: true, state: G.foot.sit ? "sit" : Math.abs(G.foot.v) > 4 ? "walk" : "idle", look: 0, v: G.foot.v }));
    else for (const [q, h] of HUM.byPed) if (q.player) { h.ped = null; scene.remove(h.obj); HUM.byPed.delete(q); dropKit(h); }   // v99 : le sac et le téléphone partent avec le personnage
    // vrais joueurs à pied (ville en direct) : silhouette homme / femme selon leur personnage
    for (const o of G.room ? [] : G.others || []) {
      if (o.ped || o.m !== "pied" || o.x === undefined || Math.abs(o.x * S - camX) > 140 || Math.abs(o.y * S - camZ) > 140) continue;
      pedLook(o);
      list.push(o);
    }
    const real = updateHumans(list, camX, camZ, dt || 1 / 60);
    if (real.size) list = list.filter(q => !real.has(q));
    let n = 0;
    const put = (im, idx, local, color) => { mB.multiplyMatrices(mP, local); im.setMatrixAt(idx, mB); if (color) im.setColorAt(idx, color); };
    list.forEach(q => {
      const L = pedLook(q), sc = L.h * (q.kid || 1);
      const walking = q.state === "walk" && Math.abs(q.v) > 2, ph = q.player ? q.t * 6.2 : q.t * (q.v / 6.5);
      let sw = walking ? Math.sin(ph) * (q.player && Math.abs(q.v) > 50 ? .85 : .5) : 0, crouch = 1, arms = 0, lean = 0;
      if (q.state === "dodge") { sw = .9; arms = 1.2; lean = .35; }
      if (q.state === "cower") { crouch = .78; arms = 2.4; }
      if (q.state === "idle" && q.staff) arms = Math.sin(q.t * .8) * .1;
      const sit = q.state === "sit"; if (sit) { sw = 0; arms = .55; }
      const down = q.state === "down"; if (down) { sw = 0; arms = 1.4; lean = 1.45; }
      mP.makeRotationY(-q.a).setPosition(q.x * S, .02 + (q.z || 0) * S - (sit ? .44 : 0) + (down ? .12 : 0) + (q.state === "dodge" ? Math.sin((.55 - q.st) / .55 * Math.PI) * .35 : 0), q.y * S);
      mA.makeScale(sc, sc * crouch, sc); mP.multiply(mA);
      if (lean) { mA.makeRotationZ(-lean); mP.multiply(mA); }
      // jambes : cuisse + mollet (genou qui plie à la marche) + chaussure qui reste à plat
      [-1, 1].forEach((k, j) => {
        const th = sit ? 1.5 : sw * k * .7, fw = Math.max(0, Math.cos(ph + (k > 0 ? 0 : Math.PI)));
        const knee = sit ? -1.45 : q.state === "cower" ? -1.1 : walking ? -(.12 + .75 * fw * Math.min(1, Math.abs(sw) * 2 + .3)) : q.state === "dodge" ? -.6 : -.04;
        const legC = L.woman && !q.player ? L.fb.skin : L.fb.low;
        mA.makeTranslation(0, .9, k * .1); mA.multiply(mB.makeRotationZ(th)); const hip = mA.clone();
        mA.multiply(mB.makeTranslation(0, -.23, 0)); put(PART.thigh, n * 2 + j, mA.clone(), legC);
        hip.multiply(mB.makeTranslation(0, -.45, 0)); hip.multiply(mB.makeRotationZ(knee)); const kn = hip.clone();
        hip.multiply(mB.makeTranslation(0, -.22, 0)); put(PART.calf, n * 2 + j, hip, L.woman && !q.player ? L.fb.skin : legC);
        kn.multiply(mB.makeTranslation(0, -.43, 0)); kn.multiply(mB.makeRotationZ(-th - knee)); kn.multiply(mB.makeTranslation(.05, 0, 0)); put(PART.shoe, n * 2 + j, kn, L.fb.shoe);
      });
      mA.makeTranslation(0, 1.22, 0); put(PART.torso, n, mA.clone(), L.fb.top);
      if (L.biz) { mA.makeTranslation(.128, 1.4, 0); put(PART.collar, n, mA.clone()); mA.makeTranslation(.142, 1.3, 0); mA.multiply(mB.makeRotationZ(-.08)); put(PART.tie, n, mA.clone(), L.woman ? null : L.fb.tie); if (L.woman) PART.tie.setMatrixAt(n, HIDE); }
      else { PART.collar.setMatrixAt(n, HIDE); PART.tie.setMatrixAt(n, HIDE); }
      PART.bag.setMatrixAt(n, HIDE);
      if (L.woman) { mA.makeTranslation(0, .78, 0); put(PART.skirt, n, mA.clone(), L.fb.low); } else PART.skirt.setMatrixAt(n, HIDE);
      mA.makeTranslation(.02, 1.66, 0); put(PART.head, n, mA.clone(), L.fb.skin);
      mA.makeTranslation(.128, 1.645, 0); mA.multiply(mB.makeScale(.9, 1.1, .85)); put(PART.nose, n, mA.clone(), L.fb.skin);
      [-1, 1].forEach((k, j) => { mA.makeTranslation(.103, 1.685, k * .038); put(PART.eye, n * 2 + j, mA.clone()); mA.makeTranslation(.117, 1.685, k * .038); put(PART.pupil, n * 2 + j, mA.clone()); });
      if (L.fb.wrap) { mA.makeTranslation(-.01, 1.76, 0); mA.multiply(mB.makeScale(1, .75, 1)); put(PART.wrap, n, mA.clone(), L.fb.wrap); PART.hair.setMatrixAt(n, HIDE); }
      else { PART.wrap.setMatrixAt(n, HIDE); mA.makeTranslation(.0, 1.69, 0); put(PART.hair, n, mA.clone()); }
      [-1, 1].forEach((k, j) => { mA.makeTranslation(0, 1.48, k * .27); mA.multiply(mB.makeRotationZ(-sw * k * .6 + (arms ? arms : 0))); if (arms) mA.multiply(mB.makeRotationX(k * .3)); mA.multiply(mB.makeTranslation(0, -.3, 0)); put(PART.arm, n * 2 + j, mA.clone(), L.sleeve ? L.fb.top : L.fb.skin); mA.multiply(mB.makeTranslation(0, -.34, 0)); put(PART.hand, n * 2 + j, mA.clone(), L.fb.skin); if ((L.bag || q.shopBag) && k > 0) { mA.multiply(mB.makeTranslation(0, -.15, .03)); put(PART.bag, n, mA.clone(), BAGC); } });
      n++;
    });
    PART.torso.count = PART.head.count = PART.nose.count = PART.skirt.count = PART.wrap.count = PART.hair.count = PART.collar.count = PART.tie.count = PART.bag.count = n;
    PART.thigh.count = PART.calf.count = PART.arm.count = PART.hand.count = PART.shoe.count = PART.eye.count = PART.pupil.count = n * 2;
    for (const k in PART) { PART[k].instanceMatrix.needsUpdate = true; if (PART[k].instanceColor) PART[k].instanceColor.needsUpdate = true; }
  }

  // ------------------------------------------------------------ Le fleuve Congo : tracé réel + grand plan d'eau au nord
  const waterMat = new THREE.MeshStandardMaterial({ color: "#5d6f72", roughness: .18, metalness: .55, side: THREE.DoubleSide });
  MAP.water.forEach(rings => {
    const toV = r => r.map(([x, y]) => new THREE.Vector2(x * S, y * S));
    const sh = new THREE.Shape(toV(rings[0])); rings.slice(1).forEach(r => sh.holes.push(new THREE.Path(toV(r))));
    const g = new THREE.ShapeGeometry(sh); g.rotateX(Math.PI / 2);
    const m = new THREE.Mesh(g, waterMat); m.position.y = .01; scene.add(m);
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(WS + 3000, 1500, 120, 30), waterMat);
  water.rotation.x = -Math.PI / 2; water.position.set(WS / 2, -.1, -750); scene.add(water);
  const wpos = water.geometry.attributes.position, wbase = Float32Array.from(wpos.array);
  {
    // rive d'en face (Brazzaville, au loin) : collines et silhouette de ville
    for (let k = 0; k < 30; k++) { const h = new THREE.Mesh(new THREE.SphereGeometry(40 + rnd() * 50, 8, 6), new THREE.MeshStandardMaterial({ color: "#3d5a3a", roughness: 1 })); h.scale.y = .35; h.position.set(-500 + k * (WS + 1000) / 30 + rnd() * 30, -6, -1450 - rnd() * 60); scene.add(h); }
    for (let k = 0; k < 30; k++) { const t = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: "#6d6a78" })); const h = 15 + rnd() * 45; t.scale.set(10 + rnd() * 10, h, 10); t.position.set(WS * .25 + k * 40 + rnd() * 10, 0, -1400 - rnd() * 30); scene.add(t); }
    // collines au sud et sur les côtés
    for (let k = 0; k < 44; k++) { const h = new THREE.Mesh(new THREE.SphereGeometry(60 + rnd() * 60, 8, 6), new THREE.MeshStandardMaterial({ color: k % 3 ? "#4a5e36" : "#7a4a2e", roughness: 1 })); h.scale.y = .3; const a = rnd() * Math.PI + Math.PI * .05; h.position.set(WS / 2 + Math.cos(a) * (WS * .62 + 200 + rnd() * 160), -8, HS / 2 + Math.sin(a) * (HS * .62 + 200 + rnd() * 160)); scene.add(h); }
  }
  const pirogues = [];
  for (let k = 0; k < 22; k++) {
    let x = 0, y = 0; for (let t = 0; t < 40; t++) { x = rnd() * W; y = rnd() * H * .35; if (groundAt(x, y) === 3) break; x = rnd() * W; y = -300 - rnd() * 3000; break; }
    const g = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.BoxGeometry(9, .6, 1.2), new THREE.MeshStandardMaterial({ color: "#4a2e1c" })); g.add(hull);
    const man = new THREE.Mesh(new THREE.CylinderGeometry(.25, .25, 1.5, 6), new THREE.MeshStandardMaterial({ color: pick(["#d62828", "#2a9d8f", "#fcbf49"]) })); man.position.set(2, 1, 0); g.add(man);
    g.position.set(x * S, .1, y * S); g.userData.v = (rnd() < .5 ? -1 : 1) * (1 + rnd() * 2); g.rotation.y = g.userData.v > 0 ? 0 : Math.PI;
    scene.add(g); pirogues.push(g);
  }

  // ------------------------------------------------------------ Véhicules
  const mats = {};
  const mat = (c, o) => mats[c + JSON.stringify(o || {})] || (mats[c + JSON.stringify(o || {})] = new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: .45, metalness: .35 }, o || {})));
  const glass = new THREE.MeshStandardMaterial({ color: "#0f1622", roughness: .1, metalness: .8 });
  const wheelGeo = new THREE.CylinderGeometry(.36, .36, .28, 12); wheelGeo.rotateX(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: "#111", roughness: .9 });
  const headMat = new THREE.MeshBasicMaterial({ color: "#fff6dc" }), tailMat = new THREE.MeshBasicMaterial({ color: "#ff2a1a" });
  function addBox(g, w, h, d, x, y, z, m, shadow) { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = !!shadow; g.add(o); return o; }
  function wheels(g, L, Wd) { [[L * .32, Wd / 2], [L * .32, -Wd / 2], [-L * .32, Wd / 2], [-L * .32, -Wd / 2]].forEach(([x, z]) => { const w = new THREE.Mesh(wheelGeo, wheelMat); w.position.set(x, .36, z); g.add(w); }); }
  function makeCarModel(kind, color, opts) {
    const g = new THREE.Group(); opts = opts || {};
    if (kind === "bus") {
      const L = 5.6, Wd = 2.1;
      addBox(g, L, 1.9, Wd, 0, 1.35, 0, mat("#f2c230"), true);
      addBox(g, L + .02, .55, Wd + .02, 0, 1.75, 0, glass);
      addBox(g, L + .03, .25, Wd + .03, 0, .75, 0, mat("#1d4fa0"));
      addBox(g, .1, .2, .5, L / 2, .7, .6, headMat); addBox(g, .1, .2, .5, L / 2, .7, -.6, headMat);
      addBox(g, .1, .2, .4, -L / 2, .7, .7, tailMat); addBox(g, .1, .2, .4, -L / 2, .7, -.7, tailMat);
      wheels(g, L, Wd); return g;
    }
    const L = 4.5, Wd = 1.95, low = opts.low ? .85 : 1;
    addBox(g, L, .62 * low, Wd, 0, .62, 0, mat(color), true);
    addBox(g, L * .5, .5 * low, Wd * .86, -.25, .62 + .55 * low, 0, glass, true);
    addBox(g, L * .5 + .02, .08, Wd * .86 + .02, -.25, .62 + .82 * low, 0, mat(color));
    addBox(g, .08, .14, .5, L / 2, .72, .62, headMat); addBox(g, .08, .14, .5, L / 2, .72, -.62, headMat);
    addBox(g, .08, .12, .6, -L / 2, .76, .6, tailMat); addBox(g, .08, .12, .6, -L / 2, .76, -.6, tailMat);
    if (opts.spoiler) { addBox(g, .3, .06, Wd, -L / 2 + .15, 1.25, 0, mat("#111")); addBox(g, .1, .3, .1, -L / 2 + .2, 1.05, .7, mat("#111")); addBox(g, .1, .3, .1, -L / 2 + .2, 1.05, -.7, mat("#111")); }
    if (opts.taxi) addBox(g, L + .02, .16, Wd + .02, 0, .55, 0, mat("#1d4fa0"));
    if (kind === "police") {
      addBox(g, L + .02, .2, Wd + .02, 0, .62, 0, mat("#1f3f8f"));
      const bar = new THREE.Group(); bar.position.set(-.2, .62 + 1.0 * low, 0); g.add(bar);
      const r = addBox(bar, .3, .14, .7, 0, 0, .38, new THREE.MeshBasicMaterial({ color: "#ff2d4a" }));
      const b = addBox(bar, .3, .14, .7, 0, 0, -.38, new THREE.MeshBasicMaterial({ color: "#2d7bff" }));
      g.userData.bar = { r, b };
    }
    wheels(g, L, Wd);
    return g;
  }
  // ---- camions et motos (26/11) : dessinés ici, légers, mêmes règles de circulation que les voitures
  const TRUCK_CAB = ["#e9e6df", "#c0392b", "#1d4fa0", "#f2c230", "#2f8f46"];
  function bigWheels(g, xs, Wd, r) { xs.forEach(x => [1, -1].forEach(k => { const w = new THREE.Mesh(wheelGeo, wheelMat); w.scale.setScalar(r); w.position.set(x, .36 * r, k * Wd / 2); g.add(w); })); }
  function makeTruck(c) {
    const g = new THREE.Group(), L = c.hl * 2 * S, Wd = 2.3, cab = mat(TRUCK_CAB[c.tIdx % TRUCK_CAB.length]), cx = L / 2 - .95;
    addBox(g, L - .2, .35, 1.3, -.1, .85, 0, mat("#2a2a2e"));   // châssis
    addBox(g, 1.8, 1.6, Wd, cx, 1.85, 0, cab, true); addBox(g, .05, .75, Wd - .3, cx + .91, 2.15, 0, glass); [1, -1].forEach(k => addBox(g, .9, .6, .04, cx + .2, 2.2, k * (Wd / 2 + .01), glass));
    addBox(g, .1, .18, .4, cx + .91, 1.2, .8, headMat); addBox(g, .1, .18, .4, cx + .91, 1.2, -.8, headMat); addBox(g, .06, .3, Wd, cx + .93, 1.35, 0, mat("#1b1b1f"));
    const bl = L - 2.2, bx = -L / 2 + bl / 2 + .1;
    if (c.truck === "citerne") { const t = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, bl, 18), mat("#d7dde2", { metalness: .7, roughness: .25 })); t.rotation.z = Math.PI / 2; t.position.set(bx, 2.1, 0); t.castShadow = true; g.add(t); addBox(g, bl * .9, .12, .2, bx, 2.1, 1.06, mat("#c0392b")); }
    else if (c.truck === "bache") { addBox(g, bl, .3, Wd, bx, 1.15, 0, mat("#5d4632")); addBox(g, bl, 1.9, Wd, bx, 2.25, 0, mat(["#2f6d3a", "#1d4fa0", "#8a6a3f"][c.tIdx % 3], { roughness: .95, metalness: 0 }), true); }
    else { addBox(g, bl, .25, Wd, bx, 1.15, 0, mat("#e8711a")); [1, -1].forEach(k => addBox(g, bl, 1.0, .08, bx, 1.75, k * Wd / 2, mat("#e8711a"))); addBox(g, .08, 1.0, Wd, bx - bl / 2, 1.75, 0, mat("#e8711a")); addBox(g, bl * .9, .5, Wd * .85, bx, 1.5, 0, mat("#9a7b55", { roughness: 1, metalness: 0 })); }   // benne de sable
    addBox(g, .08, .16, .4, -L / 2 + .05, 1.0, .9, tailMat); addBox(g, .08, .16, .4, -L / 2 + .05, 1.0, -.9, tailMat);
    bigWheels(g, [cx, -L / 2 + 1.4, -L / 2 + 2.4], Wd - .1, 1.35);
    return g;
  }
  const MOTO_COL = ["#c0392b", "#111318", "#1d4fa0", "#d4af37", "#7f8c8d"], SKINS_M = ["#3b2414", "#5a3825", "#2a1a10", "#6b4423"], SHIRTS_M = ["#f4f4f2", "#1e3a8a", "#c0392b", "#16a085", "#e8a317", "#5b2a86"];
  function rider(g, x, k, vest) {   // un motard assis : jambes, buste, bras sur le guidon, casque (ou pas)
    const sk = mat(SKINS_M[k % 4], { metalness: 0, roughness: .7 }), sh = mat(vest ? "#f2d12e" : SHIRTS_M[k % 6], { metalness: 0, roughness: .9 }), pt = mat(["#1b1b1f", "#2b3a55", "#4a3b2a"][k % 3], { metalness: 0, roughness: .9 });
    addBox(g, .45, .16, .36, x + .05, .92, 0, pt); [1, -1].forEach(s2 => { addBox(g, .14, .5, .13, x + .3, .62, s2 * .2, pt); addBox(g, .22, .08, .12, x + .38, .38, s2 * .2, mat("#111")); });
    const b = addBox(g, .26, .62, .4, x, 1.3, 0, sh, true); b.rotation.z = -.25;
    [1, -1].forEach(s2 => { const ar = addBox(g, .5, .1, .1, x + .3, 1.38, s2 * .24, sh); ar.rotation.z = -.35; });
    const hd = new THREE.Mesh(new THREE.SphereGeometry(.13, 10, 8), sk); hd.position.set(x + .1, 1.75, 0); g.add(hd);
    if (k % 3) { const hm = new THREE.Mesh(new THREE.SphereGeometry(.16, 10, 8, 0, Math.PI * 2, 0, Math.PI / 1.7), mat(["#111", "#c0392b", "#f4f4f2"][k % 3], { roughness: .3 })); hm.position.set(x + .1, 1.77, 0); g.add(hm); }
  }
  function makeMoto(c) {
    const k0 = c.tIdx || 0, g = new THREE.Group(), body = mat(MOTO_COL[k0 % MOTO_COL.length]), tyre = mat("#141414", { roughness: .9, metalness: 0 }), ch = mat("#9aa3ab", { metalness: .8, roughness: .3 });
    [.65, -.65].forEach(x => { const w = new THREE.Mesh(new THREE.TorusGeometry(.27, .07, 8, 18), tyre); w.position.set(x, .32, 0); g.add(w); const hub = new THREE.Mesh(new THREE.CylinderGeometry(.12, .12, .08, 12), ch); hub.rotation.x = Math.PI / 2; hub.position.set(x, .32, 0); g.add(hub); });
    addBox(g, 1.05, .14, .14, 0, .55, 0, ch); const fk = addBox(g, .06, .6, .06, .58, .6, 0, ch); fk.rotation.z = .35;
    addBox(g, .45, .25, .3, .2, .82, 0, body, true); addBox(g, .3, .28, .26, -.05, .5, 0, mat("#2a2a2e"));   // réservoir, moteur
    addBox(g, .7, .1, .3, -.3, .9, 0, mat("#1b1b1f")); addBox(g, .06, .06, .62, .5, 1.12, 0, mat("#1b1b1f")); addBox(g, .05, .1, .16, .62, .98, 0, headMat); addBox(g, .04, .07, .12, -.72, .82, 0, tailMat);
    addBox(g, .5, .05, .05, -.45, .4, .14, ch);   // pot d'échappement
    rider(g, -.18, k0, c.wewa); if (c.pass) rider(g, -.55, k0 + 2, false);
    return g;
  }
  const doorMat = new THREE.MeshPhysicalMaterial({ color: "#20303f", metalness: .6, roughness: .15, transparent: true, opacity: .85 });
  const doorFrameMat = new THREE.MeshStandardMaterial({ color: "#070a0e", roughness: .9 });
  function addBusDoor(m, c) { // porte double : deux battants qui coulissent quand le bus s'arrête
    const L = c.hl ? c.hl * 2 * S : 7.2, Wd = 2.3, glb = m.userData.glbBus, dx = glb ? 2.9 : L / 2 * .55, z = Wd / 2 + (glb ? -.02 : .03), lw = glb ? .23 : .3, y = glb ? 1.48 : 1.4;
    const hole = glb ? null : addBox(m, 1.2, 2.1, .02, dx, 1.4, z, doorFrameMat);
    const a = addBox(m, lw * 2 - .02, 2.0, .04, dx - lw, y, z + .02, doorMat), b = addBox(m, lw * 2 - .02, 2.0, .04, dx + lw, y, z + .02, doorMat);
    m.userData.door = { a, b, dx, z, hole, lw, y };
  }
  function animDoor(c, m) {
    const D = m.userData.door; if (!D) return; const o = Math.max(0, Math.min(1, c.door || 0));
    D.a.position.set(D.dx - D.lw - o * D.lw * 1.8, D.y, D.z + .02 + o * .1); D.b.position.set(D.dx + D.lw + o * D.lw * 1.8, D.y, D.z + .02 + o * .1);
  }
  const TRAFFIC_COLS = ["#5b6476", "#9aa0ad", "#3f6e8c", "#8c6a3f", "#6b3f3f", "#4f7a59", "#d9d9d9"];
  const models = new Map();
  let playerModel = null, playerDef = null;
  // niveau de détail : modèles Blender détaillés près de la caméra, modèles légers au loin
  const LOD_NEAR = MOBILE ? 45 : 70;
  function modelFor(c) {
    let m = models.get(c);
    const C3 = window.ZBOSS_CARS3D;
    const d = Math.hypot(c.x * S - camPos.x, c.y * S - camPos.z), mine = c.kind === "player";
    if (m && C3) {
      const wantHi = mine || (m.userData.hi ? d < LOD_NEAR + 15 : d < LOD_NEAR);
      if ((m.userData.ver !== undefined && m.userData.hi && m.userData.ver !== C3.version) || (m.userData.hi !== undefined && m.userData.hi !== wantHi)) { scene.remove(m); models.delete(c); m = null; }
    }
    if (m && mine && !!m.userData.moto !== !!c.moto) { scene.remove(m); models.delete(c); m = null; }   // le personnage monte sur une moto-taxi, puis en descend
    if (m && c.bus && C3 && C3.has("bus") && !m.userData.glbBus) { scene.remove(m); models.delete(c); m = null; }   // le bus détaillé vient d'arriver
    if (!m) {
      if (C3) {
        const hi = mine || d < LOD_NEAR, o = { lod: hi ? "high" : "low", shadow: hi && (mine || !MOBILE) };
        if (c.truck) m = makeTruck(c); else if (c.moto) m = makeMoto(c); else
        if (mine) m = C3.build(c.carDef.id, Object.assign(o, { color: c.carDef.color }));
        else if (c.kind === "cop" || c.kind === "block") m = C3.build("police", o);
        else if (c.bus) m = C3.bus();
        else if (c.taxi) m = C3.build("taxi", o);
        else m = C3.build(["sedan", "suv", "hatch"][c.tIdx % 3], Object.assign(o, { color: TRAFFIC_COLS[c.tIdx % TRAFFIC_COLS.length] }));
        if (!c.bus && !c.truck && !c.moto) m.userData.hi = hi;
      }
      else if (c.truck) m = makeTruck(c);
      else if (c.moto) m = makeMoto(c);
      else if (c.kind === "player") m = makeCarModel("car", c.carDef.color, { low: true, spoiler: ["kasai", "gombe", "kivu"].includes(c.carDef.id) });
      else if (c.kind === "cop" || c.kind === "block") m = makeCarModel("police", "#f2f4f8");
      else if (c.bus) m = makeCarModel("bus");
      else m = makeCarModel("car", c.taxi ? "#f2c230" : TRAFFIC_COLS[c.tIdx % TRAFFIC_COLS.length], { taxi: c.taxi });
      if (c.moto) m.userData.moto = true;
      if (c.bus) addBusDoor(m, c);
      scene.add(m); models.set(c, m);
    }
    m.userData.seen = frame;
    return m;
  }
  // phares du joueur et gyrophare partagé
  const headLight = new THREE.SpotLight("#fff1d0", MOBILE ? 0 : 2.2, 70, .45, .5, 1.2); scene.add(headLight, headLight.target);
  const sirenLight = new THREE.PointLight("#ff2d4a", 0, 30, 2); scene.add(sirenLight);
  // herses
  const spikeMat = new THREE.MeshStandardMaterial({ color: "#c9ccd6", metalness: .8, roughness: .3 });
  const spikeModels = new Map();
  // hélicoptère
  const heli = new THREE.Group();
  { addBox(heli, 4, 1.6, 1.8, 0, 0, 0, mat("#1d2230"), true); addBox(heli, 4, .4, .4, -3.6, .3, 0, mat("#1d2230")); heli.userData.rotor = addBox(heli, 11, .05, .3, 0, 1.1, 0, mat("#888")); heli.userData.rotor2 = addBox(heli, .3, .05, 11, 0, 1.1, 0, mat("#888"));
    const cone = new THREE.Mesh(new THREE.ConeGeometry(9, 30, 24, 1, true), new THREE.MeshBasicMaterial({ color: "#dfeaff", transparent: true, opacity: .12, depthWrite: false, side: THREE.DoubleSide }));
    cone.position.y = -15; heli.add(cone); heli.visible = false; scene.add(heli); }
  const heliSpot = new THREE.Mesh(new THREE.CircleGeometry(9, 24), new THREE.MeshBasicMaterial({ color: "#eaf2ff", transparent: true, opacity: .28, depthWrite: false }));
  heliSpot.rotation.x = -Math.PI / 2; heliSpot.visible = false; scene.add(heliSpot);
  // particules (étincelles, fumée, nitro)
  const PMAX = 400, pGeo = new THREE.BufferGeometry(), pPos = new Float32Array(PMAX * 3), pCol = new Float32Array(PMAX * 3);
  pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3)); pGeo.setAttribute("color", new THREE.BufferAttribute(pCol, 3));
  const points = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: .5, vertexColors: true, transparent: true, opacity: .9, depthWrite: false })); points.frustumCulled = false; scene.add(points);

  // ------------------------------------------------------------ Caméras
  const CAMS = ["chase", "heli", "tv"], CAM_NAMES = { chase: "poursuite", heli: "hélico", tv: "télé" };
  let camMode = "chase"; try { const s = localStorage.getItem("zboss_cam3d"); if (CAMS.includes(s)) camMode = s; } catch (e) { }
  const camPos = new THREE.Vector3(MAP.start.x * S, 30, MAP.start.y * S), camLook = new THREE.Vector3(MAP.start.x * S, 0, MAP.start.y * S);
  let camYaw = 0, tvSpot = null, frame = 0, lastGame = 0, idleT = 0;
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();

  function clearPath(x0, z0, x1, z1) { // la caméra ne traverse pas les immeubles (coordonnées en mètres)
    for (let t = .15; t <= 1.001; t += .15) if (solidAt((x0 + (x1 - x0) * t) / S, (z0 + (z1 - z0) * t) / S)) return t - .15;
    return 1;
  }
  function chooseTv(p) {
    const sp = Math.hypot(p.vx, p.vy) || 1, fx = p.vx / sp, fy = p.vy / sp;
    const ahead = { x: p.x + fx * 650, y: p.y + fy * 650 };
    const q = nodes[nearestNode(ahead.x, ahead.y)], o = nodes[q.nb[0]] || { x: q.x + 1, y: q.y };
    const ra = Math.atan2(o.y - q.y, o.x - q.x), side = Math.random() < .5 ? 1 : -1, off = q.w / 2 + 30;
    return new THREE.Vector3((q.x - Math.sin(ra) * off * side) * S, 2.2 + Math.random() * 3, (q.y + Math.cos(ra) * off * side) * S);
  }
  function footClear(x0, z0, x1, z1) { // caméra à pied : ne traverse ni les murs du showroom ni les immeubles
    const wb = WORLD.walkBlocked || solidAt;
    for (let t = .1; t <= 1.001; t += .1) if (wb((x0 + (x1 - x0) * t) / S, (z0 + (z1 - z0) * t) / S)) return Math.max(0, t - .1);
    return 1;
  }
  let sitOrbit = 0;
  function updateCamera(G, dt) {
    if (G.room) { roomCamera(G, dt); return; }
    if (G.foot && G.foot.inBus) {
      const c = G.foot.inBus, bx = c.x * S, bz = c.y * S;
      camYaw += angDiff(camYaw, c.a) * Math.min(1, dt * 2.5);
      const cx = Math.cos(camYaw), cz = Math.sin(camYaw), t = clearPath(bx, bz, bx - cx * 13, bz - cz * 13), dd = Math.max(5, 13 * t);
      tmp.set(bx - cx * dd + -cz * 2.5, 6.5, bz - cz * dd + cx * 2.5); camPos.lerp(tmp, Math.min(1, dt * 3));
      tmp2.set(bx + cx * 10, 1.6, bz + cz * 10); camLook.lerp(tmp2, Math.min(1, dt * 4));
      camera.fov += (64 - camera.fov) * Math.min(1, dt * 3); camera.updateProjectionMatrix();
      camera.position.copy(camPos); camera.lookAt(camLook);
      return;
    }
    if (G.foot) {
      const f = G.foot, fx_ = f.x * S, fz_ = f.y * S;
      if (f.sit) { // assis : la caméra tourne lentement autour, comme un regard sur le quartier
        sitOrbit += dt * .12;
        const a = f.a + Math.PI * .8 + Math.sin(sitOrbit) * 1.1, dist = 4.6;
        const t = footClear(fx_, fz_, fx_ + Math.cos(a) * dist, fz_ + Math.sin(a) * dist), dd = Math.max(.8, dist * t);
        tmp.set(fx_ + Math.cos(a) * dd, 1.9, fz_ + Math.sin(a) * dd); camPos.lerp(tmp, Math.min(1, dt * 2));
        tmp2.set(fx_ + Math.cos(f.a) * 6, 1.1, fz_ + Math.sin(f.a) * 6); camLook.lerp(tmp2, Math.min(1, dt * 3));
        camera.fov += (62 - camera.fov) * Math.min(1, dt * 3); camera.updateProjectionMatrix();
        camera.position.copy(camPos); camera.lookAt(camLook); camYaw = f.a;
        return;
      }
      sitOrbit = 0;
      camYaw += angDiff(camYaw, f.a) * Math.min(1, dt * 4);
      const cx = Math.cos(camYaw), cz = Math.sin(camYaw), dist = 3.4;
      const t = footClear(fx_, fz_, fx_ - cx * dist, fz_ - cz * dist), dd = Math.max(.6, dist * t);
      tmp.set(fx_ - cx * dd, 2.05, fz_ - cz * dd); camPos.lerp(tmp, Math.min(1, dt * 8));
      tmp2.set(fx_ + cx * 3, 1.45, fz_ + cz * 3); camLook.lerp(tmp2, Math.min(1, dt * 10));
      camera.fov += (58 - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix();
      camera.position.copy(camPos); camera.lookAt(camLook);
      return;
    }
    const p = G.player, px = p.x * S, pz = p.y * S, sp = Math.hypot(p.vx, p.vy), ratio = Math.min(1.2, sp / p.maxSpeed);
    camYaw += angDiff(camYaw, Math.atan2(p.vy, p.vx) * (sp > 60 ? 1 : 0) + (sp > 60 ? 0 : p.a)) * Math.min(1, dt * 3.2);
    const fx = Math.cos(camYaw), fz = Math.sin(camYaw);
    let fov = 62;
    if (camMode === "chase") {
      const dist = 4.7 + ratio * 1.5, h = 1.7 + ratio * .35; // caméra proche, derrière le pare-chocs
      let tx = px - fx * dist, tz = pz - fz * dist;
      const t = clearPath(px, pz, tx, tz); tx = px + (tx - px) * Math.max(.35, t); tz = pz + (tz - pz) * Math.max(.35, t);
      tmp.set(tx, h + (t < 1 ? 1.5 : 0), tz);
      camPos.lerp(tmp, Math.min(1, dt * 9));
      tmp2.set(px + fx * 5, .95, pz + fz * 5); camLook.lerp(tmp2, Math.min(1, dt * 12));
      fov = 60 + ratio * 16 + (p.inp.nitro ? 8 : 0);
    } else if (camMode === "heli") {
      tmp.set(px - fx * 20, 72, pz - fz * 20); camPos.lerp(tmp, Math.min(1, dt * 2.5));
      tmp2.set(px + fx * 12, 0, pz + fz * 12); camLook.lerp(tmp2, Math.min(1, dt * 5)); fov = 48;
    } else {
      if (!tvSpot || tvSpot.distanceTo(tmp.set(px, tvSpot.y, pz)) > 95 || clearPath(tvSpot.x, tvSpot.z, px, pz) < 1) tvSpot = chooseTv(p);
      camPos.copy(tvSpot); camLook.lerp(tmp2.set(px, .9, pz), Math.min(1, dt * 10));
      fov = Math.max(18, Math.min(60, 900 / Math.max(10, camPos.distanceTo(camLook))));
    }
    camera.fov += (fov - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix();
    const shake = G.shake * .02; camera.position.set(camPos.x + (Math.random() - .5) * shake, camPos.y + (Math.random() - .5) * shake, camPos.z);
    camera.lookAt(camLook);
  }

  // ------------------------------------------------------------ Intérieurs 3D (pionniers) : pièces meublées, construites hors de la carte
  // Mobilier dessiné ici (formes simples, couleurs de Kinshasa) : rien à télécharger, tout reste léger sur téléphone.
  const ROOM3 = { key: null, g: null, fans: [], floorTiles: null, lights: [], plates: new Map(), proxies: new Map(), cam: "suivi", ang: 0, lasers: [], eq: [], water: null };
  const RM = (c, o) => PL.M(c, o);
  const RMAT = { wood: RM("#8a5a35", { roughness: .6 }), dark: RM("#3a2418", { roughness: .6 }), white: RM("#f4f2ee", { roughness: .5 }), steel: RM("#aab2bb", { roughness: .3, metalness: .7 }), black: RM("#15161a", { roughness: .5 }),
    plastic: RM("#d63031", { roughness: .45 }), plastic2: RM("#2b6cb0", { roughness: .45 }), cloth: RM("#7a1f2b", { roughness: .9 }), green: RM("#2f8f46", { roughness: .8 }), gold: RM("#d4af37", { roughness: .3, metalness: .8 }), glass: PL.glass };
  const goodsTex = kind => canvasTex(512, 256, (c, w, h) => {
    c.fillStyle = "#e9e2d2"; c.fillRect(0, 0, w, h);
    const cols = kind === "shoes" ? ["#1b1b1b", "#f4f4f4", "#a0522d", "#d63031", "#2b6cb0"] : ["#d63031", "#0984e3", "#fdcb6e", "#00b894", "#e17055", "#ffffff", "#6c5ce7", "#2d3436"];
    for (let r = 0; r < 4; r++) { c.fillStyle = "#8a6a4a"; c.fillRect(0, (r + 1) * h / 4 - 8, w, 8); for (let i = 0; i < 22; i++) { c.fillStyle = cols[(i * 7 + r * 3) % cols.length]; const ww = kind === "shoes" ? 18 : 14 + (i % 3) * 4, hh = kind === "shoes" ? 16 : 30 + ((i + r) % 3) * 10; c.fillRect(6 + i * 23, (r + 1) * h / 4 - 8 - hh, ww, hh); } }
  });
  const GOODS = { food: goodsTex("food"), shoes: goodsTex("shoes") };
  const FRIDGE_T = canvasTex(512, 256, (c, w, h) => { c.fillStyle = "#cfe8f5"; c.fillRect(0, 0, w, h); for (let r = 0; r < 4; r++) for (let i = 0; i < 30; i++) { c.fillStyle = ["#c0392b", "#16a085", "#f39c12", "#2c3e50", "#8e44ad"][(i + r) % 5]; c.fillRect(6 + i * 17, 14 + r * 60, 10, 40); } c.fillStyle = "rgba(255,255,255,.25)"; for (let i = 0; i < 4; i++) c.fillRect(i * w / 4, 0, 4, h); });
  const TV_T = canvasTex(256, 144, (c, w, h) => { c.fillStyle = "#2f8f46"; c.fillRect(0, 0, w, h); c.strokeStyle = "#fff"; c.lineWidth = 3; c.strokeRect(10, 10, w - 20, h - 20); c.beginPath(); c.moveTo(w / 2, 10); c.lineTo(w / 2, h - 10); c.stroke(); c.beginPath(); c.arc(w / 2, h / 2, 22, 0, 6.3); c.stroke(); c.fillStyle = "#fff"; c.font = "700 16px Arial"; c.fillText("LIGUE DE KIN  2 - 1", 14, 30); });
  const FAMILY_T = canvasTex(256, 180, (c, w, h) => { c.fillStyle = "#f3e6cf"; c.fillRect(0, 0, w, h); c.fillStyle = "#7a5a3a"; c.fillRect(0, h * .7, w, h * .3); [[.25, "#3b2414", "#c0392b"], [.45, "#2a1a10", "#1e3a8a"], [.65, "#3b2414", "#e8a317"], [.8, "#2a1a10", "#16a085"]].forEach(([x, sk, cl], i) => { const s2 = i > 1 ? .75 : 1; c.fillStyle = cl; c.fillRect(w * x - 18 * s2, h * (.42 + (1 - s2) * .4), 36 * s2, 70 * s2); c.fillStyle = sk; c.beginPath(); c.arc(w * x, h * (.32 + (1 - s2) * .4), 15 * s2, 0, 6.3); c.fill(); }); });
  const RUG_T = canvasTex(256, 256, (c, w, h) => { c.fillStyle = "#8e1b2a"; c.fillRect(0, 0, w, h); c.strokeStyle = "#e8a317"; c.lineWidth = 10; c.strokeRect(14, 14, w - 28, h - 28); c.lineWidth = 4; c.strokeStyle = "#f6e7c8"; c.strokeRect(34, 34, w - 68, h - 68); c.fillStyle = "#1e3a8a"; c.beginPath(); c.moveTo(w / 2, 60); c.lineTo(w - 60, h / 2); c.lineTo(w / 2, h - 60); c.lineTo(60, h / 2); c.closePath(); c.fill(); c.fillStyle = "#e8a317"; c.beginPath(); c.arc(w / 2, h / 2, 26, 0, 6.3); c.fill(); });
  const OUT_T = canvasTex(256, 256, (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "#9fd0ff"); g.addColorStop(.55, "#ffe2b8"); g.addColorStop(.56, "#6e6a66"); g.addColorStop(1, "#4b4744"); c.fillStyle = g; c.fillRect(0, 0, w, h); c.fillStyle = "#3d6b3a"; c.fillRect(0, h * .4, w * .3, h * .16); });
  function tilesTex(a, b, n, line) { return canvasTex(256, 256, (c, w, h) => { const s = w / n; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { c.fillStyle = (i + j) % 2 ? a : b; c.fillRect(i * s, j * s, s, s); } c.strokeStyle = line || "rgba(0,0,0,.12)"; c.lineWidth = 2; for (let i = 0; i <= n; i++) { c.beginPath(); c.moveTo(i * s, 0); c.lineTo(i * s, h); c.stroke(); c.beginPath(); c.moveTo(0, i * s); c.lineTo(w, i * s); c.stroke(); } }); }
  function planksTex(a, b) { return canvasTex(256, 256, (c, w, h) => { for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? a : b; c.fillRect(0, i * 32, w, 32); c.fillStyle = "rgba(0,0,0,.18)"; c.fillRect(0, i * 32, w, 2); c.fillRect(((i * 97) % 200) + 20, i * 32, 2, 32); } }); }
  const ROOM_STYLE = {
    alim: { floor: () => tilesTex("#f2f2ee", "#e3e1da", 4), wall: "#f3efe4", band: "#2f8f46", light: "#fff4e0" },
    phones: { floor: () => tilesTex("#f4f6fa", "#e6eaf1", 4), wall: "#eef3fb", band: "#2b6cb0", light: "#f2f6ff" },
    magasin: { floor: () => planksTex("#d9b48a", "#cfa77b"), wall: "#fbeef4", band: "#c2185b", light: "#fff1f6" },
    resto: { floor: () => tilesTex("#b4583a", "#a24e33", 4, "rgba(255,255,255,.2)"), wall: "#f1c76b", band: "#8a5a35", light: "#ffd9a0" },
    club: { floor: () => tilesTex("#121218", "#1b1b24", 4), wall: "#24102e", band: "#ff2bd6", light: "#b04bff" },
    eglise: { floor: () => planksTex("#a36b3f", "#93603a"), wall: "#f5ecd8", band: "#9b6a3c", light: "#fff2d6" },
    hopital: { floor: () => tilesTex("#f4f8f8", "#e6eeee", 4), wall: "#f7fbfb", band: "#16a085", light: "#f4fffd" },
    police: { floor: () => tilesTex("#e2e6ec", "#d3d8e0", 4), wall: "#e6ebf3", band: "#22345c", light: "#f2f5ff" },
    salle: { floor: () => planksTex("#6b4423", "#5d3a1e"), wall: "#efe6d2", band: "#7a1f2b", light: "#fff0d0" },
    office: { floor: () => tilesTex("#eceff3", "#dde2e8", 4), wall: "#eef1f5", band: "#3f6e9a", light: "#f6f8ff" },
    maison: { floor: () => tilesTex("#e8dcc6", "#dccfb6", 4, "rgba(0,0,0,.08)"), wall: "#f4e7c9", band: "#8a5a35", light: "#ffe7bf" },
    appart: { floor: () => tilesTex("#f1efe9", "#e4e0d7", 3, "rgba(0,0,0,.06)"), wall: "#eef0ea", band: "#5d5a55", light: "#fff4e2" },
    openspace: { floor: () => tilesTex("#d7dbe0", "#cdd2d8", 6, "rgba(0,0,0,.05)"), wall: "#f2f4f7", band: "#1d4ed8", light: "#f4f7ff" },
    concert: { floor: () => tilesTex("#16161c", "#1e1e26", 6), wall: "#120a1c", band: "#ff3b6b", light: "#c04bff" },
    piscine: { floor: () => tilesTex("#efe7d6", "#e4dac6", 3, "rgba(0,0,0,.06)"), wall: "#f7f3ea", band: "#2fb6e0", light: "#fff8ea" },
  };
  // eau de la piscine : reflets qui bougent (texture déplacée à chaque image)
  const WATER_T = (() => { const t = canvasTex(256, 256, (c, w, h) => { c.fillStyle = "#1fa3d6"; c.fillRect(0, 0, w, h); for (let i = 0; i < 70; i++) { c.strokeStyle = `rgba(255,255,255,${.12 + Math.random() * .25})`; c.lineWidth = 1 + Math.random() * 2.5; c.beginPath(); const x = Math.random() * w, y = Math.random() * h; c.moveTo(x, y); c.bezierCurveTo(x + 15, y - 8, x + 30, y + 8, x + 45, y); c.stroke(); } }, true); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; })();
  // un meuble : x vers la droite, z vers l'avant (le côté « client »), centré au sol
  function furn(t, m, R) {
    const g = new THREE.Group(), w = m.w * S, d = m.d * S;
    const B = (W_, H_, D_, x, y, z, mat) => pbox(g, W_, H_, D_, x, y, z, mat);
    if (t === "counter" || t === "bar") {
      B(w, 1.02, d, 0, .51, 0, t === "bar" ? RMAT.dark : RMAT.wood); B(w + .08, .06, d + .1, 0, 1.05, 0, t === "bar" ? RMAT.black : RMAT.white);
      if (t === "counter") { B(.36, .22, .3, w * .25, 1.19, 0, RMAT.black); B(.32, .2, .03, w * .25, 1.38, -.06, PL.glow("#7dff8a")); }
      if (t === "bar") for (let i = 0; i < 10; i++) { const b = new THREE.Mesh(new THREE.CylinderGeometry(.035, .035, .26, 8), PL.glow(["#2ecc71", "#e67e22", "#ecf0f1", "#c0392b"][i % 4])); b.position.set(-w / 2 + .3 + i * (w - .6) / 9, 1.21, -d * .25); g.add(b); }
      if (m.label) signBoard(g, m.label, null, Math.min(w, 3.2), 2.35, d / 2, "#ffffff", t === "bar" ? "#b04bff" : "#c0392b"), g.children[g.children.length - 1].rotation.y = 0;
    } else if (t === "shelf") {
      const long = Math.max(w, d), alongX = w >= d, tex = new THREE.MeshStandardMaterial({ map: m.shoes ? GOODS.shoes : GOODS.food, roughness: .8 });
      const mats = alongX ? [RMAT.wood, RMAT.wood, RMAT.wood, RMAT.wood, tex, tex] : [tex, tex, RMAT.wood, RMAT.wood, RMAT.wood, RMAT.wood];
      const o = new THREE.Mesh(new THREE.BoxGeometry(w, 1.9, d), mats); o.position.y = .95; g.add(o); void long;
    } else if (t === "fridges" || t === "fridge") {
      B(w, 2.05, d, 0, 1.02, 0, RMAT.white); if (R.kind === "maison" || R.kind === "appart") { B(w - .06, .02, .02, 0, 1.3, d / 2 + .01, RMAT.dark); B(.04, .3, .04, w / 2 - .12, 1.55, d / 2 + .03, RMAT.steel); B(.04, .3, .04, w / 2 - .12, .95, d / 2 + .03, RMAT.steel); } else pplane(g, w - .1, 1.8, new THREE.MeshBasicMaterial({ map: FRIDGE_T }), 0, 1.05, d / 2 + .01, 0);
    } else if (t === "crates") {
      for (let i = 0; i < 3; i++) for (let k = 0; k < 2; k++) B(.55, .3, .4, -w / 2 + .35 + i * .62, .15 + k * .3, 0, [RMAT.plastic, RMAT.plastic2, RM("#f2c230")][(i + k) % 3]);
    } else if (t === "rack") {
      B(.04, 1.6, .04, -w / 2, .8, 0, RMAT.steel); B(.04, 1.6, .04, w / 2, .8, 0, RMAT.steel); B(w, .03, .03, 0, 1.55, 0, RMAT.steel);
      for (let i = 0; i < 12; i++) B(.05, .8, .42, -w / 2 + .15 + i * (w - .3) / 11, 1.12, 0, RM(["#ff4f9a", "#f2c230", "#3fa9ff", "#2ecc71", "#e8a317", "#8e44ad", "#ffffff"][i % 7], { roughness: .9 }));
    } else if (t === "mirror") {
      B(w, 1.9, .05, 0, 1.15, 0, RMAT.dark); pplane(g, w - .12, 1.78, new THREE.MeshStandardMaterial({ color: "#cfe3ee", roughness: .02, metalness: 1 }), 0, 1.15, .03, 0);
    } else if (t === "cabin") {
      B(.05, 2.2, d, -w / 2, 1.1, 0, RMAT.white); B(.05, 2.2, d, w / 2, 1.1, 0, RMAT.white); B(w, 2.2, .05, 0, 1.1, -d / 2, RMAT.white);
      pplane(g, w, 1.9, RM("#7a1f2b", { roughness: 1, side: THREE.DoubleSide }), 0, 1.2, d / 2, 0);
    } else if (t === "mannequin") {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(.17, .13, .75, 12), RM(["#ff4f9a", "#3fa9ff"][Math.round(m.x) % 2 ? 0 : 1])); body.position.y = 1.2; g.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(.11, 12, 10), RMAT.white); head.position.y = 1.7; g.add(head); B(.05, .85, .05, 0, .42, 0, RMAT.steel); B(.35, .04, .35, 0, .02, 0, RMAT.black);
    } else if (t === "vitrine") {
      B(w, .9, d, 0, .45, 0, RMAT.white); const gl = B(w, .3, d, 0, 1.05, 0, RMAT.glass);
      for (let i = 0; i < 8; i++) B(.08, .015, .16, -w / 2 + .3 + i * (w - .6) / 7, .92, 0, RMAT.black); void gl;
    } else if (t === "poster") {
      pplane(g, w, .7, new THREE.MeshBasicMaterial({ map: PL.txt(1024, 128, "#14304f", [{ t: m.label || "", f: "800 52px Inter, Arial, sans-serif", c: "#ffffff", y: .55 }]) }), 0, 2.2, .02, 0);
    } else if (t === "desk") {
      B(w, .06, d, 0, .76, 0, RMAT.wood); [-1, 1].forEach(k => B(.05, .74, d - .05, k * (w / 2 - .05), .37, 0, RMAT.dark));
      if (m.pc) { B(.5, .32, .03, 0, 1.0, -d / 4, RMAT.black); B(.46, .27, .01, 0, 1.0, -d / 4 - .02, PL.glow("#5fa8ff")); B(.4, .02, .14, 0, .8, d / 6, RMAT.black); }
      if (m.w > 40) for (let i = 0; i < 5; i++) { B(.3, .2, .02, -w / 2 + .7 + i * (w - 1.4) / 4, .9, -d / 4, RMAT.black); }
    } else if (t === "guichets") {
      B(w, 1.1, d, 0, .55, 0, RMAT.wood); B(w, .05, d + .1, 0, 1.12, 0, RMAT.white); B(w, .9, .03, 0, 1.6, 0, RMAT.glass);
      for (let i = 0; i <= 6; i++) B(.05, .95, .06, -w / 2 + i * w / 6, 1.6, 0, RMAT.steel);
      signBoard(g, m.label || "GUICHET", null, Math.min(w * .7, 5), 2.55, .02, "#14304f", "#ffffff"); g.children[g.children.length - 1].rotation.y = 0;
    } else if (t === "chair" || t === "stool") {
      const mat = t === "stool" ? RMAT.black : m.white ? RMAT.white : R.kind === "resto" ? RMAT.plastic : R.kind === "hopital" ? RMAT.plastic2 : RMAT.dark;
      B(.44, .05, .44, 0, .45, 0, mat); [-1, 1].forEach(a => [-1, 1].forEach(b => B(.035, .45, .035, a * .18, .22, b * .18, mat)));
      if (t === "chair") B(.44, .48, .05, 0, .72, -.2, mat); else B(.44, .05, .44, 0, .7, 0, mat);
    } else if (t === "table") {
      B(w, .05, d, 0, .75, 0, R.kind === "resto" ? RMAT.white : RMAT.wood); B(.08, .72, .08, 0, .37, 0, RMAT.steel); B(.5, .03, .5, 0, .02, 0, RMAT.steel);
      const bottle = new THREE.Mesh(new THREE.CylinderGeometry(.035, .04, .28, 8), PL.glow("#2e7d32")); bottle.position.set(.15, .92, .1); g.add(bottle);
    } else if (t === "tv") {
      B(w, .62 * w / 1.2 * .5 + .3, .05, 0, 2.0, 0, RMAT.black); pplane(g, w - .12, (.62 * w / 1.2 * .5 + .3) - .1, new THREE.MeshBasicMaterial({ map: TV_T }), 0, 2.0, .03, 0);
    } else if (t === "dj") {
      B(w, 1.0, d, 0, .5, 0, RMAT.black); pplane(g, w - .1, .7, new THREE.MeshBasicMaterial({ color: "#ff2bd6" }), 0, .5, d / 2 + .01, 0);
      [-1, 1].forEach(k => { const p2 = new THREE.Mesh(new THREE.CylinderGeometry(.18, .18, .03, 20), RMAT.steel); p2.position.set(k * .6, 1.03, 0); g.add(p2); }); B(.4, .05, .25, 0, 1.03, 0, RMAT.steel);
    } else if (t === "speaker") {
      B(w, 1.7, d, 0, .85, 0, RMAT.black); [.5, 1.25].forEach(y => { const c2 = new THREE.Mesh(new THREE.CylinderGeometry(y < 1 ? .32 : .18, y < 1 ? .32 : .18, .02, 18), RM("#333")); c2.rotation.x = Math.PI / 2; c2.position.set(0, y, d / 2 + .01); g.add(c2); });
    } else if (t === "dancefloor") {
      const n = 6, cw = w / n, cd = d / n, tiles = [];
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const mat = new THREE.MeshBasicMaterial({ color: "#222" }); const tl = new THREE.Mesh(new THREE.PlaneGeometry(cw * .94, cd * .94), mat); tl.rotation.x = -Math.PI / 2; tl.position.set(-w / 2 + (i + .5) * cw, .02, -d / 2 + (j + .5) * cd); g.add(tl); tiles.push(tl); }
      ROOM3.floorTiles = tiles;
      const ball = new THREE.Mesh(new THREE.SphereGeometry(.3, 14, 10), RM("#dddddd", { metalness: 1, roughness: .15 })); ball.position.set(0, R.H * S - .6, 0); g.add(ball);
    } else if (t === "sofa") {
      const sc = m.color || "#5b2a86", rf = m.leather ? .32 : .9; B(w, .42, d, 0, .21, 0, RM(sc, { roughness: rf })); B(w, .5, .2, 0, .6, -d / 2 + .1, RM(sc, { roughness: rf })); [-1, 1].forEach(k => B(.18, .3, d, k * (w / 2 - .09), .55, 0, RM(m.color ? sc : "#4a2070")));
    } else if (t === "lowtable") {
      B(w, .05, d, 0, .42, 0, RMAT.glass); B(w * .8, .4, d * .8, 0, .2, 0, RMAT.black);
      for (let i = 0; i < 3; i++) { const gl2 = new THREE.Mesh(new THREE.CylinderGeometry(.04, .03, .12, 8), PL.glow("#ffd23f")); gl2.position.set(-.3 + i * .3, .51, 0); g.add(gl2); }
    } else if (t === "stage") {
      B(w, .6, d, 0, .3, 0, RMAT.wood); B(w * .9, .02, d * .85, 0, .61, 0, RM("#8e1b2a", { roughness: 1 }));
      [-1, 1].forEach(k => { const v = new THREE.Mesh(new THREE.CylinderGeometry(.18, .12, .5, 12), RMAT.gold); v.position.set(k * (w / 2 - .5), .85, -d / 2 + .5); g.add(v); const fl = new THREE.Mesh(new THREE.SphereGeometry(.32, 10, 8), RM("#f2f2f2")); fl.position.set(k * (w / 2 - .5), 1.25, -d / 2 + .5); g.add(fl); });
    } else if (t === "pulpit") {
      B(.8, 1.15, .5, 0, .6 + .58, 0, RMAT.wood); B(.9, .05, .6, 0, 1.78, 0, RMAT.dark); B(.08, .3, .08, 0, 1.92, .1, RMAT.black);
    } else if (t === "cross") {
      B(.22, 3.2, .1, 0, 3.6, .05, RMAT.gold); B(1.6, .22, .1, 0, 4.4, .05, RMAT.gold);
      pplane(g, 4, 2.2, new THREE.MeshBasicMaterial({ map: PL.txt(1024, 512, "#5b1a1f", [{ t: "DIEU EST AMOUR", f: "900 110px 'Chakra Petch', Impact, sans-serif", c: "#ffd23f", y: .5, glow: 14 }]) }), 0, 1.9, .02, 0).position.x = 3.6;
    } else if (t === "drums") {
      [[-.4, .5, .3], [.1, .5, .25], [.5, .5, .22]].forEach(([x, y, r]) => { const dr = new THREE.Mesh(new THREE.CylinderGeometry(r, r, .4, 16), RM("#c0392b")); dr.position.set(x, .6 + y, 0); g.add(dr); });
      const cy2 = new THREE.Mesh(new THREE.CylinderGeometry(.3, .3, .01, 16), RMAT.gold); cy2.position.set(.8, 1.9, 0); g.add(cy2);
    } else if (t === "keyboard") {
      B(1.3, .1, .35, 0, .6 + .9, 0, RMAT.black); B(1.2, .02, .15, 0, .6 + .96, .08, RMAT.white); [-1, 1].forEach(k => B(.04, .9, .04, k * .5, .6 + .45, 0, RMAT.steel));
    } else if (t === "tribune") {
      B(w, .5, d, 0, .25, 0, RMAT.dark); B(w * .8, 1.1, .2, 0, 1.05, d / 2 - .1, RMAT.wood); B(w * .8, .06, d * .5, 0, 1.25, 0, RMAT.wood);
      signBoard(g, m.label || "", null, Math.min(w * .7, 6), 3.1, -d / 2 + .02, "#7a1f2b", "#ffd23f"); g.children[g.children.length - 1].rotation.y = 0;
      const em = new THREE.Mesh(new THREE.CircleGeometry(.5, 24), RMAT.gold); em.position.set(0, 2.1, -d / 2 + .03); g.add(em);
    } else if (t === "box") {
      B(w, 1.0, .06, 0, .5, d / 2, RMAT.wood); [-1, 1].forEach(k => B(.06, 1, d, k * w / 2, .5, 0, RMAT.wood));
      if (m.label) { const lb = pplane(g, w, .3, new THREE.MeshBasicMaterial({ map: PL.txt(512, 96, "#3a2418", [{ t: m.label, f: "800 44px Inter, Arial, sans-serif", c: "#fff", y: .55 }]) }), 0, .78, d / 2 + .04, 0); void lb; }
    } else if (t === "pew") {
      B(w, .06, d * .7, 0, .45, d * .1, RMAT.wood); B(w, .55, .06, 0, .75, -d / 2 + .03, RMAT.wood); [-1, 0, 1].forEach(k => B(.06, .45, d * .7, k * (w / 2 - .1), .22, d * .1, RMAT.dark));
    } else if (t === "bed") {
      B(w, .45, d, 0, .25, 0, RMAT.steel); B(w - .1, .18, d - .1, 0, .55, 0, RMAT.white); B(.4, .12, d - .3, -w / 2 + .3, .7, 0, RM("#dff3f1")); B(.06, .9, d, -w / 2, .55, 0, RMAT.steel);
      B(.04, 1.7, .04, -w / 2 - .2, .85, d / 2, RMAT.steel); const bag = new THREE.Mesh(new THREE.BoxGeometry(.14, .22, .05), RM("#e8f6ff", { transparent: true, opacity: .8 })); bag.position.set(-w / 2 - .2, 1.6, d / 2); g.add(bag);
    } else if (t === "curtain") {
      if (m.color) { [-1, 1].forEach(k => B(.25, 1.4, .06, k * (w / 2 - .12), .7, 0, RM(m.color, { roughness: 1 }))); B(w, .04, .04, 0, 1.42, 0, RMAT.steel); } else pplane(g, w, 1.9, RM(m.color || "#8fd3c7", { roughness: 1, transparent: true, opacity: .75, side: THREE.DoubleSide }), 0, 1.15, 0, 0);
    } else if (t === "cell") {
      for (let i = 0; i <= 12; i++) { const b = new THREE.Mesh(new THREE.CylinderGeometry(.025, .025, 2.6, 6), RMAT.steel); b.position.set(-w / 2 + i * w / 12, 1.3, d / 2); g.add(b); }
      B(w, .08, .08, 0, 2.55, d / 2, RMAT.steel); B(w, .08, .08, 0, 1.2, d / 2, RMAT.steel); [-1, 1].forEach(k => B(.15, 2.6, d, k * w / 2, 1.3, 0, RM("#c7ccd4"))); B(w * .5, .4, .7, w * .15, .2, -d / 2 + .5, RMAT.steel);
    } else if (t === "ticket") {
      B(.5, 1.4, .4, 0, .7, 0, RMAT.plastic2); B(.36, .26, .02, 0, 1.2, .21, PL.glow("#ffd23f"));
    } else if (t === "flag") {
      B(.05, 2.6, .05, 0, 1.3, 0, RMAT.gold); pplane(g, 1.3, .86, new THREE.MeshBasicMaterial({ map: flagTex, side: THREE.DoubleSide }), .67, 2.1, 0, 0);
    } else if (t === "wall") {   // cloison intérieure à mi-hauteur : on voit les chambres depuis la caméra
      B(w, 1.4, d, 0, .7, 0, RM(R.o.rich ? "#efe6d8" : "#e9dcc4", { roughness: .95 })); B(w + .02, .12, d + .02, 0, .06, 0, RMAT.dark); B(w + .04, .05, d + .04, 0, 1.42, 0, RMAT.white);
    } else if (t === "glasswall") {
      B(w, 2.4, d, 0, 1.2, 0, RMAT.glass); B(w + .02, .06, d + .02, 0, 2.4, 0, RMAT.steel); B(w + .02, .06, d + .02, 0, .03, 0, RMAT.steel);
    } else if (t === "homebed") {
      const sh = RM(m.sheet || "#e8a317", { roughness: .95 });
      B(w, .32, d, 0, .16, 0, RMAT.wood); B(w - .06, .2, d - .06, 0, .42, 0, RMAT.white); B(w * .7, .06, d - .04, w * .14, .54, 0, sh);
      const np = m.double ? 2 : 1; for (let k = 0; k < np; k++) B(.34, .12, np > 1 ? d / 2 - .12 : d - .2, -w / 2 + .28, .58, np > 1 ? (k - .5) * d / 2 : 0, RMAT.white);
      B(.08, 1.0, d + .04, -w / 2 - .02, .5, 0, RMAT.dark);
      if (m.king) { B(.1, 1.35, d + .2, -w / 2 - .06, .68, 0, RMAT.wood); [-1, 1].forEach(k => B(.45, .5, .4, -w / 2 + .2, .25, k * (d / 2 + .28), RMAT.wood)); }   // grande tête de lit et tables de chevet
    } else if (t === "wardrobe") {
      B(w, 2.0, d, 0, 1.0, 0, RMAT.wood); B(.02, 1.85, .02, 0, 1.02, d / 2 + .01, RMAT.dark); [-1, 1].forEach(k => B(.03, .18, .03, k * .08, 1.05, d / 2 + .02, RMAT.gold));
    } else if (t === "frame") {
      if (m.cross) { B(.06, .5, .04, 0, 1.75, .02, RMAT.dark); B(.32, .06, .04, 0, 1.86, .02, RMAT.dark); }
      else { B(w * .5, w * .36, .03, -w * .2, 1.7, .02, RMAT.dark); pplane(g, w * .44, w * .3, new THREE.MeshBasicMaterial({ map: FAMILY_T }), -w * .2, 1.7, .04, 0); const ck = new THREE.Mesh(new THREE.CylinderGeometry(.16, .16, .03, 20), RMAT.white); ck.rotation.x = Math.PI / 2; ck.position.set(w * .3, 1.95, .03); g.add(ck); B(.01, .11, .01, w * .3, 1.99, .05, RMAT.black); }
    } else if (t === "kitchen") {
      B(w, .9, d, 0, .45, 0, RMAT.white); B(w + .04, .05, d + .04, 0, .92, 0, RM("#5d5a55", { roughness: .4 }));
      B(w * .28, .04, d * .6, -w * .3, .93, 0, RMAT.steel); B(.04, .25, .04, -w * .3, 1.06, -d * .3, RMAT.steel);   // évier et robinet
      B(w * .3, .1, d * .7, w * .18, .99, 0, RMAT.black); [-1, 1].forEach(k => { const r2 = new THREE.Mesh(new THREE.TorusGeometry(.09, .015, 6, 16), RMAT.steel); r2.rotation.x = Math.PI / 2; r2.position.set(w * .18 + k * .17, 1.05, 0); g.add(r2); });
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(.14, .12, .2, 14), RM("#9aa3ab", { metalness: .7, roughness: .3 })); pot.position.set(w * .18 - .17, 1.16, 0); g.add(pot);
      const gas = new THREE.Mesh(new THREE.CylinderGeometry(.14, .14, .5, 12), RM("#1f6fd1")); gas.position.set(w * .42, .25, d * .1); g.add(gas);
      B(w, .6, .3, 0, 1.75, -d / 2 + .15, RMAT.wood);   // placards au mur
    } else if (t === "jerrycans") {
      for (let i = 0; i < 3; i++) B(.3, .42, .2, -w / 2 + .25 + i * .42, .21, 0, RM(["#f2c230", "#2f8f46", "#f2c230"][i], { roughness: .6 }));
      const bs = new THREE.Mesh(new THREE.CylinderGeometry(.3, .24, .3, 16), RM("#d63031", { roughness: .5 })); bs.position.set(w / 2 - .2, .15, 0); g.add(bs);
    } else if (t === "rug") {
      pplane(g, w, d, new THREE.MeshStandardMaterial({ map: RUG_T, roughness: 1 }), 0, .02, 0, 0).rotation.x = -Math.PI / 2;
    } else if (t === "tvstand") {
      B(w, .5, d, 0, .25, 0, RMAT.dark); const tw = m.huge ? 2.1 : m.big ? 1.6 : 1.1, th = tw * .58;
      B(tw, th, .06, 0, .55 + th / 2, -d * .1, RMAT.black); pplane(g, tw - .06, th - .06, new THREE.MeshBasicMaterial({ map: TV_T }), 0, .55 + th / 2, -d * .1 + .035, 0);
      B(.3, .1, .2, w * .35, .55, 0, RMAT.black); B(.2, .3, .2, -w * .38, .65, 0, RM("#2b2b2b"));   // décodeur et petite enceinte
    } else if (t === "dtable") {
      B(w, .06, d, 0, .76, 0, m.office ? RMAT.white : RMAT.wood); [-1, 1].forEach(a => [-1, 1].forEach(b => B(.06, .74, .06, a * (w / 2 - .1), .37, b * (d / 2 - .1), RMAT.dark)));
      if (!m.office) { B(w * .7, .005, d * .6, 0, .795, 0, RM("#f6e7c8", { roughness: 1 })); const th2 = new THREE.Mesh(new THREE.CylinderGeometry(.06, .07, .22, 10), RM("#e8f6ff", { transparent: true, opacity: .7 })); th2.position.set(0, .9, 0); g.add(th2); }
      else for (let i = 0; i < 4; i++) B(.3, .01, .22, -w / 3 + i * w / 4.5, .8, (i % 2 ? 1 : -1) * d * .25, RMAT.white);
    } else if (t === "clim") {
      B(w, .3, .22, 0, 2.3, .11, RMAT.white); B(w * .8, .02, .02, 0, 2.18, .22, RM("#cfd6dc"));
    } else if (t === "ledwall") {   // écran LED géant : nom du lieu + égaliseur qui bat au rythme de la musique
      const ww = w, hh = m.big ? 3.6 : 1.7, y0 = m.big ? 1.2 + hh / 2 : 1.25 + hh / 2;
      B(ww + .12, hh + .12, .08, 0, y0, .04, RMAT.black);
      pplane(g, ww, hh, new THREE.MeshBasicMaterial({ map: PL.txt(1024, 420, "#09000f", [{ t: m.label || "LIVE", f: "900 120px 'Chakra Petch', Impact, sans-serif", c: "#ffffff", y: .34, glow: 18 }, { t: m.sub || (m.big ? "EN CONCERT CE SOIR · RUMBA · NDOMBOLO" : "NDOMBOLO · RUMBA · AFRO"), f: "800 46px Inter, Arial, sans-serif", c: "#ffd23f", y: .66 }]) }), 0, y0 + hh * .18, .09, 0);
      const nb = Math.round(ww / .25), cols = ["#ff2bd6", "#18e0ff", "#ffd23f", "#7dff8a"];
      for (let i = 0; i < nb; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(ww / nb * .7, 1, .02), PL.glow(cols[i % 4])); b.position.set(-ww / 2 + (i + .5) * ww / nb, y0 - hh / 2 + .05, .1); b.userData.h = hh * .3; g.add(b); ROOM3.eq.push(b); }
    } else if (t === "lasers") {   // projecteurs laser au plafond : faisceaux colorés qui balaient la salle
      for (let k = 0; k < 6; k++) { const piv = new THREE.Group(); piv.position.set((k - 2.5) * .9, R.H * S - .3, 0); const beam = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, 14, 4), new THREE.MeshBasicMaterial({ color: ["#ff2bd6", "#18e0ff", "#7dff8a", "#ffd23f", "#ff3b3b", "#18e0ff"][k], transparent: true, opacity: .55 })); beam.position.y = -7; piv.add(beam); piv.userData.k = k; g.add(piv); ROOM3.lasers.push(piv); B(.2, .15, .2, (k - 2.5) * .9, R.H * S - .25, 0, RMAT.black); }
    } else if (t === "podium") {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(w / 2, w / 2, .7, 20), RMAT.black); c.position.y = .35; g.add(c);
      const r2 = new THREE.Mesh(new THREE.TorusGeometry(w / 2, .03, 6, 28), PL.glow("#ff2bd6")); r2.rotation.x = Math.PI / 2; r2.position.y = .7; g.add(r2);
    } else if (t === "truss") {   // portique de lumières au-dessus de la scène
      B(w, .25, .25, 0, R.H * S - .9, 0, RMAT.steel); [-1, 1].forEach(k => B(.25, R.H * S - .9, .25, k * w / 2, (R.H * S - .9) / 2, 0, RMAT.steel));
      for (let i = 0; i < 12; i++) { const cn = new THREE.Mesh(new THREE.ConeGeometry(.9, 5, 14, 1, true), new THREE.MeshBasicMaterial({ color: ["#ff2bd6", "#18e0ff", "#ffd23f", "#ffffff"][i % 4], transparent: true, opacity: .09, side: THREE.DoubleSide, depthWrite: false })); cn.position.set(-w / 2 + (i + .5) * w / 12, R.H * S - 3.5, .3); g.add(cn); B(.25, .3, .25, -w / 2 + (i + .5) * w / 12, R.H * S - 1.1, 0, RMAT.black); }
    } else if (t === "amp") {
      B(w, .9, d, 0, .45 + .6, 0, RMAT.black); pplane(g, w - .1, .7, RM("#2b2b2b", { roughness: 1 }), 0, 1.05, d / 2 + .01, 0); B(w, .08, d, 0, 1.54, 0, RMAT.gold);
    } else if (t === "mic") {
      B(.04, 1.5, .04, 0, .6 + .75, 0, RMAT.steel); const hd = new THREE.Mesh(new THREE.SphereGeometry(.05, 10, 8), RMAT.black); hd.position.set(0, 2.12, .05); g.add(hd);
    } else if (t === "barrier") {
      for (let i = 0; i <= 20; i++) B(.04, 1.1, .04, -w / 2 + i * w / 20, .55, 0, RMAT.steel); B(w, .05, .05, 0, 1.08, 0, RMAT.steel); B(w, .05, .05, 0, .2, 0, RMAT.steel);
    } else if (t === "pool") {   // bassin : margelle blanche, fond bleu, eau qui bouge, échelle
      B(w + .6, .08, .3, 0, .04, -d / 2 - .15, RMAT.white); B(w + .6, .08, .3, 0, .04, d / 2 + .15, RMAT.white); B(.3, .08, d, -w / 2 - .15, .04, 0, RMAT.white); B(.3, .08, d, w / 2 + .15, .04, 0, RMAT.white);
      const bottom = new THREE.Mesh(new THREE.PlaneGeometry(w, d), RM("#0b5e86", { roughness: .4 })); bottom.rotation.x = -Math.PI / 2; bottom.position.y = .02; g.add(bottom);
      const wm = new THREE.MeshStandardMaterial({ map: WATER_T, color: "#9be3ff", transparent: true, opacity: .82, roughness: .05, metalness: .2 }); WATER_T.repeat.set(w / 3, d / 3);
      const water = new THREE.Mesh(new THREE.PlaneGeometry(w, d), wm); water.rotation.x = -Math.PI / 2; water.position.y = .06; g.add(water); ROOM3.water = WATER_T;
      for (let i = 0; i < 6; i++) B(.5, .02, .04, -w / 2 + 1.2 + i * 2.6, .07, -d / 2 + .02, RM("#ffffff"));   // lignes de couloir
      [-1, 1].forEach(k => B(.04, .9, .04, w / 2 - 1 + k * .25, .45, d / 2 + .05, RMAT.steel));
    } else if (t === "lifechair") {
      [-1, 1].forEach(a => [-1, 1].forEach(b => B(.06, 1.5, .06, a * .3, .75, b * .3, RMAT.white))); B(.7, .06, .7, 0, 1.5, 0, RMAT.white); B(.7, .6, .06, 0, 1.8, -.32, RMAT.white);
      const um = new THREE.Mesh(new THREE.ConeGeometry(.8, .4, 12), RM("#ff3b3b")); um.position.y = 2.9; g.add(um); B(.04, 1.2, .04, 0, 2.3, 0, RMAT.steel);
    } else if (t === "transat") {
      B(w, .08, d * .7, 0, .3, d * .1, RM(m.color || "#ffffff", { roughness: .8 })); [-1, 1].forEach(k => B(.05, .3, d * .7, k * (w / 2 - .03), .15, d * .1, RMAT.white));
      const bk = new THREE.Mesh(new THREE.BoxGeometry(w, .08, d * .32), RM(m.color || "#ffffff", { roughness: .8 })); bk.position.set(0, .48, -d * .36); bk.rotation.x = .7; g.add(bk);
      const tw = new THREE.Mesh(new THREE.BoxGeometry(w * .8, .03, .3), RM("#ffffff")); tw.position.set(0, .36, d * .35); g.add(tw);
    } else if (t === "parasol") {
      B(.05, 2.4, .05, 0, 1.2, 0, RMAT.white); const cn = new THREE.Mesh(new THREE.ConeGeometry(1.3, .5, 10), RM(m.color || "#ff4f9a", { roughness: .9 })); cn.position.y = 2.45; g.add(cn);
    } else if (t === "palm") {
      const tr = new THREE.Mesh(new THREE.CylinderGeometry(.12, .2, 4.2, 8), RM("#8a6a45", { roughness: 1 })); tr.position.y = 2.1; tr.rotation.z = .08; g.add(tr);
      for (let k = 0; k < 7; k++) { const lf = new THREE.Mesh(new THREE.SphereGeometry(.9, 8, 5), RM("#2f8f46", { roughness: .9 })); lf.scale.set(1.6, .12, .45); lf.position.set(Math.cos(k * .9) * .9, 4.1 - (k % 2) * .2, Math.sin(k * .9) * .9); lf.rotation.y = -k * .9; lf.rotation.z = -.35; g.add(lf); }
    } else if (t === "shower") {   // douche carrelée : bac, pommeau, paroi vitrée ; seau et gobelet sans chauffe-eau
      const tile = RM("#cfe8ef", { roughness: .3 });
      B(w, .08, d, 0, .04, 0, RMAT.white); pplane(g, w, 2.2, tile, 0, 1.1, -d / 2 + .02, 0);
      B(.04, 2.0, .04, w * .3, 1.0, -d / 2 + .06, RMAT.steel); B(.04, .04, .3, w * .3, 2.0, -d / 2 + .2, RMAT.steel);
      const hd = new THREE.Mesh(new THREE.CylinderGeometry(.13, .09, .05, 14), RMAT.steel); hd.position.set(w * .3, 1.97, -d / 2 + .36); g.add(hd);
      B(.03, 1.9, d * .7, -w / 2 + .3, .99, d * .15, RM("#d9f1ff", { transparent: true, opacity: .35, roughness: .05 }));
      if (!m.hot) { const bk = new THREE.Mesh(new THREE.CylinderGeometry(.2, .16, .34, 14), RM("#1f6fd1", { roughness: .5 })); bk.position.set(-w * .2, .25, d * .1); g.add(bk); const cup = new THREE.Mesh(new THREE.CylinderGeometry(.06, .05, .1, 10), RM("#f2c230")); cup.position.set(-w * .2 + .3, .13, d * .25); g.add(cup); }
      B(.3, .04, .12, -w * .35, 1.2, -d / 2 + .08, RMAT.steel); B(.12, .06, .08, -w * .35, 1.25, -d / 2 + .1, RM("#ff9ad1"));   // porte-savon
    } else if (t === "toilet") {
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(.21, .16, .4, 16), RMAT.white); bowl.position.set(0, .2, .08); g.add(bowl);
      const seat = new THREE.Mesh(new THREE.TorusGeometry(.17, .04, 8, 18), RMAT.white); seat.rotation.x = Math.PI / 2; seat.position.set(0, .42, .08); g.add(seat);
      B(.46, .42, .18, 0, .62, -d / 2 + .12, RMAT.white); B(.06, .03, .04, .12, .85, -d / 2 + .12, RMAT.steel);
      const roll = new THREE.Mesh(new THREE.CylinderGeometry(.06, .06, .11, 12), RMAT.white); roll.rotation.z = Math.PI / 2; roll.position.set(w / 2 - .02, .65, 0); g.add(roll);
    } else if (t === "lavabo") {
      B(.16, .78, .16, 0, .39, 0, RMAT.white); B(w * .7, .16, d * .9, 0, .84, 0, RMAT.white); B(w * .5, .02, d * .6, 0, .925, .02, RM("#b8c4cc", { roughness: .2 }));
      B(.04, .18, .04, 0, 1.0, -d * .3, RMAT.steel); B(.04, .04, .12, 0, 1.08, -d * .22, RMAT.steel);
      B(w * .6, .7, .03, 0, 1.55, -d / 2 + .02, RMAT.dark); pplane(g, w * .55, .64, new THREE.MeshStandardMaterial({ color: "#d6e8f0", roughness: .15, metalness: .1 }), 0, 1.55, -d / 2 + .04, 0);
    } else if (t === "boiler") {
      const bl = new THREE.Mesh(new THREE.CylinderGeometry(.22, .22, .75, 16), RMAT.white); bl.position.set(0, 1.95, 0); g.add(bl); B(.05, .05, .02, 0, 1.75, .22, PL.glow("#ff4d4d"));
      B(.03, .6, .03, -.08, 1.3, 0, RMAT.steel); B(.03, .6, .03, .08, 1.3, 0, RM("#c0392b"));
    } else if (t === "standfan") {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(.2, .22, .05, 16), RMAT.dark); base.position.y = .03; g.add(base); B(.035, 1.15, .035, 0, .6, 0, RMAT.steel);
      const cage = new THREE.Mesh(new THREE.TorusGeometry(.24, .015, 6, 24), RMAT.steel); cage.position.set(0, 1.25, .08); g.add(cage); B(.14, .14, .16, 0, 1.25, -.02, RMAT.dark);
      for (let k = 0; k < 3; k++) { const bl2 = new THREE.Mesh(new THREE.BoxGeometry(.2, .07, .01), RM("#7fc6ff", { transparent: true, opacity: .8 })); bl2.position.set(Math.cos(k * 2.094) * .1, 1.25 + Math.sin(k * 2.094) * .1, .08); bl2.rotation.z = k * 2.094; g.add(bl2); }
    } else if (t === "whiteboard") {
      B(w, 1.1, .04, 0, 1.6, .02, RMAT.white); B(w + .06, .05, .06, 0, 1.03, .04, RMAT.steel);
      pplane(g, w * .9, .9, new THREE.MeshBasicMaterial({ map: PL.txt(1024, 512, "#ffffff", [{ t: m.label || "RÉUNION", f: "800 64px Inter, Arial, sans-serif", c: "#1d4ed8", y: .22 }, { t: "Objectifs 2027 ↗", f: "600 54px Inter, Arial, sans-serif", c: "#c0392b", y: .55 }, { t: "Clients · Budget · Équipe", f: "500 44px Inter, Arial, sans-serif", c: "#222", y: .82 }]) }), 0, 1.6, .05, 0);
    } else if (t === "cooler") {
      B(.36, 1.0, .36, 0, .5, 0, RMAT.white); const bt = new THREE.Mesh(new THREE.CylinderGeometry(.15, .15, .45, 14), RM("#7fc6ff", { transparent: true, opacity: .75 })); bt.position.y = 1.25; g.add(bt);
    } else if (t === "printer") {
      B(w, .75, d, 0, .37, 0, RMAT.dark); B(w * .8, .3, d * .8, 0, .9, 0, RM("#e6e8ea")); B(w * .5, .02, d * .4, 0, 1.06, d * .2, RMAT.white);
    } else if (t === "cabinet") {
      B(w, 1.9, d, 0, .95, 0, RM("#8a95a0", { metalness: .5, roughness: .4 })); for (let i = 0; i < 4; i++) B(w * .9, .02, .02, 0, .4 + i * .45, d / 2 + .01, RMAT.dark);
    } else if (t === "plant") {
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(.25, .2, .45, 12), RM("#b4583a")); pot.position.y = .22; g.add(pot);
      for (let i = 0; i < 5; i++) { const l = new THREE.Mesh(new THREE.SphereGeometry(.28, 8, 6), RMAT.green); l.position.set(Math.cos(i * 1.3) * .18, .8 + (i % 3) * .2, Math.sin(i * 1.3) * .18); l.scale.y = 1.4; g.add(l); }
    } else if (t === "fan") {
      const nx = Math.max(1, Math.round(R.W * S / 7)), nz = Math.max(1, Math.round(R.D * S / 7));
      for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
        const f = new THREE.Group(); f.position.set((i - (nx - 1) / 2) * R.W * S / nx, R.H * S - .45, (j - (nz - 1) / 2) * R.D * S / nz);
        B(.03, .4, .03, f.position.x, R.H * S - .22, f.position.z, RMAT.steel);
        for (let k = 0; k < 3; k++) { const bl = new THREE.Mesh(new THREE.BoxGeometry(.75, .015, .13), RMAT.dark); bl.position.x = .4; const piv = new THREE.Group(); piv.rotation.y = k * 2.094; piv.add(bl); f.add(piv); }
        g.add(f); ROOM3.fans.push(f);
      }
    }
    return g;
  }
  function buildRoom(R) {
    const g = new THREE.Group(), W = R.W * S, D = R.D * S, H = R.H * S, st = ROOM_STYLE[R.kind] || ROOM_STYLE.office, sky = R.kind === "piscine", party = R.kind === "club" || R.kind === "concert";
    g.position.set(R.ox * S, 0, R.oy * S); ROOM3.fans = []; ROOM3.floorTiles = null; ROOM3.lasers = []; ROOM3.eq = []; ROOM3.water = null;
    const ft = st.floor(); ft.wrapS = ft.wrapT = THREE.RepeatWrapping; ft.repeat.set(W / 2, D / 2);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: ft, roughness: .55 })); floor.rotation.x = -Math.PI / 2; floor.position.y = .01; g.add(floor);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D), RM(party ? "#0c0610" : "#f7f5f0", { roughness: 1 })); ceil.rotation.x = Math.PI / 2; ceil.position.y = H; if (!sky) g.add(ceil);   // piscine : en plein air, on voit le ciel
    const wm = RM(st.wall, { roughness: .95 }), bm = RM(st.band, { roughness: .8 });
    const wall = (w, x, z, ry) => { const m = pplane(g, w, H, wm, x, H / 2, z, ry); pplane(g, w, .22, bm, x + Math.sin(ry) * .01, .11, z + Math.cos(ry) * .01, ry); pplane(g, w, .1, bm, x + Math.sin(ry) * .01, 1.25, z + Math.cos(ry) * .01, ry); return m; };
    wall(W, 0, -D / 2, 0); wall(D, -W / 2, 0, Math.PI / 2); wall(D, W / 2, 0, -Math.PI / 2);
    const dw = 1.8, dh = 2.3, side = (W - dw) / 2;
    [-1, 1].forEach(k => wall(side, k * (dw / 2 + side / 2), D / 2, Math.PI));
    pplane(g, dw, H - dh, wm, 0, dh + (H - dh) / 2, D / 2, Math.PI);
    pplane(g, dw, dh, new THREE.MeshBasicMaterial({ map: OUT_T }), 0, dh / 2, D / 2 + .6, Math.PI);   // la rue dehors, par la porte vitrée
    [-1, 1].forEach(k => { const leaf = new THREE.Mesh(new THREE.BoxGeometry(dw / 2 - .04, dh, .05), R.kind === "maison" || R.kind === "appart" ? RMAT.wood : RMAT.glass); leaf.position.set(k * (dw / 2 + .35), dh / 2, D / 2 - .05); g.add(leaf); });
    pbox(g, dw + .2, .12, .14, 0, dh + .06, D / 2 - .05, RMAT.dark);
    // fenêtres sur les côtés : la lumière du jour entre
    [-1, 1].forEach(k => { const win = pplane(g, 2.2, 1.2, new THREE.MeshBasicMaterial({ map: OUT_T }), k * (W / 2 - .02), 1.9, -D * .15, -k * Math.PI / 2); win.userData.win = true; });
    // luminaires au plafond
    const nl = Math.max(2, Math.round(W / 5));
    if (!sky) for (let i = 0; i < nl; i++) for (let j = 0; j < 2; j++) pbox(g, 1.2, .04, .3, -W / 2 + (i + .5) * W / nl, H - .03, -D / 4 + j * D / 2, PL.glow(R.kind === "club" ? "#3a1450" : "#fffaf0"));
    const home = R.kind === "maison" || R.kind === "appart";
    if (!party && !home && !R.it.some(m => m.t === "poster" || m.t === "tribune" || m.t === "whiteboard" || m.t === "ledwall")) signBoard(g, R.o.nom.toUpperCase().slice(0, 30), null, Math.min(W * .6, 6), H - .7, -D / 2 + .03, "#ffffff", st.band), g.children[g.children.length - 1].rotation.y = 0;
    R.it.forEach(m => { const f = furn(m.t, m, R); f.position.set(m.x * S, m.t === "fan" ? 0 : (m.t === "pulpit" || m.t === "drums" || m.t === "keyboard") ? 0 : 0, m.y * S); if (m.t === "fan") f.position.set(0, 0, 0); f.rotation.y = Math.PI / 2 - m.a; g.add(f); });
    // lumières de la pièce
    ROOM3.lights = [];
    const L1 = new THREE.PointLight(st.light, R.kind === "club" ? .5 : .55, Math.max(W, D) * 1.2, 1.6); L1.position.set(-W / 4, H - .4, 0); g.add(L1);
    const L2 = new THREE.PointLight(st.light, R.kind === "club" ? .5 : .55, Math.max(W, D) * 1.2, 1.6); L2.position.set(W / 4, H - .4, -D / 4); g.add(L2);
    const amb = new THREE.AmbientLight(st.light, party ? .12 : sky ? .5 : home ? .38 : .16); g.add(amb);
    if (party) ["#ff2bd6", "#18e0ff", "#ffd23f"].concat(R.kind === "concert" ? ["#ff3b3b", "#ffffff"] : []).forEach((c, i) => { const l = new THREE.PointLight(c, 1.6, 14, 1.4); l.position.set(0, H - .8, 0); l.userData.k = i; g.add(l); ROOM3.lights.push(l); });
    g.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
    return g;
  }
  const PLATE_M = RM("#ffffff", { roughness: .3 }), FOOD_M = [RM("#b5651d"), RM("#2f8f46"), RM("#f2e5c6")];
  function roomFrame(G, dt) {
    const R = G.room;
    if (!R) { if (ROOM3.g) { ROOM3.g.visible = false; ROOM3.proxies.clear(); } return; }
    const key = R.o.id + ":" + R.kind + ":" + (R.o.sig || "");   // meubles achetés : on reconstruit la pièce
    if (ROOM3.key !== key || !ROOM3.g) {
      if (ROOM3.g) { scene.remove(ROOM3.g); ROOM3.g.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
      ROOM3.g = buildRoom(R); ROOM3.key = key; scene.add(ROOM3.g); ROOM3.plates.clear(); ROOM3.cam = R.me ? "suivi" : "large"; ROOM3.ang = 0; ROOM3.snap = true;
    }
    ROOM3.g.visible = true;
    if (R.kind !== "piscine") { sunLight.intensity *= .3; hemi.intensity *= .55; }   // sous un toit : le soleil n'éclaire que par les fenêtres (la piscine est en plein air)
    const t = performance.now() / 1000;
    ROOM3.fans.forEach((f, i) => { f.rotation.y = t * (5 + i % 2); });
    ROOM3.lasers.forEach(l => { const k = l.userData.k; l.rotation.z = Math.sin(t * (.9 + k * .17) + k) * .9; l.rotation.x = Math.cos(t * (.7 + k * .11) + k * 2) * .7; });
    ROOM3.eq.forEach((b, i) => { const v = .15 + Math.abs(Math.sin(t * 7.3 + i * .9) * Math.sin(t * 2.1 + i * .37)); b.scale.y = Math.max(.05, v * b.userData.h); b.position.y = b.userData.y0 === undefined ? (b.userData.y0 = b.position.y) : b.userData.y0; b.position.y = b.userData.y0 + b.scale.y / 2; });
    if (ROOM3.water) { ROOM3.water.offset.x = Math.sin(t * .3) * .2; ROOM3.water.offset.y = t * .03; }
    if (ROOM3.floorTiles) { const pal = ["#ff2bd6", "#18e0ff", "#ffd23f", "#7dff8a", "#3a1450"]; const ph = Math.floor(t * 2.2); ROOM3.floorTiles.forEach((tl, i) => tl.material.color.setStyle(pal[(i * 7 + ph + ((i / 6) | 0)) % pal.length])); }
    ROOM3.lights.forEach(l => { const a = t * (.8 + l.userData.k * .3) + l.userData.k * 2.1; l.position.set(Math.cos(a) * R.W * S * .3, R.H * S - .8, Math.sin(a) * R.D * S * .3); l.intensity = 1.2 + Math.sin(t * 6 + l.userData.k) * .5; });
    // assiettes posées devant les clients servis
    R.seats.forEach((s, i) => {
      let p = ROOM3.plates.get(i);
      if (s.plate && s.who && s.table) {
        if (!p) { p = new THREE.Group(); const pl = new THREE.Mesh(new THREE.CylinderGeometry(.16, .13, .03, 18), PLATE_M); p.add(pl); [[-.05, .02], [.05, .03], [0, -.06]].forEach(([x, z], k) => { const f = new THREE.Mesh(new THREE.SphereGeometry(.06, 8, 6), FOOD_M[k]); f.scale.y = .5; f.position.set(x, .03, z); p.add(f); }); ROOM3.g.add(p); ROOM3.plates.set(i, p); }
        p.visible = true; p.position.set((s.x + (s.table.x - s.x) * .45) * S, .79, (s.y + (s.table.y - s.y) * .45) * S);
      } else if (p) p.visible = false;
    });
  }
  // les personnes de la pièce, en coordonnées du monde (le moteur des humains les dessine comme les passants)
  function roomPeds(G) {
    const R = G.room, out = [];
    for (const q of R.people) {
      if (q.bagNew) { q.bagNew = false; ROOM3.proxies.delete(q); }
      let p = ROOM3.proxies.get(q); if (!p) { p = { room: true }; ROOM3.proxies.set(q, p); }
      Object.assign(p, { x: R.ox + q.x, y: R.oy + q.y, a: q.a, v: q.state === "walk" ? q.v : 0, t: q.t, state: q.state === "dance" ? (q.home && q.home.slow ? "idle" : "dance") : q.state, look: q.look, id: q.id, idn: q.idn, player: !!q.player, staff: !!q.staff, kit: q.kit, cop: q.cop, shopBag: q.shopBag, talk: q.talk, z: q.z || 0, sway: q.home && q.home.slow, fem: q.fem, kid: q.kid, lookBiz: q.lookBiz });
      out.push(p);
    }
    for (const [q] of ROOM3.proxies) if (!R.people.includes(q)) ROOM3.proxies.delete(q);
    return out;
  }
  function roomCamera(G, dt) {
    const R = G.room, W = R.W * S, D = R.D * S, H = R.H * S, ox = R.ox * S, oz = R.oy * S;
    const me = R.me, cx = ox + (me ? me.x * S : 0), cz = oz + (me ? me.y * S : -D * .15);
    let px, py, pz, lx, ly, lz;
    if (ROOM3.cam === "large" || !me) {   // plan large depuis un coin, près de la porte
      ROOM3.ang += dt * .05; const s = Math.sin(ROOM3.ang) * .5;
      px = ox + W * (.42 * (s > 0 ? 1 : -1) * Math.min(1, Math.abs(s) * 4 + .2)); py = Math.min(H - .25, 2.9 + (R.kind === "eglise" ? 1.5 : 0)); pz = oz + D * .44;
      lx = ox + (me ? me.x * S * .5 : 0); ly = 1.0; lz = oz - D * .12 + (me ? me.y * S * .4 : 0);
    } else {   // suivi : la caméra tourne doucement autour du personnage
      ROOM3.ang += dt * .18; const a = me.a + Math.PI + Math.sin(ROOM3.ang) * .9; let dist = 3.6;
      // un rayon ou un comptoir entre la caméra et le personnage : la caméra se rapproche et monte
      const gr = R.grid; if (gr) for (let k = 4; k <= 36; k++) { const x = me.x + Math.cos(a) * k, y = me.y + Math.sin(a) * k, i = Math.floor((x + R.W / 2) / gr.c), j = Math.floor((y + R.D / 2) / gr.c); if (i < 0 || j < 0 || i >= gr.nx || j >= gr.ny || gr.tall[j * gr.nx + i]) { dist = Math.max(1.1, k * S - .35); break; } }
      px = cx + Math.cos(a) * dist; pz = cz + Math.sin(a) * dist; py = Math.min(H - .25, 2.3 + (3.6 - dist) * .35 + (camera.aspect < 1 ? .6 : 0));
      lx = cx; ly = me.state === "sit" ? .9 : 1.25; lz = cz;
    }
    px = Math.max(ox - W / 2 + .35, Math.min(ox + W / 2 - .35, px)); pz = Math.max(oz - D / 2 + .35, Math.min(oz + D / 2 - .35, pz));
    tmp.set(px, py, pz); tmp2.set(lx, ly, lz);
    if (ROOM3.snap) { camPos.copy(tmp); camLook.copy(tmp2); ROOM3.snap = false; } else { camPos.lerp(tmp, Math.min(1, dt * 3)); camLook.lerp(tmp2, Math.min(1, dt * 4)); }
    camera.fov += ((camera.aspect < 1 ? 82 : 68) - camera.fov) * Math.min(1, dt * 3); camera.updateProjectionMatrix();
    camera.position.copy(camPos); camera.lookAt(camLook);
  }
  // ------------------------------------------------------------ Boucle de rendu
  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    if (composer) { const pr = renderer.getPixelRatio(); composer.setSize(w * pr, h * pr); }
  }
  window.addEventListener("resize", resize); resize();

  function placeCar(c, m, t) {
    m.position.set(c.x * S, 0, c.y * S);
    m.rotation.set(0, -c.a, 0);
    if (c.kind === "player") { m.rotation.x = -(c.inp.steer || 0) * Math.min(1, Math.hypot(c.vx, c.vy) / 500) * .05; }
    if (!c.alive) m.rotation.z = .25;
    const wl = m.userData.wheels;
    if (wl && wl.length) { // roues qui tournent, braquage des roues avant
      const v = (c.vx * Math.cos(c.a) + c.vy * Math.sin(c.a)) * S, st = (c.inp && c.inp.steer || 0) * .42;
      wl.forEach(w => { w.userData.spin = ((w.userData.spin || 0) - v * (t - (m.userData.lt || t)) / .37) % (Math.PI * 2); w.rotation.set(0, w.userData.front ? -st : 0, w.userData.spin); });
      m.userData.lt = t;
    }
    const bar = m.userData.bar;
    if (bar) { const on = (c.mode === "chase" || c.kind === "block") && c.alive, ph = Math.floor((t + (c.flash || 0)) * 6) % 2; bar.r.material.color.set(on && ph ? "#ff2d4a" : "#40141c"); bar.b.material.color.set(on && !ph ? "#2d7bff" : "#101c40"); bar.r.material = bar.r.material; }
  }
  let stopsBuilt = false;
  function buildStops() {
    if (stopsBuilt || !WORLD.busNet) return; stopsBuilt = true;
    let N; try { N = WORLD.busNet(); } catch (e) { return; }
    if (!N || !N.stops) return;
    const roofM = new THREE.MeshStandardMaterial({ color: "#1d4fa0", roughness: .6 }), postM = new THREE.MeshStandardMaterial({ color: "#c9ccd6", metalness: .6, roughness: .4 });
    const glassM = new THREE.MeshPhysicalMaterial({ color: "#a8c8e8", transparent: true, opacity: .35, roughness: .05 }), benchM = mat("#6b4a2b");
    N.stops.forEach(st => {
      const g = new THREE.Group(); let bx = st.sx - st.x, by = st.sy - st.y; const l = Math.hypot(bx, by) || 1; bx /= l; by /= l;
      g.position.set(st.sx * S, 0, st.sy * S); g.rotation.y = Math.atan2(bx, by);
      addBox(g, 3.2, .1, 1.5, 0, 2.45, .1, roofM, true);
      addBox(g, 3.1, 1.9, .04, 0, 1.35, .75, glassM);
      [-1.5, 1.5].forEach(x => addBox(g, .08, 2.4, .08, x, 1.2, .72, postM));
      addBox(g, 2.4, .08, .4, 0, .5, .45, benchM); addBox(g, 2.4, .5, .06, 0, .5, .65, benchM);
      const pole = addBox(g, .08, 2.6, .08, 2.1, 1.3, -.1, postM);
      const tex = canvasTex(256, 160, (x, w, h) => { x.fillStyle = "#1d4fa0"; x.fillRect(0, 0, w, h); x.fillStyle = "#f2c230"; x.fillRect(0, 0, w, 52);
        x.fillStyle = "#0b1018"; x.font = "bold 40px sans-serif"; x.textAlign = "center"; x.fillText("BUS · Ligne 1", w / 2, 40);
        x.fillStyle = "#fff"; x.font = "bold 22px sans-serif"; const nm = (st.place && st.place.nom || "").slice(0, 20); x.fillText("Arrêt", w / 2, 88); x.fillText(nm, w / 2, 120); });
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(.9, .56), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
      sign.position.set(2.1, 2.55, -.1); sign.rotation.y = Math.PI / 2; g.add(sign);
      scene.add(g);
    });
  }
  let animT = 0;
  function animateWorld(dt) {
    animT += dt;
    for (let i = 0; i < wpos.count; i++) { const x = wbase[i * 3], y = wbase[i * 3 + 1]; wpos.setZ(i, Math.sin(x * .05 + animT * 1.3) * .25 + Math.cos(y * .07 + animT) * .2); }
    wpos.needsUpdate = true;
    pirogues.forEach(g => { const nx = g.position.x + g.userData.v * dt, gz = g.position.z / S; if ((gz >= 0 && groundAt(nx / S, gz) !== 3) || nx < -50 || nx > WS + 50) { g.userData.v *= -1; g.rotation.y = g.userData.v > 0 ? 0 : Math.PI; } else g.position.x = nx; g.position.y = .1 + Math.sin(animT * 2 + g.position.x) * .1; });
  }

  function render(G, dt) {
    lastGame = performance.now(); frame++;
    animateWorld(dt);
    const p = G.player;
    const fc = G.foot || p;
    // voiture des vrais joueurs qui roulent (ville en direct)
    const otherCars = (G.others || []).filter(o => o.m === "auto" && !o.ped && o.x !== undefined).map(o => Object.assign(o.car || (o.car = { kind: "other", tIdx: o.look || 0, alive: true, vx: 0, vy: 0 }), { x: o.x, y: o.y, a: o.a }));
    const all = [p, ...G.cops, ...G.traffic, ...(G.buses || []), ...otherCars];
    for (const c of all) { if (c !== p && (Math.abs(c.x - fc.x) > 2200 || Math.abs(c.y - fc.y) > 2200)) continue; const m = modelFor(c); placeCar(c, m, G.t); if (c.bus) animDoor(c, m); }
    buildStops();
    if (G.parked) for (const c of G.parked) { if (Math.abs(c.x - fc.x) > 1100 || Math.abs(c.y - fc.y) > 1100) continue; placeCar(c, modelFor(c), G.t); }
    for (const [c, m] of models) if (m.userData.seen !== frame) { scene.remove(m); models.delete(c); }
    // herses
    G.blocks.forEach(s => { let m = spikeModels.get(s); if (!m) { m = new THREE.Mesh(new THREE.BoxGeometry(.8, .15, 15), spikeMat); scene.add(m); spikeModels.set(s, m); } m.position.set(s.x * S, .12, s.y * S); m.rotation.y = -s.a; m.userData.seen = frame; });
    for (const [s, m] of spikeModels) if (m.userData.seen !== frame) { scene.remove(m); spikeModels.delete(s); }
    // hélicoptère
    heli.visible = heliSpot.visible = !!G.heli;
    if (G.heli) { heli.position.set(G.heli.x * S, 30, G.heli.y * S); heli.rotation.y = -Math.atan2(p.y - G.heli.y, p.x - G.heli.x); heli.userData.rotor.rotation.y += dt * 30; heli.userData.rotor2.rotation.y += dt * 30; heliSpot.position.set(G.heli.x * S, .05, G.heli.y * S); }
    // phares et gyrophare
    const fx = Math.cos(p.a), fz = Math.sin(p.a);
    headLight.position.set(p.x * S + fx * 2, 1, p.y * S + fz * 2); headLight.target.position.set(p.x * S + fx * 25, 0, p.y * S + fz * 25);
    let nearCop = null, nd = 1e9; G.cops.forEach(c => { if (c.alive && (c.mode === "chase" || c.kind === "block")) { const d = Math.hypot(c.x - p.x, c.y - p.y); if (d < nd) { nd = d; nearCop = c; } } });
    if (nearCop && nd < 900) { sirenLight.position.set(nearCop.x * S, 2.5, nearCop.y * S); const ph = Math.floor((G.t + nearCop.flash) * 6) % 2; sirenLight.color.set(ph ? "#ff2d4a" : "#2d7bff"); sirenLight.intensity = 3; } else sirenLight.intensity = 0;
    // soleil et ombres qui suivent le joueur
    sunLight.position.set(p.x * S - 120, 140, p.y * S - 80); sunLight.target.position.set(p.x * S, 0, p.y * S);
    if (G.hour !== undefined) setDay(G.hour, fc.x * S, fc.z !== undefined ? fc.z : fc.y * S);
    // particules
    let n = 0;
    for (const q of G.parts) { if (n >= PMAX) break; const a = q.life / q.max; pPos[n * 3] = q.x * S; pPos[n * 3 + 1] = q.kind === "smoke" ? .6 + (1 - a) * 2 : q.kind === "fire" ? 1 + (1 - a) * 2 : .5; pPos[n * 3 + 2] = q.y * S;
      const col = q.kind === "spark" ? [1, .75, .3] : q.kind === "flame" ? [.35, .8, 1] : q.kind === "fire" ? [1, .5, .15] : [.55 * a, .55 * a, .6 * a]; pCol.set(col, n * 3); n++; }
    pGeo.setDrawRange(0, n); pGeo.attributes.position.needsUpdate = true; pGeo.attributes.color.needsUpdate = true;
    roomFrame(G, dt);
    updateCamera(G, dt);
    updatePeds(G, camera.position.x, camera.position.z, dt);
    updateBubbles(G);
    updateTags(G, camera.position.x, camera.position.z);
    updateLights(G);
    updateShops(G);
    updatePlaces(G);
    if (PORTRAIT) portraitCam();
    updateSigns(camera.position.x, camera.position.z);
    fillCull(); skyG.position.copy(camera.position); draw();
  }

  // Vue d'attente derrière le menu : survol lent de la ville
  function idle(now) {
    requestAnimationFrame(idle);
    if (performance.now() - lastGame < 250) return;
    const dt = 1 / 60; idleT += dt; animateWorld(dt);
    const cx = MAP.start.x * S, cz = MAP.start.y * S, a = idleT * .05;
    camera.fov = 55; camera.updateProjectionMatrix();
    camera.position.set(cx + Math.cos(a) * 260, 80, cz + Math.sin(a) * 260); camera.lookAt(cx, 10, cz);
    sunLight.position.set(cx - 120, 140, cz - 80); sunLight.target.position.set(cx, 0, cz);
    updateSigns(cx, cz);
    fillCull(); skyG.position.copy(camera.position); draw();
  }
  requestAnimationFrame(idle);

  // vue portrait (outil de contrôle des personnages) : caméra face au personnage du joueur
  let PORTRAIT = null;
  function portraitCam() {
    if (PORTRAIT.at) { camera.position.set(...PORTRAIT.at); camera.lookAt(...PORTRAIT.to); return; }   // vue libre de contrôle
    let h = null; for (const [q, x] of HUM.byPed) if (PORTRAIT.story ? q.story === PORTRAIT.story : PORTRAIT.v ? x.v === PORTRAIT.v : q.player) { h = x; break; }
    if (!h) return; const B = boneMap(h), hd = B[PORTRAIT.b] || B.head || B.neck_01; if (!hd) return;
    const p = new THREE.Vector3(); hd.getWorldPosition(p); const yaw = h.obj.rotation.y + (PORTRAIT.a || 0), d = PORTRAIT.d || 1.1;
    camera.position.set(p.x + Math.sin(yaw) * d, p.y + (PORTRAIT.dy || 0), p.z + Math.cos(yaw) * d); camera.lookAt(p.x, p.y + (PORTRAIT.ly || 0), p.z);
  }
  window.ZBOSS_3D = {
    portrait(o) { PORTRAIT = o || null; },
    arms: () => { const out = []; for (const [q, h] of HUM.byPed) { if (!q.player) continue; const B = boneMap(h), f = new THREE.Vector3(Math.sin(h.obj.rotation.y), 0, Math.cos(h.obj.rotation.y)); ["l", "r"].forEach(s => { const a = B["upperarm_" + s].getWorldPosition(new THREE.Vector3()), b = B["lowerarm_" + s].getWorldPosition(new THREE.Vector3()), c = B["hand_" + s].getWorldPosition(new THREE.Vector3()), u = b.clone().sub(a).normalize(), v = c.clone().sub(b).normalize(); out.push({ s, clip: h.cur && h.cur.getClip().name, bend: +(Math.acos(Math.min(1, u.dot(v))) * 57.3).toFixed(0), fwd: +v.dot(f).toFixed(2), side: +v.dot(new THREE.Vector3(f.z, 0, -f.x)).toFixed(2), up: +v.y.toFixed(2), fix: !!h.restLA }); }); } return out; },
    heads: () => { const out = []; for (const [q, h] of HUM.byPed) { if (!h.lookAt || Math.abs(h.yaw || 0) < .15) continue; const r = h.obj.rotation.y, y = h.yaw, tx = h.lookAt.x - q.x, tz = h.lookAt.y - q.y, L = Math.hypot(tx, tz) || 1; out.push(+(((Math.sin(r + y) * tx + Math.cos(r + y) * tz) - (Math.sin(r) * tx + Math.cos(r) * tz)) / L).toFixed(2)); } return out; },
    signs: () => ({ cells: SIGNS.cells.size, total: [...SIGNS.byCell.values()].reduce((a, l) => a + l.length, 0) }),
    ok: true, render, hum: () => ({ ready: HUM.ready, n: HUM.byPed.size, vs: [...HUM.byPed.values()].map(h => h.v) }), tags: () => [...TAGS].map(([id, t]) => ({ id, v: t.visible, x: +t.position.x.toFixed(1), z: +t.position.z.toFixed(1) })), cam: () => [camera.position.x, camera.position.z],
    camLabel: () => window.__zboss && window.__zboss.state && window.__zboss.state.room ? (ROOM3.cam === "large" ? "Plan large" : "Suivi") : CAM_NAMES[camMode],
    room: () => ({ key: ROOM3.key, peds: ROOM3.proxies.size, hum: HUM.byPed.size }),
    cycleCam() { const G2 = window.__zboss && window.__zboss.state; if (G2 && G2.room) { ROOM3.cam = ROOM3.cam === "large" ? "suivi" : "large"; return; } camMode = CAMS[(CAMS.indexOf(camMode) + 1) % CAMS.length]; tvSpot = null; try { localStorage.setItem("zboss_cam3d", camMode); } catch (e) { } },
  };
  if (window.ZBOSS_CAMLABEL) window.ZBOSS_CAMLABEL();
})();
