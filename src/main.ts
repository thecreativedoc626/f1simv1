import * as THREE from 'three';
import './style.css';
import wideUrl from './F1-Wide.ttf?url';
import boldUrl from './F1-Bold.ttf?url';
import regUrl from './F1-Regular.ttf?url';
import { buildTrack, HALF_WIDTH, KERB_WIDTH, STEP } from './track';
import { Car, ENG_MODES, RECH_MODES, ENGINE } from './car';
import { buildWorld } from './world';
import { Cockpit } from './cockpit';
import { drawDash, DashState, fmtTime } from './dash';
import { AudioEngine } from './audio';
import { Input, Action } from './input';
import { UI, accentFor, Settings } from './ui';
import { teamById, Team } from './teams';
import { Particles } from './fx';

const $ = (id: string) => document.getElementById(id)!;

async function loadFonts() {
  const faces = [new FontFace('F1Wide', `url(${wideUrl})`), new FontFace('F1Bold', `url(${boldUrl})`), new FontFace('F1Regular', `url(${regUrl})`)];
  await Promise.all(faces.map((f) => f.load().then((ff) => document.fonts.add(ff)).catch(() => {})));
}

type Phase = 'menu' | 'grid' | 'race' | 'paused';

async function main() {
  await loadFonts();
  const input = new Input();
  const ui = new UI(input);
  let S: Settings = ui.settings;
  input.deadzone = S.deadzone; input.steerGamma = S.gamma; input.rumbleOn = S.rumble;
  let team: Team = teamById(S.team);

  // ---------------- renderer ----------------
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  $('gl').appendChild(renderer.domElement);

  const track = buildTrack();
  const world = buildWorld(track, renderer);
  const scene = world.scene;

  const carGroup = new THREE.Group();
  scene.add(carGroup);
  const cockpit = new Cockpit(team, S.compound);
  carGroup.add(cockpit.group);
  const head = new THREE.Group();
  head.position.set(0, 0.8, 0.02);
  carGroup.add(head);
  const camera = new THREE.PerspectiveCamera(S.fov, innerWidth / innerHeight, 0.04, 5000);
  camera.rotation.order = 'YXZ';
  head.add(camera);
  const particles = new Particles();
  scene.add(particles.points);

  const assists = { steering: S.steeringAssist, abs: S.abs, tc: S.tc, stability: S.stability, autoShift: S.autoShift };
  const car = new Car(track, assists);
  car.compound = S.compound;
  car.placeOnGrid(0);

  const audio = new AudioEngine();
  audio.volume = S.volume;

  function applySettings(s: Settings) {
    S = s;
    Object.assign(assists, { steering: s.steeringAssist, abs: s.abs, tc: s.tc, stability: s.stability, autoShift: s.autoShift });
    camera.fov = s.fov; camera.updateProjectionMatrix();
    audio.setVolume(s.volume);
    input.rumbleOn = s.rumble;
    const pr = s.quality === 'high' ? Math.min(devicePixelRatio, 2) : s.quality === 'medium' ? Math.min(devicePixelRatio, 1.5) : 1;
    renderer.setPixelRatio(pr);
    renderer.shadowMap.enabled = s.quality !== 'low';
    world.sun.castShadow = s.quality !== 'low';
    scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) m.needsUpdate = true; });
    $('hud-mini').classList.toggle('hidden', !s.miniHud);
    $('hud-map').classList.toggle('hidden', !s.map);
    updateTouchVisibility();
    resize();
  }

  function resize() {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    // keep the wheel visible on narrow/tall screens: widen vertical FOV a bit
    camera.fov = S.fov * (camera.aspect < 1.5 ? 1.12 : 1);
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);

  // ---------------- session state ----------------
  let phase: Phase = 'menu';
  let prevPhase: Phase = 'menu';
  const sess = {
    t: 0, gridT: 0, lights: 0, lightsOutAt: 0, goT: -1,
    lap: 1, lapTime: 0, running: false, lastLap: null as number | null,
    bestLap: null as number | null, bestTrace: null as number[] | null, trace: [] as number[],
    sectorStart: 0, sectorIdx: 0, sectors: [null, null, null] as (number | null)[],
    bestSectors: [null, null, null] as (number | null)[], sectorColors: ['', '', ''],
    invalid: false, armed: false, prevTi: 0, stuckT: 0, hintT: 0,
  };
  const dash = { page: 0, sel: 0, popup: null as DashState['popup'] };
  const ROT_KEYS = ['bb', 'diff', 'eng', 'rech'] as const;

  function loadBest() {
    const b = localStorage.getItem(`f1c.best.${team.id}`);
    if (b) { const j = JSON.parse(b); sess.bestLap = j.time; sess.bestTrace = j.trace; sess.bestSectors = j.sectors ?? [null, null, null]; }
    else { sess.bestLap = null; sess.bestTrace = null; sess.bestSectors = [null, null, null]; }
  }

  function startSession() {
    ui.hide('menu'); ui.hide('pause');
    $('hud').classList.remove('hidden');
    car.compound = S.compound;
    car.tyreTemp = [72, 72, 70, 70];
    car.tyreWear = [0, 0, 0, 0];
    car.battery = car.batteryMax * 0.9;
    car.fuel = 70;
    car.overtake = false; car.otAvailable = true; car.aeroX = false; car.pitLimiter = false;
    car.placeOnGrid(0);
    loadBest();
    Object.assign(sess, { t: 0, gridT: 0, lights: 0, lightsOutAt: 2.6 + 5 + 0.4 + Math.random() * 2.2, goT: -1, lap: 1, lapTime: 0, running: false, lastLap: null, trace: [], sectorStart: 0, sectorIdx: 0, sectors: [null, null, null], sectorColors: ['', '', ''], invalid: false, armed: false, prevTi: car.ti, stuckT: 0, hintT: 0 });
    world.setStartLights(0);
    $('hud-lights').classList.remove('hidden');
    phase = 'grid';
    audio.init(team.engine).then(() => audio.resume());
    showMsg('', '');
    hint(input.lastSource === 'gamepad' ? 'Press RB to select 1st gear · hold RT to rev · go when the lights go out' : input.lastSource === 'touch' ? 'Tap + for 1st gear · hold THROTTLE · go when the lights go out' : 'Press E for 1st gear · hold W to rev · go when the lights go out', 9);
    updateTouchVisibility();
  }

  function pause() {
    if (phase === 'paused' || phase === 'menu') return;
    prevPhase = phase; phase = 'paused';
    ui.show('pause');
    audio.suspend();
  }
  function resume() {
    if (phase !== 'paused') return;
    ui.hide('pause'); ui.closeSub();
    phase = prevPhase;
    audio.resume();
  }
  function quit() {
    ui.hide('pause'); ui.closeSub();
    phase = 'menu';
    $('hud').classList.add('hidden');
    ui.show('menu');
    ui.refreshMenu();
    audio.suspend();
    car.placeOnGrid(0);
    updateTouchVisibility();
  }
  function updateTouchVisibility() {
    const on = S.touch && (phase === 'grid' || phase === 'race');
    $('touch').classList.toggle('hidden', !on);
    document.body.classList.toggle('touchmode', on);
  }

  ui.onStart = () => startSession();
  ui.onResume = resume;
  ui.onRestart = () => { ui.closeSub(); startSession(); };
  ui.onRecover = () => { recover(); resume(); };
  ui.onQuit = quit;
  ui.onSettings = applySettings;
  ui.onTeam = (t) => {
    team = t;
    cockpit.setTeam(t);
    audio.setVoice(t.engine);
    document.documentElement.style.setProperty('--accent', accentFor(t));
    $('r-team').textContent = `${t.name.toUpperCase()} RADIO`;
  };
  ui.onCompound = (c) => { cockpit.setCompound(c); car.compound = c; };
  $('r-team').textContent = `${team.name.toUpperCase()} RADIO`;
  $('hud-recover').addEventListener('pointerdown', () => recover());

  function recover() {
    car.resetToTrack();
    sess.invalid = true;
    sess.stuckT = 0;
    showMsg('CAR RECOVERED', 'LAP INVALIDATED');
  }

  // ---------------- messages / radio ----------------
  let msgTimer = 0;
  function showMsg(title: string, sub: string, dur = 2.2) {
    $('hud-msg').innerHTML = title ? `<div class="m">${title}${sub ? `<small>${sub}</small>` : ''}</div>` : '';
    msgTimer = dur;
  }
  let hintTimer = 0;
  function hint(text: string, dur = 6) { $('hud-hint').textContent = text; $('hud-hint').style.opacity = '1'; hintTimer = dur; }
  let radioTimer = 0;
  function radio(text: string, speak = true) {
    $('r-text').textContent = text;
    $('hud-radio').classList.remove('hidden');
    radioTimer = Math.max(3.5, text.length * 0.075);
    audio.radio();
    if (speak && S.voice && 'speechSynthesis' in window) {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.08; u.pitch = 0.92; u.volume = Math.min(1, S.volume + 0.1);
      const v = speechSynthesis.getVoices().find((x) => /en-GB/i.test(x.lang)) ?? speechSynthesis.getVoices().find((x) => /^en/i.test(x.lang));
      if (v) u.voice = v;
      setTimeout(() => speechSynthesis.speak(u), 250);
    }
  }
  function engineerReply() {
    const soc = car.battery / car.batteryMax;
    const rearT = (car.tyreTemp[2] + car.tyreTemp[3]) / 2, frontT = (car.tyreTemp[0] + car.tyreTemp[1]) / 2;
    const msgs: string[] = [];
    if (soc < 0.15) msgs.push('Battery is low. Go recharge mode high, and lift and coast into turn one.');
    if (rearT > 118) msgs.push('Rears are overheating. Manage the wheelspin on exits.');
    if (frontT < 75) msgs.push('Fronts are cold. Lean on them in the next few corners.');
    if (sess.invalid) msgs.push('That lap is deleted for track limits. Reset and go again.');
    if (sess.lastLap && sess.bestLap) {
      const d = sess.lastLap - sess.bestLap;
      msgs.push(d <= 0.001 ? `Good lap. ${fmtTime(sess.lastLap)}. That is your best.` : `Last lap ${fmtTime(sess.lastLap)}. Plus ${d.toFixed(1)} to your best.`);
    }
    if (car.wheelspin > 0.2) msgs.push('Careful with the throttle on exit.');
    msgs.push('Copy. Brake bias is good, keep pushing.', 'Understood. Pace is strong, all looks good from here.', 'Copy that. Deploy is fine, keep it clean.');
    radio(msgs[0]);
  }

  // ---------------- actions ----------------
  function rotaryValue(key: typeof ROT_KEYS[number]): [string, string] {
    switch (key) {
      case 'bb': return ['BRAKE BIAS', car.brakeBias.toFixed(1)];
      case 'diff': return ['DIFF', String(car.diff)];
      case 'eng': return ['STRAT', ENG_MODES[car.engMode].name];
      default: return ['RECHARGE', RECH_MODES[car.rechMode].name];
    }
  }
  function adjustRotary(key: typeof ROT_KEYS[number], d: number) {
    if (key === 'bb') car.brakeBias = Math.max(50, Math.min(66, Math.round((car.brakeBias + d * 0.5) * 10) / 10));
    if (key === 'diff') car.diff = Math.max(1, Math.min(11, car.diff + d));
    if (key === 'eng') car.engMode = Math.max(0, Math.min(ENG_MODES.length - 1, car.engMode - d));
    if (key === 'rech') car.rechMode = Math.max(0, Math.min(RECH_MODES.length - 1, car.rechMode + d));
    const [t, v] = rotaryValue(key);
    dash.popup = { title: t, value: v, t: 1.1 };
    dash.sel = ROT_KEYS.indexOf(key);
    audio.detent();
    input.rumble(0, 0.25, 30);
  }

  function handleAction(a: Action) {
    if (a === 'pause') { if (phase === 'paused') resume(); else pause(); return; }
    if (a === 'mute') { audio.setVolume(audio.volume > 0 ? 0 : S.volume); return; }
    if (phase !== 'grid' && phase !== 'race') return;
    cockpit.pressButton(a);
    switch (a) {
      case 'upshift':
        if (car.shiftUp()) { audio.shift(true); input.rumble(0.35, 0.5, 45); }
        break;
      case 'downshift':
        if (car.shiftDown()) { audio.shift(false); input.rumble(0.45, 0.3, 60); }
        else if (car.downshiftDenied > 0) { audio.beep(2, 900); dash.popup = { title: 'DOWNSHIFT', value: 'PROT', t: 0.6, color: '#ffcc00' }; }
        break;
      case 'neutral': car.neutral(); audio.click(); break;
      case 'overtake': {
        const was = car.overtake;
        car.activateOvertake();
        audio.click();
        if (car.overtake && !was) { audio.beep(1, 1600); dash.popup = { title: 'OVERTAKE', value: 'ON', t: 0.8, color: '#b400ff' }; }
        else if (!car.overtake && !was) dash.popup = { title: 'OVERTAKE', value: car.otAvailable ? '>60' : 'USED', t: 0.7, color: '#555' };
        break;
      }
      case 'aero': {
        car.toggleAero();
        audio.click();
        if (car.aeroX) audio.beep(1, 1400);
        dash.popup = { title: 'ACTIVE AERO', value: car.aeroX ? 'X-MODE' : 'Z-MODE', t: 0.6, color: car.aeroX ? '#13c45a' : '#888' };
        break;
      }
      case 'limiter':
        car.pitLimiter = !car.pitLimiter; audio.click(); audio.beep(car.pitLimiter ? 2 : 1, 1100);
        break;
      case 'radio': audio.click(); engineerReply(); break;
      case 'box': audio.click(); radio('Box confirmed. Copy, we are ready for you. Actually, stay out, stay out!'); break;
      case 'mark': audio.click(); radio(`Marker noted at lap ${sess.lap}, ${fmtTime(sess.lapTime)}.`, false); break;
      case 'drink': audio.click(); showMsg('DRINK', 'Hydration system on', 1.2); audio.tone(300, 0.4, 0.05, 'sine'); break;
      case 'page': dash.page = (dash.page + 1) % 3; audio.click(); break;
      case 'selPrev': dash.sel = (dash.sel + 3) % 4; { const [t, v] = rotaryValue(ROT_KEYS[dash.sel]); dash.popup = { title: t, value: v, t: 0.7 }; } audio.detent(); break;
      case 'selNext': dash.sel = (dash.sel + 1) % 4; { const [t, v] = rotaryValue(ROT_KEYS[dash.sel]); dash.popup = { title: t, value: v, t: 0.7 }; } audio.detent(); break;
      case 'inc': adjustRotary(ROT_KEYS[dash.sel], 1); break;
      case 'dec': adjustRotary(ROT_KEYS[dash.sel], -1); break;
      case 'bbUp': adjustRotary('bb', 1); break;
      case 'bbDown': adjustRotary('bb', -1); break;
      case 'diffUp': adjustRotary('diff', 1); break;
      case 'diffDown': adjustRotary('diff', -1); break;
      case 'engUp': adjustRotary('eng', 1); break;
      case 'engDown': adjustRotary('eng', -1); break;
      case 'rechUp': adjustRotary('rech', 1); break;
      case 'rechDown': adjustRotary('rech', -1); break;
      case 'reset': recover(); break;
    }
  }

  // tap / click on the 3D steering wheel
  const ray = new THREE.Raycaster();
  renderer.domElement.addEventListener('pointerdown', (e) => {
    if (phase !== 'grid' && phase !== 'race') return;
    const ndc = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(cockpit.hitTargets, false)[0];
    if (!hit) return;
    const o = hit.object;
    if (e.pointerType === 'touch') input.lastSource = 'touch';
    if (o.userData.action) input.fire(o.userData.action as Action);
    else if (o.userData.rotary) {
      const key = o.userData.rotary as typeof ROT_KEYS[number];
      // tap right half of knob = +, left half = −
      const local = o.worldToLocal(hit.point.clone());
      adjustRotary(key, local.x >= 0 ? 1 : -1);
    }
  });

  // ---------------- minimap ----------------
  const mapC = $('hud-map') as HTMLCanvasElement;
  const mapG = mapC.getContext('2d')!;
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (let i = 0; i < track.n; i++) { minX = Math.min(minX, track.px[i]); maxX = Math.max(maxX, track.px[i]); minZ = Math.min(minZ, track.pz[i]); maxZ = Math.max(maxZ, track.pz[i]); }
  const mapScale = 190 / Math.max(maxX - minX, maxZ - minZ);
  const mx = (x: number) => 15 + (x - minX) * mapScale + (190 - (maxX - minX) * mapScale) / 2;
  const mz = (z: number) => 15 + (z - minZ) * mapScale + (190 - (maxZ - minZ) * mapScale) / 2;
  const mapBase = document.createElement('canvas');
  mapBase.width = mapBase.height = 220;
  {
    const g = mapBase.getContext('2d')!;
    g.lineJoin = 'round';
    g.beginPath();
    for (let i = 0; i <= track.n; i++) { const k = i % track.n; if (i === 0) g.moveTo(mx(track.px[k]), mz(track.pz[k])); else g.lineTo(mx(track.px[k]), mz(track.pz[k])); }
    g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = 9; g.stroke();
    g.strokeStyle = '#e8ecf1'; g.lineWidth = 4; g.stroke();
    g.fillStyle = '#e10600';
    g.fillRect(mx(track.px[0]) - 2, mz(track.pz[0]) - 6, 4, 12);
  }
  function drawMap() {
    mapG.clearRect(0, 0, 220, 220);
    mapG.drawImage(mapBase, 0, 0);
    mapG.fillStyle = accentFor(team);
    mapG.strokeStyle = '#fff'; mapG.lineWidth = 2;
    mapG.beginPath(); mapG.arc(mx(car.x), mz(car.z), 6, 0, Math.PI * 2); mapG.fill(); mapG.stroke();
  }

  // ---------------- timing ----------------
  function onStep(dt: number) {
    if (!sess.running) return;
    sess.lapTime += dt;
    const n = track.n, ti = car.ti, prev = sess.prevTi;
    // distance trace for live delta (every 5 samples = 10 m)
    const bucket = Math.floor(ti / 5);
    if (sess.trace[bucket] == null && sess.armed) sess.trace[bucket] = sess.lapTime;
    if (!sess.armed && ti > n * 0.02 && ti < n * 0.5) { sess.armed = true; }
    // sectors
    const sLines = track.sectors;
    if (sess.sectorIdx < 2 && prev < sLines[sess.sectorIdx] && ti >= sLines[sess.sectorIdx] && ti - prev < 50) {
      const st = sess.lapTime - sess.sectorStart;
      completeSector(sess.sectorIdx, st);
      sess.sectorStart = sess.lapTime;
      sess.sectorIdx++;
    }
    // finish line
    if (prev > n * 0.9 && ti < n * 0.1 && sess.armed) {
      const st = sess.lapTime - sess.sectorStart;
      if (sess.sectorIdx === 2) completeSector(2, st);
      completeLap();
    }
    // track limits: car centre beyond the kerb by more than half the car width
    if (!sess.invalid && Math.abs(car.td) > HALF_WIDTH + KERB_WIDTH + 1.0) {
      sess.invalid = true;
      showMsg('TRACK LIMITS', 'LAP TIME DELETED');
      audio.beep(3, 700);
    }
    sess.prevTi = ti;
  }
  function completeSector(i: number, t: number) {
    sess.sectors[i] = t;
    const pb = sess.bestSectors[i];
    let col = '#ffcc00';
    if (!sess.invalid && (pb == null || t < pb)) { col = '#b26bff'; sess.bestSectors[i] = t; }
    else if (pb != null && t < pb + 0.15) col = '#22d36b';
    sess.sectorColors[i] = col;
    const el = document.querySelectorAll<HTMLElement>('#h-sectors i')[i];
    if (el) el.style.background = col;
  }
  function completeLap() {
    const t = sess.lapTime;
    const valid = !sess.invalid && sess.lap > 0;
    sess.lastLap = t;
    let isBest = false;
    if (valid && sess.lap > 1 || valid && sess.lap === 1) {
      if (sess.bestLap == null || t < sess.bestLap) {
        isBest = true;
        sess.bestLap = t;
        sess.bestTrace = sess.trace.slice();
        localStorage.setItem(`f1c.best.${team.id}`, JSON.stringify({ time: t, trace: sess.bestTrace, sectors: sess.bestSectors }));
      }
    }
    audio.lapChime(isBest);
    showMsg(`${isBest ? 'PERSONAL BEST' : valid ? 'LAP' : 'LAP DELETED'}`, `${fmtTime(t)}${sess.lap === 1 ? ' · standing start' : ''}`, 3);
    if (isBest && sess.lap > 1) radio(`That's a new personal best. ${fmtTime(t)}. Great job.`);
    sess.lap++;
    sess.lapTime = 0; sess.sectorStart = 0; sess.sectorIdx = 0; sess.invalid = false; sess.trace = [];
    sess.sectors = [null, null, null]; sess.sectorColors = ['', '', ''];
    document.querySelectorAll<HTMLElement>('#h-sectors i').forEach((e) => (e.style.background = ''));
    car.newLap();
  }
  function currentDelta(): number | null {
    if (!sess.bestTrace || !sess.running) return null;
    const b = Math.floor(car.ti / 5);
    const ref = sess.bestTrace[b];
    const mine = sess.trace[b];
    if (ref == null || mine == null) return null;
    return mine - ref;
  }

  // ---------------- camera fx state ----------------
  const headPos = new THREE.Vector3();
  const headVel = new THREE.Vector3();
  let lookYaw = 0, lookPitch = 0, shakeT = 0;
  let kerbRumbleT = 0;
  let lastGear = 0;
  const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3();

  // ---------------- main loop ----------------
  const FIXED = 1 / 120;
  let acc = 0;
  let last = performance.now();
  let frame = 0;
  let drive = { throttle: 0, brake: 0, steer: 0, lookX: 0, lookY: 0 };

  function loop(now: number) {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    frame++;

    ui.updateTouch(dt);
    drive = input.update(dt);
    input.enabled = !ui.isOpen('controls') || !input.isCapturing;
    for (const a of input.consume()) {
      if (ui.isOpen('controls') || ui.isOpen('settings')) { if (a === 'pause') ui.closeSub(); continue; }
      handleAction(a);
    }
    ui.updateControlsScreen();

    if (phase === 'grid' || phase === 'race') {
      // start sequence
      if (phase === 'grid') {
        sess.gridT += dt;
        const lit = Math.max(0, Math.min(5, Math.floor(sess.gridT - 2.6) + 1));
        if (lit !== sess.lights && sess.gridT >= 2.6 && sess.gridT < sess.lightsOutAt) {
          sess.lights = lit; world.setStartLights(lit); audio.startLight();
          document.querySelectorAll('#hud-lights i').forEach((e, i) => e.classList.toggle('on', i < lit));
        }
        if (sess.gridT >= sess.lightsOutAt) {
          phase = 'race';
          world.setStartLights(0);
          document.querySelectorAll('#hud-lights i').forEach((e) => e.classList.remove('on'));
          car.clutchHeld = false; car.launched = true;
          sess.running = true; sess.lapTime = 0; sess.prevTi = car.ti;
          audio.go();
          hintTimer = 0;
          showMsg("IT'S LIGHTS OUT", car.gear === 0 ? 'SELECT 1ST GEAR!' : 'AND AWAY WE GO', 2);
          setTimeout(() => $('hud-lights').classList.add('hidden'), 1500);
        }
      }
      acc += dt;
      let steps = 0;
      while (acc >= FIXED && steps < 8) {
        car.step(FIXED, drive, { shifted: (d) => { audio.shift(d > 0); input.rumble(0.3, 0.4, 40); } });
        onStep(FIXED);
        acc -= FIXED; steps++;
      }
      // stuck detection
      const wrongWay = Math.cos(car.psi - Math.atan2(track.tz[car.ti], track.tx[car.ti])) < -0.3;
      if (sess.running && ((car.speed < 2 && Math.abs(car.td) > HALF_WIDTH + 3) || (wrongWay && car.speed < 15))) sess.stuckT += dt; else sess.stuckT = 0;
      $('hud-recover').classList.toggle('hidden', sess.stuckT < 2.5);
    } else if (phase === 'menu') {
      // idle: show the wheel; gentle rev of the shift lights
      car.rpm = 4000 + (Math.sin(now / 900) * 0.5 + 0.5) * 300;
    }

    // ---------- events → fx ----------
    if (car.gear !== lastGear) { cockpit.pressButton(car.gear > lastGear ? 'upshift' : 'downshift'); lastGear = car.gear; }
    if (car.impact > 0.35 && shakeT <= 0) {
      audio.impact(car.impact);
      input.rumble(1, 1, 300);
      shakeT = 0.4;
      showMsg('IMPACT', '', 0.8);
    }
    shakeT -= dt;
    kerbRumbleT -= dt;
    if ((car.surface === 'kerb' || car.surface === 'gravel' || car.surface === 'grass') && car.speedKmh > 20 && kerbRumbleT <= 0) {
      input.rumble(car.surface === 'kerb' ? 0.55 : 0.3, car.surface === 'kerb' ? 0.4 : 0.6, 110);
      kerbRumbleT = 0.1;
    }
    if (car.lockFront > 0.05 || car.lockRear > 0.05) input.rumble(0.2, 0.5, 50);

    // particles (world space)
    const c = Math.cos(car.psi), s = Math.sin(car.psi);
    const toWorld = (lx: number, ly: number, lz: number, out: THREE.Vector3) => {
      // local: x right, -z forward → world forward = (c, s), right = (-s, c)
      return out.set(car.x + c * -lz + -s * lx, ly, car.z + s * -lz + c * lx);
    };
    const vw = tmpV2.set(car.vx * c - car.vy * s, 0, car.vx * s + car.vy * c);
    if (phase === 'race' || phase === 'grid') {
      if (car.lockFront > 0.05 && car.speedKmh > 30) for (const sx of [-0.93, 0.93]) particles.spawn(0, toWorld(sx, 0.1, -1.95, tmpV), vw.clone().multiplyScalar(0.6).add(new THREE.Vector3(Math.random() - 0.5, 0.6, Math.random() - 0.5)), 1.2, 0.5);
      if ((car.wheelspin > 0.15 || car.lockRear > 0.05) && car.speedKmh > 5) for (const sx of [-0.9, 0.9]) particles.spawn(0, toWorld(sx, 0.1, 1.6, tmpV), vw.clone().multiplyScalar(0.3).add(new THREE.Vector3(Math.random() - 0.5, 0.7, Math.random() - 0.5)), 1.6, 0.7);
      if ((car.surface === 'gravel' || car.surface === 'grass') && car.speedKmh > 20) for (const [sx, sz] of [[-0.9, 1.6], [0.9, 1.6], [-0.93, -1.95], [0.93, -1.95]]) if (Math.random() < 0.5) particles.spawn(2, toWorld(sx, 0.1, sz, tmpV), vw.clone().multiplyScalar(0.4).add(new THREE.Vector3((Math.random() - 0.5) * 3, 1 + Math.random() * 2, (Math.random() - 0.5) * 3)), 1.5, 0.6);
      // floor sparks at high speed over the bumpy braking zones / kerbs
      if (car.speedKmh > 240 && (Math.random() < 0.06 || (car.surface === 'kerb' && Math.random() < 0.5))) {
        for (let k = 0; k < 6; k++) particles.spawn(1, toWorld((Math.random() - 0.5) * 0.8, 0.03, 0.9 + Math.random() * 0.6, tmpV), vw.clone().multiplyScalar(0.55).add(new THREE.Vector3((Math.random() - 0.5) * 4, 1 + Math.random() * 2, (Math.random() - 0.5) * 4)), 0.35, 0.08);
      }
    }
    particles.update(dt);

    // ---------- car transform ----------
    carGroup.position.set(car.x, 0, car.z);
    carGroup.rotation.y = -car.psi - Math.PI / 2;
    // chassis pitch/roll from g-forces (subtle)
    carGroup.rotation.x = 0;
    const roll = -car.ay * 0.0011, pitch = car.ax * 0.0009;
    carGroup.rotation.order = 'YXZ';
    carGroup.rotation.x = pitch;
    carGroup.rotation.z = roll;
    const bump = car.surface === 'kerb' ? (Math.random() - 0.5) * 0.02 : 0;
    carGroup.position.y = bump;

    // ---------- head / camera ----------
    const hm = S.head;
    const target = tmpV.set(-car.ay * 0.0022 * hm, -Math.abs(car.ax) * 0.0004 * hm, car.ax * 0.0021 * hm);
    // spring-damper
    headVel.addScaledVector(target.sub(headPos), dt * 90).multiplyScalar(Math.max(0, 1 - dt * 14));
    headPos.addScaledVector(headVel, dt);
    head.position.set(headPos.x, 0.8 + headPos.y, 0.02 + headPos.z);
    const inMenu = phase === 'menu' && innerWidth > 1100;
    const lookTargetYaw = inMenu ? 0.3 : drive.lookX * 1.35 + (input.keys.has('KeyC') ? 1.9 : 0) + (phase === 'race' ? -car.steerInput * 0.12 * hm : 0);
    lookYaw += (lookTargetYaw - lookYaw) * Math.min(1, dt * 8);
    lookPitch += ((inMenu ? -0.2 : -drive.lookY * 0.45) - lookPitch) * Math.min(1, dt * 8);
    const shakeAmp = S.shake * (Math.min(1, car.speedKmh / 300) * 0.0007 + (car.surface === 'kerb' ? 0.004 : 0) + (car.surface === 'gravel' ? 0.006 : car.surface === 'grass' ? 0.0025 : 0) + Math.max(0, shakeT) * 0.05 + car.wheelspin * 0.001);
    camera.position.set((Math.random() - 0.5) * shakeAmp, (Math.random() - 0.5) * shakeAmp, 0);
    camera.rotation.y = -lookYaw;
    camera.rotation.x = -0.1 + lookPitch + car.ax * 0.0006 * hm;
    camera.rotation.z = car.ay * 0.0009 * hm;
    const baseFov = S.fov * (camera.aspect < 1.5 ? 1.12 : 1);
    const fovT = baseFov + Math.min(1, car.speedKmh / 330) * 2.5;
    if (Math.abs(camera.fov - fovT) > 0.05) { camera.fov += (fovT - camera.fov) * Math.min(1, dt * 3); camera.updateProjectionMatrix(); }

    // ---------- cockpit ----------
    const rotary = {
      bb: (car.brakeBias - 57.5) * 0.14,
      diff: (car.diff - 6) * 0.26,
      eng: (car.engMode - 1.5) * 0.55,
      rech: (car.rechMode - 1) * 0.7,
    };
    cockpit.update(dt, {
      steer: phase === 'menu' ? Math.sin(now / 1800) * 0.08 : car.steerInput,
      wheelRot: car.wheelRot, steerAngle: car.steerAngle,
      brakeHeat: Math.min(1, car.brake * car.speedKmh / 200), rpm: car.rpm, aeroX: car.aeroX, rotary,
    });
    updateLeds(now);
    if (dash.popup) { dash.popup.t -= dt; if (dash.popup.t <= 0) dash.popup = null; }
    if (frame % 2 === 0) {
      drawDash(cockpit.screenCanvas, {
        page: dash.page, gear: car.gear, speed: car.speedKmh, rpm: car.rpm, lap: sess.lap, lapTime: sess.lapTime,
        lastLap: sess.lastLap, bestLap: sess.bestLap, delta: currentDelta(), sectors: sess.sectors, sectorColors: sess.sectorColors,
        battery: car.battery / car.batteryMax, ers: car.ersPower, fuel: car.fuel, bb: car.brakeBias, diff: car.diff,
        eng: ENG_MODES[car.engMode].name, rech: RECH_MODES[car.rechMode].name, tyreTemp: car.tyreTemp, tyreWear: car.tyreWear,
        compound: car.compound, aeroX: car.aeroX, overtake: car.overtake, otAvailable: car.otAvailable, limiter: car.pitLimiter,
        popup: dash.popup, invalid: sess.invalid, accent: team.screenAccent, time: now / 1000, selRotary: ROT_KEYS[dash.sel],
      });
      cockpit.screenTex.needsUpdate = true;
    }

    // ---------- audio ----------
    if (phase === 'grid' || phase === 'race') {
      audio.update({
        rpm: car.rpm, throttle: car.throttle, cut: car.revCut || car.limiterCut || car.shiftTimer > 0, speed: car.speed, ers: car.ersPower,
        slide: car.slide, lock: Math.max(car.lockFront, car.lockRear), wheelspin: car.wheelspin, surface: car.surface, kerb: car.kerbHit, paused: false,
      });
    }

    // ---------- HUD ----------
    if (phase === 'grid' || phase === 'race') updateHud(dt);

    // ---------- shadows follow the car ----------
    world.sun.position.set(car.x + 160, 240, car.z - 200);
    world.sun.target.position.set(car.x, 0, car.z);
    const sky = (scene as THREE.Scene & { sky?: THREE.Mesh }).sky;
    if (sky) sky.position.set(car.x, 0, car.z);

    // ---------- render ----------
    const mirrorEvery = S.quality === 'high' ? 1 : S.quality === 'medium' ? 2 : 3;
    if (frame % mirrorEvery === 0) {
      particles.points.visible = true;
      cockpit.renderMirrors(renderer, scene);
    }
    renderer.render(scene, camera);
  }

  function updateLeds(now: number) {
    const leds: (string | null)[] = new Array(15).fill(null);
    const flags: (string | null)[] = new Array(6).fill(null);
    const blink = Math.floor(now / 90) % 2 === 0;
    if (phase === 'grid' && sess.lights > 0) {
      // wheel mirrors the start lights
      for (let i = 0; i < 15; i++) if (Math.floor(i / 3) < sess.lights) leds[i] = '#ff0000';
    } else if (car.pitLimiter) {
      for (let i = 0; i < 15; i++) leds[i] = (i % 2 === 0) === blink ? '#0055ff' : null;
    } else {
      const lo = 9600, hi = ENGINE.MAXSHIFT - 150;
      const f = (car.rpm - lo) / (hi - lo);
      if (f >= 1) { if (blink) leds.fill('#3355ff'); }
      else {
        const n = Math.max(0, Math.round(f * 15));
        for (let i = 0; i < n; i++) leds[i] = i < 5 ? '#00ff40' : i < 10 ? '#ff1010' : '#9a2bff';
      }
    }
    if (car.overtake) flags[0] = flags[3] = '#b400ff';
    if (car.aeroX) flags[1] = flags[4] = '#00ff55';
    if (car.battery / car.batteryMax < 0.1 && blink) flags[2] = flags[5] = '#ff2020';
    if (sess.invalid) flags[2] = '#ffffff';
    cockpit.setLeds(leds, flags);
  }

  let hudT = 0;
  function updateHud(dt: number) {
    msgTimer -= dt;
    if (msgTimer <= 0 && $('hud-msg').innerHTML) $('hud-msg').innerHTML = '';
    hintTimer -= dt;
    if (hintTimer <= 0) $('hud-hint').style.opacity = '0';
    radioTimer -= dt;
    if (radioTimer <= 0) $('hud-radio').classList.add('hidden');
    hudT += dt;
    if (hudT < 1 / 20) return;
    hudT = 0;
    $('h-lap').textContent = `LAP ${sess.lap}`;
    $('h-cur').textContent = fmtTime(sess.running ? sess.lapTime : 0);
    $('h-best').textContent = fmtTime(sess.bestLap);
    $('h-last').textContent = fmtTime(sess.lastLap);
    $('h-valid').classList.toggle('hidden', !sess.invalid);
    const d = currentDelta();
    const de = $('h-delta');
    de.textContent = d == null ? '—' : `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)}`;
    de.className = `delta ${d == null ? '' : d > 0 ? 'up' : 'down'}`;
    $('m-gear').textContent = car.gear === 0 ? 'N' : String(car.gear);
    $('m-speed').textContent = String(Math.max(0, Math.round(car.speedKmh)));
    ($('m-thr') as HTMLElement).style.height = `${car.throttle * 100}%`;
    ($('m-brk') as HTMLElement).style.height = `${car.brake * 100}%`;
    if (S.map) drawMap();
  }

  // test/debug handle
  (window as unknown as Record<string, unknown>).__f1 = { car, sess, input };
  // ---------------- boot ----------------
  applySettings(S);
  cockpit.setCompound(S.compound);
  $('loading').classList.add('hidden');
  requestAnimationFrame(loop);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  // unlock audio on first gesture so the menu can play UI sounds later
  const unlockAudio = () => { if (phase === 'grid' || phase === 'race') audio.unlock(); };
  addEventListener('pointerup', unlockAudio);
  addEventListener('touchend', unlockAudio);
  addEventListener('keydown', unlockAudio);
  // stop Safari pinch / double-tap zoom while driving
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());
  void STEP;
}

main();
