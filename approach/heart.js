/* Heart simulator: the impulse travelling through the conduction system, in step with a live ECG,
   a phonocardiogram and heart sounds. Everything is driven by one clock, so what you see, the
   trace and what you hear always line up.
   Timings follow standard physiology (PR 120–200 ms, QRS < 120 ms, QTc ≈ 400 ms, S1 at the start of
   ventricular systole, S2 at the end of the T wave). Sounds are modelled from those timings; where a real
   recording exists it is offered separately and credited. */
const HeartSim = (() => {
  'use strict';
  const TAU = Math.PI * 2;
  const g = (t, c, w) => Math.exp(-0.5 * ((t - c) / w) ** 2);
  const ag = (t, c, w1, w2) => g(t, c, t < c ? w1 : w2);
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  /* normal lead morphology (mV). q/r/s amplitudes, P and T amplitudes */
  const LEADS = {
    I: {p: .08, q: -.05, r: .7, s: -.1, t: .2}, II: {p: .15, q: -.08, r: 1.2, s: -.25, t: .3}, III: {p: .07, q: -.05, r: .55, s: -.2, t: .12},
    aVR: {p: -.1, q: 0, r: .12, s: -.8, t: -.25}, aVL: {p: .03, q: -.05, r: .35, s: -.15, t: .1}, aVF: {p: .1, q: -.07, r: .85, s: -.2, t: .2},
    V1: {p: .06, q: 0, r: .2, s: -1, t: -.05}, V2: {p: .06, q: 0, r: .4, s: -1.4, t: .4}, V3: {p: .06, q: 0, r: .8, s: -.9, t: .45},
    V4: {p: .07, q: -.05, r: 1.4, s: -.5, t: .4}, V5: {p: .08, q: -.1, r: 1.3, s: -.2, t: .3}, V6: {p: .08, q: -.1, r: 1, s: -.1, t: .25},
  };
  const ORDER = ['I', 'aVR', 'V1', 'V4', 'II', 'aVL', 'V2', 'V5', 'III', 'aVF', 'V3', 'V6'];

  /* scenes: each changes the rhythm generator, the lead morphology, the heart drawing and the sounds */
  const S = (o) => Object.assign({rate: 72, pr: .16, qrs: .09, qtc: .40, rhythm: 'sinus', st: {}, mod: {}, sound: 'normal'}, o);
  const SCENES = {
    nsr: S({name: 'Normal sinus rhythm', group: 'Normal', cap: 'SA node fires 60–100/min. Every P is followed by a QRS, PR 120–200 ms, QRS < 120 ms.'}),
    brady: S({name: 'Sinus bradycardia', group: 'Normal', rate: 45, cap: 'Normal sequence, just slow: SA node < 60/min. Athletes, β-blockers, inferior MI (RCA supplies the SA node).'}),
    tachy: S({name: 'Sinus tachycardia', group: 'Normal', rate: 125, cap: 'Normal sequence, just fast: SA node > 100/min. Pain, fever, hypovolaemia, PE, anaemia. Treat the cause.'}),
    af: S({name: 'Atrial fibrillation', group: 'Tachyarrhythmias', rhythm: 'af', rate: 110, sound: 'af', cap: 'Chaotic atrial activity (> 350/min): no P waves, a fibrillating baseline. The AV node lets impulses through at random, so the QRS is irregularly irregular. The atria quiver instead of squeezing → stasis → clot → stroke (CHA₂DS₂-VASc).'}),
    flutter: S({name: 'Atrial flutter (2:1)', group: 'Tachyarrhythmias', rhythm: 'flutter', rate: 150, cap: 'One big re-entry circuit round the right atrium at ~300/min: sawtooth flutter waves in II, III, aVF. The AV node passes every second one → regular ventricular rate of 150.'}),
    svt: S({name: 'SVT (AVNRT)', group: 'Tachyarrhythmias', rhythm: 'svt', rate: 180, cap: 'A tiny re-entry loop in and around the AV node: regular narrow-complex tachycardia 150–250, P waves hidden in the QRS. Vagal manoeuvres → IV adenosine (transient AV block).'}),
    vt: S({name: 'Ventricular tachycardia', group: 'Tachyarrhythmias', rhythm: 'vt', rate: 170, qrs: .16, sound: 'vt', cap: 'A focus in the ventricle takes over: broad (> 120 ms) regular complexes, the atria beat on their own (AV dissociation). Pulse + adverse features → synchronised DC shock; pulseless → defibrillate.'}),
    vf: S({name: 'Ventricular fibrillation', group: 'Tachyarrhythmias', rhythm: 'vf', sound: 'none', cap: 'Disorganised ventricular activity: chaotic irregular waveform, no identifiable QRS, no cardiac output. Cardiac arrest → defibrillate.'}),
    avb1: S({name: 'First-degree AV block', group: 'Conduction blocks', pr: .30, cap: 'Every P conducts but the AV node is slow: PR > 200 ms (> 1 big square), constant.'}),
    mob1: S({name: 'Second-degree: Mobitz I (Wenckebach)', group: 'Conduction blocks', rhythm: 'mobitz1', rate: 80, cap: 'The AV node tires: PR gets longer each beat until one P is not conducted (dropped QRS), then it resets. Usually AV-nodal, often benign.'}),
    mob2: S({name: 'Second-degree: Mobitz II', group: 'Conduction blocks', rhythm: 'mobitz2', rate: 80, pr: .18, cap: 'PR stays constant, then a P suddenly fails to conduct. The block is below the AV node (His–Purkinje) → risk of complete heart block → pacing.'}),
    chb: S({name: 'Third-degree (complete) heart block', group: 'Conduction blocks', rhythm: 'chb', rate: 80, qrs: .14, cap: 'Nothing gets through: P waves march on at their own rate, a slow ventricular escape rhythm (~35–40) beats independently with broad complexes. Medical emergency → urgent pacing.'}),
    rbbb: S({name: 'Right bundle branch block', group: 'Conduction blocks', qrs: .13, mod: {rbbb: 1}, cap: 'The right bundle is blocked, so the right ventricle is activated late through muscle: QRS ≥ 120 ms, RSR′ “M” in V1, wide slurred S in I and V6 (MaRRoW).'}),
    lbbb: S({name: 'Left bundle branch block', group: 'Conduction blocks', qrs: .15, mod: {lbbb: 1}, cap: 'The left bundle is blocked: the septum is activated right to left and the LV late. QRS ≥ 120 ms, broad notched R in V6, deep S in V1 (WiLLiaM). New LBBB with chest pain = treat as STEMI.'}),
    inf: S({name: 'Inferior STEMI (RCA)', group: 'Ischaemia', infarct: 'inf', st: {II: .25, III: .35, aVF: .3, I: -.1, aVL: -.2}, mod: {q: ['II', 'III', 'aVF']}, rate: 56, cap: 'Occluded right coronary artery: ST elevation in II, III, aVF with reciprocal ST depression in aVL. The RCA also supplies the SA and AV nodes → bradycardia and heart block.'}),
    ant: S({name: 'Anterior STEMI (LAD)', group: 'Ischaemia', infarct: 'ant', st: {V1: .2, V2: .35, V3: .35, V4: .25, III: -.05, aVF: -.05}, mod: {q: ['V1', 'V2', 'V3']}, rate: 96, cap: 'Occluded left anterior descending artery: ST elevation in V1–V4 (anteroseptal). Big territory → cardiogenic shock, LV failure.'}),
    lat: S({name: 'Lateral STEMI (circumflex)', group: 'Ischaemia', infarct: 'lat', st: {I: .2, aVL: .25, V5: .2, V6: .2, III: -.15, aVF: -.08}, rate: 88, cap: 'Occluded circumflex artery: ST elevation in I, aVL, V5–V6, reciprocal depression inferiorly.'}),
    hyperk: S({name: 'Hyperkalaemia', group: 'Electrolytes & other', qrs: .13, mod: {hyperk: 1}, rate: 64, cap: 'High K⁺ makes cells less excitable: tall tented T waves → flattened/absent P, long PR → broad QRS → sine wave → VF/asystole. Calcium gluconate protects the heart.'}),
    hypok: S({name: 'Hypokalaemia', group: 'Electrolytes & other', mod: {hypok: 1}, cap: 'Low K⁺: flat T waves, U waves, ST depression and arrhythmias (worse with digoxin).'}),
    pe: S({name: 'Pulmonary embolism (S1Q3T3)', group: 'Electrolytes & other', rate: 118, mod: {pe: 1}, cap: 'Commonest finding is sinus tachycardia. Right-heart strain: T inversion V1–V4, RBBB, right axis, S1Q3T3 (classic but uncommon).'}),
    asystole: S({name: 'Asystole', group: 'Electrolytes & other', rhythm: 'asystole', sound: 'none', cap: 'No electrical activity: a flat line (check leads and gain). Non-shockable: CPR + adrenaline, find reversible causes (4 Hs and 4 Ts).'}),
    // murmurs: sinus rhythm, the sound changes
    ms: S({name: 'Mitral stenosis', group: 'Murmurs & heart sounds', sound: 'ms', lesion: 'mitral', rate: 78, cap: 'Narrowed mitral valve (rheumatic): loud S1, opening snap just after S2, then a low-pitched mid-diastolic rumble at the apex with presystolic accentuation (lost in AF). Listen with the bell, patient on the left side.'}),
    mr: S({name: 'Mitral regurgitation', group: 'Murmurs & heart sounds', sound: 'mr', lesion: 'mitral', cap: 'Leaky mitral valve: blowing pansystolic murmur at the apex radiating to the axilla, from S1 right through to S2.'}),
    as: S({name: 'Aortic stenosis', group: 'Murmurs & heart sounds', sound: 'as', lesion: 'aortic', cap: 'Narrowed aortic valve: ejection systolic (crescendo–decrescendo) murmur at the right upper sternal edge radiating to the carotids; soft S2.'}),
    ar: S({name: 'Aortic regurgitation', group: 'Murmurs & heart sounds', sound: 'ar', lesion: 'aortic', cap: 'Leaky aortic valve: high-pitched early diastolic decrescendo murmur at the left sternal edge, best sitting forward in expiration.'}),
    vsd: S({name: 'Ventricular septal defect', group: 'Murmurs & heart sounds', sound: 'vsd', lesion: 'vsd', cap: 'Hole in the septum, blood shunts left → right in systole: harsh pansystolic murmur at the left lower sternal edge. Large VSDs cause heart failure at ~2 months as pulmonary resistance falls.'}),
    asd: S({name: 'Atrial septal defect', group: 'Murmurs & heart sounds', sound: 'asd', lesion: 'asd', cap: 'Left → right shunt at atrial level: fixed split S2 (does not change with breathing) and a soft pulmonary flow murmur.'}),
    pda: S({name: 'Patent ductus arteriosus', group: 'Murmurs & heart sounds', sound: 'pda', lesion: 'pda', rate: 120, cap: 'Aorta → pulmonary artery flow all through the cycle: continuous “machinery” murmur, loudest around S2, under the left clavicle. Preterm babies.'}),
    s3: S({name: 'Third heart sound (S3)', group: 'Murmurs & heart sounds', sound: 's3', rate: 96, cap: 'Low-pitched sound just after S2 as blood rushes into a stiff, overfilled ventricle: “Ken-tuc-ky”. Heart failure (can be normal in the young).'}),
    s4: S({name: 'Fourth heart sound (S4)', group: 'Murmurs & heart sounds', sound: 's4', cap: 'Atrial kick into a stiff ventricle just before S1: “Ten-nes-see”. LVH, hypertension. Never in AF (no atrial kick).'}),
    rub: S({name: 'Pericardial rub', group: 'Murmurs & heart sounds', sound: 'rub', rate: 90, mod: {peric: 1}, cap: 'Scratchy, creaky sound from inflamed pericardial layers (pericarditis, post-MI Dressler). Widespread saddle ST elevation with PR depression.'}),
  };
  if (SCENES.rub) SCENES.rub.st = {I: .15, II: .2, III: .1, aVF: .15, aVL: .1, V2: .15, V3: .2, V4: .2, V5: .2, V6: .15, aVR: -.15, V1: -.02};

  /* ---------- rhythm generator: atrial events (P / F) and ventricular events (QRS) on one clock ---------- */
  function Gen(sc, seed = 7) {
    let rnd = (() => { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    const A = [], V = []; let ta = 0.3, tv = 0.3 + sc.pr, n = 0;
    const qt = rr => sc.qtc * Math.sqrt(rr);
    function more(until) {
      const R = sc.rhythm;
      if (R === 'vf' || R === 'asystole') return;
      while ((V.length ? V[V.length - 1].t : 0) < until || (A.length ? A[A.length - 1].t : 0) < until) {
        if (R === 'sinus') {
          const rr = 60 / sc.rate * (1 + 0.03 * Math.sin(n * 0.9));
          A.push({t: ta, kind: 'P'}); V.push({t: ta + sc.pr, rr, w: sc.qrs, qt: qt(rr), src: 'sa', pr: sc.pr}); ta += rr; n++;
        } else if (R === 'af') {
          const rr = 60 / sc.rate * (0.55 + rnd() * 0.9);
          V.push({t: tv, rr, w: sc.qrs, qt: qt(Math.max(rr, .4)), src: 'af', amp: .85 + rnd() * .3}); tv += rr; A.push({t: tv, kind: 'none'});
        } else if (R === 'flutter') {
          const f = 0.2; A.push({t: ta, kind: 'F'}); if (n % 2 === 0) V.push({t: ta + 0.26, rr: 2 * f, w: sc.qrs, qt: qt(.4) * .9, src: 'fl'}); ta += f; n++;
        } else if (R === 'svt') {
          const rr = 60 / sc.rate; V.push({t: tv, rr, w: sc.qrs, qt: qt(rr), src: 'svt'}); A.push({t: tv + 0.03, kind: 'retro'}); tv += rr;
        } else if (R === 'vt') {
          const rr = 60 / sc.rate; V.push({t: tv, rr, w: sc.qrs, qt: .3, src: 'vt'}); tv += rr;
          while (ta < tv) { A.push({t: ta, kind: 'P'}); ta += 0.8; }
        } else if (R === 'mobitz1') {
          const pp = 60 / sc.rate, k = n % 4, prs = [.16, .26, .32];
          A.push({t: ta, kind: 'P'});
          if (k < 3) V.push({t: ta + prs[k], rr: pp, w: sc.qrs, qt: qt(pp), src: 'sa', pr: prs[k]}); else A[A.length - 1].blocked = true;
          ta += pp; n++;
        } else if (R === 'mobitz2') {
          const pp = 60 / sc.rate; A.push({t: ta, kind: 'P'});
          if (n % 3 !== 2) V.push({t: ta + sc.pr, rr: pp, w: sc.qrs, qt: qt(pp), src: 'sa', pr: sc.pr}); else A[A.length - 1].blocked = true;
          ta += pp; n++;
        } else if (R === 'chb') {
          while (ta < tv + 1.6) { A.push({t: ta, kind: 'P', blocked: true}); ta += 60 / sc.rate; }
          const rr = 60 / 38; V.push({t: tv, rr, w: sc.qrs, qt: qt(rr) * .95, src: 'escape'}); tv += rr;
        }
      }
    }
    function prune(t) { while (A.length > 2 && A[1].t < t - 14) A.shift(); while (V.length > 2 && V[1].t < t - 14) V.shift(); }
    return {A, V, more, prune, rnd};
  }

  /* ---------- ECG voltage for a lead at time t ---------- */
  function ecg(sc, G, lead, t) {
    const L = LEADS[lead], m = sc.mod; let v = 0;
    const hk = m.hyperk, lk = m.hypok;
    for (const a of G.A) {
      if (a.t > t + .2) break; if (a.t < t - .4) continue;
      if (a.kind === 'P') v += L.p * (hk ? .35 : 1) * g(t, a.t + .05, .022) - (m.peric ? .04 * ss(a.t + .1, a.t + .14, t) * (1 - ss(a.t + .14, a.t + .2, t)) * (lead === 'aVR' ? -1 : 1) : 0);
      if (a.kind === 'F') { const ph = ((t - a.t) / .2); if (ph >= 0 && ph < 1) v += ({II: .22, III: .2, aVF: .22, V1: -.1, aVR: -.1}[lead] || .05) * (ph < .75 ? 1 - 2 * ph / .75 : -1 + 2 * (ph - .75) / .25); }
    }
    for (const q of G.V) {
      if (q.t > t + .1) break; if (q.t + q.qt + .4 < t) continue;
      const W = q.w, q0 = q.t, amp = q.amp || 1;
      let qa = L.q, ra = L.r, sa = L.s, ta = L.t, st = sc.st[lead] || 0;
      if (q.src === 'vt' || q.src === 'escape') {
        const big = {I: .6, II: 1.4, III: 1, aVR: -1.2, aVL: -.4, aVF: 1.2, V1: 1.3, V2: 1.4, V3: 1.2, V4: .9, V5: .7, V6: .5}[lead] * (q.src === 'escape' ? .75 : 1);
        v += big * ag(t, q0 + W * .45, W * .22, W * .3) - big * .45 * ag(t, q0 + W + .14, .06, .08);
        continue;
      }
      if (m.pe) { if (lead === 'I') sa -= .35; if (lead === 'III') { qa -= .3; ta = -.18; } if (['V1', 'V2', 'V3'].includes(lead)) ta = -.15; }
      if (m.q && m.q.includes(lead)) qa -= .35;
      if (m.hypok) ta *= .3;
      if (m.lbbb) { if (lead === 'V1' || lead === 'V2') { ra = .1; sa = -1.6; ta = .4; } if (['I', 'aVL', 'V5', 'V6'].includes(lead)) { qa = 0; sa = 0; ta = -.25; ra = 1.3; } }
      v += amp * (qa * g(t, q0 + W * .12, W * .07) + ra * g(t, q0 + W * .42, W * (m.lbbb ? .22 : .13)) + sa * g(t, q0 + W * .7, W * (m.rbbb && ['I', 'V6', 'V5'].includes(lead) ? .2 : .1)));
      if (m.lbbb && ['I', 'aVL', 'V5', 'V6'].includes(lead)) v -= .25 * g(t, q0 + W * .52, W * .05); // notch
      if (m.rbbb && (lead === 'V1' || lead === 'V2')) v += .7 * g(t, q0 + W * .85, W * .09);
      const tp = q0 + q.qt - .09, jEnd = q0 + W;
      if (st) v += st * ss(jEnd - .01, jEnd + .03, t) * (1 - ss(tp, q0 + q.qt + .02, t)) + st * .6 * ag(t, tp, .07, .05);
      if (m.hyperk) v += ta * 2.6 * ag(t, tp + .01, .035, .03);
      else v += ta * ag(t, tp, .065, .045);
      if (m.hypok) { v -= .06 * ss(jEnd, jEnd + .04, t) * (1 - ss(tp - .05, tp + .05, t)); v += .12 * g(t, q0 + q.qt + .07, .035); }
      if (m.peric && lead !== 'aVR') v += 0;
    }
    if (sc.rhythm === 'af') v += ({V1: .07, II: .05, III: .05, aVF: .05}[lead] || .025) * (Math.sin(TAU * 6.3 * t) * .6 + Math.sin(TAU * 7.9 * t + 1) * .5 + Math.sin(TAU * 5.1 * t + 2) * .4);
    if (sc.rhythm === 'vf') v += (0.35 + .2 * Math.sin(TAU * .3 * t)) * (Math.sin(TAU * 4.7 * t) + .6 * Math.sin(TAU * 6.1 * t + 1.3) + .4 * Math.sin(TAU * 3.3 * t + .7)) * (lead === 'aVL' || lead === 'aVR' ? .6 : 1);
    v += .012 * Math.sin(TAU * .25 * t) + .006 * Math.sin(TAU * 37 * t);
    return v;
  }

  /* ---------- sound timings for a ventricular beat ---------- */
  const s1At = q => q.t + .03, s2At = q => q.t + q.qt;
  const lesionOf = sc => sc.sound;

  /* ---------- the heart drawing (frontal section, not to scale) ---------- */
  const SVG = `
<svg viewBox="0 0 520 520" class="hs-heart" role="img" aria-label="Heart: conduction system">
 <defs>
  <radialGradient id="hsGlow"><stop offset="0" stop-color="#fff6a8"/><stop offset=".6" stop-color="#ffd23f" stop-opacity=".7"/><stop offset="1" stop-color="#ffd23f" stop-opacity="0"/></radialGradient>
  <clipPath id="cpA"><path id="pRA" d="M118 118 C84 140 74 205 98 248 L222 252 L230 150 C206 116 156 104 118 118 Z"/><path id="pLA" d="M268 112 C318 94 382 104 404 142 L398 214 L266 222 Z"/></clipPath>
  <clipPath id="cpV"><path d="M98 262 L222 262 L262 304 L278 470 C214 452 150 408 114 346 C98 316 94 288 98 262 Z"/><path d="M266 232 L404 226 C436 262 438 352 398 412 C366 456 322 482 292 484 L280 304 Z"/></clipPath>
 </defs>
 <g class="hs-body">
  <path class="hs-vessel" d="M206 30 L206 112 M182 30 L182 118" /><text x="150" y="26" class="hs-lab">SVC</text>
  <path class="hs-vessel" d="M300 40 C300 80 300 96 296 112 M330 40 C330 80 332 96 336 108"/><text x="300" y="30" class="hs-lab">Aorta / PA</text>
  <g class="hs-atria">
   <use href="#pRA" class="hs-ch hs-rest"/><use href="#pLA" class="hs-ch hs-rest"/>
   <g clip-path="url(#cpA)" class="hs-afront"></g>
  </g>
  <g class="hs-vents">
   <path class="hs-ch hs-rest hs-rv" d="M98 262 L222 262 L262 304 L278 470 C214 452 150 408 114 346 C98 316 94 288 98 262 Z"/>
   <path class="hs-ch hs-rest hs-lv" d="M266 232 L404 226 C436 262 438 352 398 412 C366 456 322 482 292 484 L280 304 Z"/>
   <g clip-path="url(#cpV)" class="hs-vfront"></g>
   <path class="hs-infarct" d=""/>
  </g>
  <path class="hs-septum" d="M226 254 L262 300 L280 478"/>
  <path class="hs-valve hs-tv" d="M110 256 L160 258 M168 258 L218 256"/>
  <path class="hs-valve hs-mv" d="M272 226 L330 224 M338 224 L398 222"/>
  <path class="hs-defect" d=""/>
  <!-- conduction system -->
  <path class="hs-cond" id="cBach" d="M208 138 C250 120 300 120 360 150"/>
  <path class="hs-cond" id="cInt" d="M208 138 C200 180 214 220 236 250"/>
  <path class="hs-cond" id="cHis" d="M236 250 L252 286"/>
  <path class="hs-cond" id="cRB" d="M252 286 C246 340 236 390 208 430 M236 380 C200 380 150 360 126 330"/>
  <path class="hs-cond" id="cLB" d="M254 288 C296 300 350 300 404 290 M256 290 C280 360 320 420 380 420 M300 330 C340 360 370 380 410 360"/>
  <path class="hs-cond hs-purk" id="cPk" d="M208 430 C236 460 262 470 286 478 M126 330 C110 300 104 280 104 268 M404 290 C420 320 420 360 400 400 M380 420 C350 450 320 470 294 476"/>
  <circle class="hs-node" id="nSA" cx="208" cy="138" r="9"/><circle class="hs-node" id="nAV" cx="236" cy="250" r="9"/>
  <circle class="hs-pulse" r="7" cx="-50" cy="-50"/>
  <g class="hs-impulses"></g>
  <path class="hs-xblock" d="M226 240 L246 260 M246 240 L226 260"/>
 </g>
 <g class="hs-labels">
  <text x="126" y="182" class="hs-lab">RA</text><text x="336" y="176" class="hs-lab">LA</text>
  <text x="150" y="330" class="hs-lab">RV</text><text x="340" y="340" class="hs-lab">LV</text>
  <text x="214" y="122" class="hs-lab sm">SA node</text><text x="160" y="246" class="hs-lab sm">AV node</text>
  <text x="258" y="284" class="hs-lab sm">His</text><text x="300" y="132" class="hs-lab sm">Bachmann</text>
  <text x="112" y="388" class="hs-lab sm">Right bundle</text><text x="346" y="284" class="hs-lab sm">Left bundle</text>
  <text x="300" y="500" class="hs-lab sm">Purkinje fibres</text>
 </g>
</svg>`;

  const INFARCT = {
    inf: {d: 'M150 410 C210 456 260 476 300 484 C330 478 370 456 398 412 L380 400 C350 440 310 462 290 466 C250 460 200 440 160 400 Z', lab: 'Inferior wall · RCA'},
    ant: {d: 'M262 300 L282 478 C300 480 320 472 340 462 L326 330 Z M222 262 L262 300 L250 420 L220 260 Z', lab: 'Anterior wall + septum · LAD'},
    lat: {d: 'M404 226 C436 262 438 352 398 412 L380 398 C410 350 412 280 390 236 Z', lab: 'Lateral wall · circumflex'},
  };
  const DEFECT = {
    vsd: 'M268 340 m-9 0 a9 9 0 1 0 18 0 a9 9 0 1 0 -18 0',
    asd: 'M232 196 m-9 0 a9 9 0 1 0 18 0 a9 9 0 1 0 -18 0',
    pda: 'M300 70 C310 60 322 60 330 70',
  };

  /* ---------- audio: modelled heart sounds scheduled on the same clock ---------- */
  function Audio_() {
    let ctx = null, master = null, noise = null, on = false;
    let an = null;
    function init() {
      if (ctx) return;
      // iPhone: play through the media channel so the silent switch doesn't mute it
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
      try { const el = new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='); el.loop = false; el.play().catch(() => {}); } catch (e) {}
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain(); master.gain.value = 1;
      // small speakers can't play the 30–80 Hz of real heart sounds: add harmonics so the ear still hears the low note
      const shaper = ctx.createWaveShaper(), curve = new Float32Array(1024);
      for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; curve[i] = Math.tanh(4 * x); }
      shaper.curve = curve;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 140;
      const wet = ctx.createGain(); wet.gain.value = .55; const dry = ctx.createGain(); dry.gain.value = 1;
      const out = ctx.createGain(); out.gain.value = 1.6;
      master.connect(dry); master.connect(shaper); shaper.connect(hp); hp.connect(wet);
      const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 4;
      dry.connect(out); wet.connect(out); out.connect(comp); comp.connect(ctx.destination);
      an = ctx.createAnalyser(); an.fftSize = 1024; comp.connect(an);
      noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = noise.getChannelData(0);
      let b = 0; for (let i = 0; i < d.length; i++) { b = .9 * b + (Math.random() * 2 - 1) * .5; d[i] = b; }
    }
    function level() { if (!an) return 0; const a = new Float32Array(an.fftSize); an.getFloatTimeDomainData(a); return Math.sqrt(a.reduce((p, v) => p + v * v, 0) / a.length); }
    function src(t, dur) { const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true; s.start(t, Math.random() * 1.5); s.stop(t + dur + .05); return s; }
    function bp(f, Q) { const b = ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = f; b.Q.value = Q; return b; }
    // a valve closing: a short damped low-frequency transient
    function thump(t, f, dur, gain) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(f * 1.6, t); o.frequency.exponentialRampToValueAtTime(f, t + dur * .5);
      const n = src(t, dur), b = bp(Math.max(110, f * 3), 1.1), ga = ctx.createGain(), gb = ctx.createGain();
      ga.gain.setValueAtTime(0, t); ga.gain.linearRampToValueAtTime(gain, t + .006); ga.gain.exponentialRampToValueAtTime(.001, t + dur);
      gb.gain.setValueAtTime(0, t); gb.gain.linearRampToValueAtTime(gain * .9, t + .004); gb.gain.exponentialRampToValueAtTime(.001, t + dur * .7);
      o.connect(ga); n.connect(b); b.connect(gb); ga.connect(master); gb.connect(master); o.start(t); o.stop(t + dur + .05);
    }
    // a murmur: band-limited turbulence with a shaped envelope
    function murmur(t, dur, f, Q, gain, shape) {
      if (dur <= .02) return;
      const n = src(t, dur), b = bp(f, Q), b2 = bp(f, Q), ga = ctx.createGain(); n.connect(b); b.connect(b2); b2.connect(ga); ga.connect(master);
      const N = 32, c = new Float32Array(N); for (let i = 0; i < N; i++) c[i] = Math.max(.0001, gain * shape(i / (N - 1)));
      ga.gain.setValueAtTime(0, t); ga.gain.setValueCurveAtTime(c, t + .001, dur);
    }
    return {
      init, level, ctx: () => ctx, get on() { return on; }, set on(v) { on = v; if (v) { init(); ctx.resume(); } },
      beat(sc, q, next, at, sp = 1) {
        if (!on || !ctx) return;
        const T = s => at + s / sp; // sim seconds → audio clock
        const k = 1 / sp, thumpS = (t, f, d, g) => thump(t, f, d * Math.min(k, 2.5), g), murS = (t, d, f, Q, g, sh) => murmur(t, d * k, f, Q, g, sh);
        const kind = lesionOf(sc); if (kind === 'none') return;
        const s1 = s1At(q), s2 = s2At(q), ns1 = next ? s1At(next) : s2 + .5;
        let g1 = kind === 'ms' ? 1.5 : 1, g2 = kind === 'as' ? .45 : .8;
        if (q.src === 'af') g1 *= q.amp;
        if (q.src === 'vt') g1 *= .5 + Math.random() * .8; // cannon variation
        thumpS(T(s1 - q.t), 42, .11, .55 * g1); thumpS(T(s1 - q.t + .02), 55, .08, .3 * g1);
        const split = kind === 'asd' ? .045 : .02;
        thumpS(T(s2 - q.t), 62, .07, .45 * g2); thumpS(T(s2 - q.t + split), 58, .06, .3 * g2);
        const sys = s2 - s1, dia = ns1 - s2, o = s => T(s - q.t);
        if (kind === 'as') murS(o(s1 + .06), sys - .1, 260, 1.1, .35, x => Math.sin(Math.PI * x) ** 1.4);
        if (kind === 'mr') murS(o(s1 + .01), sys, 330, 1, .22, x => .85 + .15 * Math.sin(Math.PI * x));
        if (kind === 'vsd') murS(o(s1 + .01), sys, 230, 1.2, .34, x => .9 + .1 * Math.sin(Math.PI * x));
        if (kind === 'asd') murS(o(s1 + .08), sys * .6, 200, 1.3, .12, x => Math.sin(Math.PI * x));
        if (kind === 'ar') murS(o(s2 + .005), dia * .65, 480, 1.3, .2, x => (1 - x) ** 1.3);
        if (kind === 'pda') { murS(o(s1 + .04), sys - .02, 260, 1, .3, x => .3 + .7 * x); murS(o(s2 - .02), dia - .06, 260, 1, .3, x => (1 - x) ** .9); }
        if (kind === 'ms') {
          thumpS(o(s2 + .075), 260, .03, .28); // opening snap
          murS(o(s2 + .1), dia * .55, 70, .9, .55, x => (1 - x) * .8 + .2);
          if (sc.rhythm === 'sinus') murS(o(ns1 - .17), .16, 80, .9, .7, x => x ** 1.5);
        }
        if (kind === 's3') thumpS(o(s2 + .14), 32, .1, .45);
        if (kind === 's4') thumpS(o(s1 - .1), 30, .08, .4);
        if (kind === 'rub') { murS(o(s1 - .12), .08, 700, .8, .25, x => Math.sin(Math.PI * x)); murS(o(s1 + .08), .1, 700, .8, .3, x => Math.sin(Math.PI * x)); murS(o(s2 + .08), .08, 700, .8, .22, x => Math.sin(Math.PI * x)); }
      },
    };
  }

  /* ---------- phonocardiogram shape (what the sound looks like, from the same timings) ---------- */
  function phono(sc, G, t) {
    const kind = lesionOf(sc); if (kind === 'none') return 0;
    let v = 0;
    for (let i = 0; i < G.V.length; i++) {
      const q = G.V[i], nx = G.V[i + 1]; if (q.t > t + .1) break; if (q.t + 1.6 < t) continue;
      const s1 = s1At(q), s2 = s2At(q), ns1 = nx ? s1At(nx) : s2 + .5, osc = (c, w, f) => g(t, c, w) * Math.sin(TAU * f * (t - c));
      let g1 = kind === 'ms' ? 1.5 : 1; if (q.amp) g1 *= q.amp;
      v += g1 * osc(s1 + .02, .018, 45) + (kind === 'as' ? .45 : .8) * osc(s2 + .01, .012, 60);
      if (kind === 'asd') v += .6 * osc(s2 + .055, .01, 60);
      const hatch = (a, b, env) => { if (t > a && t < b) { const x = (t - a) / (b - a); v += env(x) * Math.sin(TAU * 140 * t) * (.6 + .4 * Math.sin(TAU * 53 * t)); } };
      if (kind === 'as') hatch(s1 + .06, s2 - .04, x => .5 * Math.sin(Math.PI * x) ** 1.4);
      if (kind === 'mr') hatch(s1 + .01, s2, () => .3);
      if (kind === 'vsd') hatch(s1 + .01, s2, () => .45);
      if (kind === 'asd') hatch(s1 + .08, s1 + .08 + (s2 - s1) * .6, x => .15 * Math.sin(Math.PI * x));
      if (kind === 'ar') hatch(s2 + .005, s2 + (ns1 - s2) * .65, x => .3 * (1 - x));
      if (kind === 'pda') { hatch(s1 + .04, s2, x => .4 * (.3 + .7 * x)); hatch(s2, ns1 - .06, x => .4 * (1 - x)); }
      if (kind === 'ms') { v += .5 * osc(s2 + .08, .006, 120); hatch(s2 + .1, s2 + .1 + (ns1 - s2) * .55, x => .45 * ((1 - x) * .8 + .2)); if (sc.rhythm === 'sinus') hatch(ns1 - .17, ns1 - .01, x => .6 * x ** 1.5); }
      if (kind === 's3') v += .6 * osc(s2 + .15, .02, 30);
      if (kind === 's4') v += .5 * osc(s1 - .09, .018, 30);
      if (kind === 'rub') { hatch(s1 - .12, s1 - .04, x => .3 * Math.sin(Math.PI * x)); hatch(s1 + .08, s1 + .18, x => .35 * Math.sin(Math.PI * x)); hatch(s2 + .08, s2 + .16, x => .3 * Math.sin(Math.PI * x)); }
    }
    return v;
  }

  /* ---------- phase of the cycle at time t (for the caption) ---------- */
  function phase(sc, G, t) {
    if (sc.rhythm === 'vf') return ['VF', 'No organised depolarisation: thousands of wavelets, the ventricles quiver and pump nothing.'];
    if (sc.rhythm === 'asystole') return ['Asystole', 'No depolarisation at all.'];
    const q = [...G.V].reverse().find(v => v.t - (v.pr || .2) <= t) || G.V[0];
    if (!q) return ['', ''];
    const pT = q.pr ? q.t - q.pr : null;
    if (pT !== null && t < pT + .1) return ['P wave', 'The SA node fires and the impulse spreads across both atria (right first, left via Bachmann’s bundle): atrial depolarisation.'];
    if (t < q.t) return pT !== null ? ['PR segment', 'The impulse is held at the AV node (slow conduction) so the atria can finish emptying into the ventricles.'] : ['', ''];
    if (t < q.t + q.w) return ['QRS complex', q.src === 'vt' || q.src === 'escape' ? 'The impulse starts in the ventricle and spreads slowly through muscle, not the Purkinje network: a broad QRS.' : 'His bundle → bundle branches → Purkinje fibres. The septum depolarises first (left to right), then the walls from endocardium to epicardium, apex to base.'];
    if (t < q.t + q.qt - .16) return ['ST segment', 'Every ventricular cell is on its plateau (phase 2, Ca²⁺ in). No voltage difference between cells, so the trace sits on the baseline.' + (Object.keys(sc.st).length ? ' Here injured cells can’t hold their plateau → current of injury → ST shifted.' : '')];
    if (t < q.t + q.qt) return ['T wave', 'Ventricular repolarisation (phase 3, K⁺ out), starting at the epicardium where action potentials are shortest. S2: aortic and pulmonary valves close at the end of the T wave.'];
    return ['Diastole', 'Everything is at rest (phase 4). The AV valves open and the ventricles fill.'];
  }

  /* ---------- mount ---------- */
  function mount(host, sceneId = 'nsr', opts = {}) {
    let sc = SCENES[sceneId] || SCENES.nsr, G = Gen(sc), t = 0, last = performance.now(), speed = .25, playing = true, raf = 0, lead = 'II', soundOn = false;
    const audio = Audio_(); let scheduled = new Set();
    const IC = {
      play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" fill="currentColor"/></svg>',
      pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h4.5v16H6zM13.5 4H18v16h-4.5z" fill="currentColor"/></svg>',
      step: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5v14l10-7zM16.5 5H19v14h-2.5z" fill="currentColor"/></svg>',
      snd: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
      mute: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    };
    const groups = [...new Set(Object.values(SCENES).map(s => s.group))], ids = Object.keys(SCENES);
    const PH = [['P wave', 'P'], ['PR segment', 'PR'], ['QRS complex', 'QRS'], ['ST segment', 'ST'], ['T wave', 'T'], ['Diastole', 'Rest']];
    host.innerHTML = `
<div class="hs">
 <div class="hs-pickbar">
  <button type="button" class="hs-arrow" data-dir="-1" aria-label="Previous">‹</button>
  <label class="sr" for="hsSel">Choose what to show</label>
  <select id="hsSel" class="hs-sel">${groups.map(g => `<optgroup label="${g}">${ids.filter(id => SCENES[id].group === g).map(id => `<option value="${id}">${SCENES[id].name}</option>`).join('')}</optgroup>`).join('')}</select>
  <button type="button" class="hs-arrow" data-dir="1" aria-label="Next">›</button>
 </div>
 <div class="hs-stage">
  <div class="hs-left">${SVG}<div class="hs-legend"><span><i class="lg-rest"></i>Resting</span><span><i class="lg-front"></i>Impulse</span><span><i class="lg-dep"></i>Depolarised</span><span><i class="lg-inf"></i>Injured</span></div></div>
  <div class="hs-right">
   <div class="hs-bar" role="toolbar" aria-label="Playback">
    <button type="button" class="hs-ib hs-play" aria-label="Pause">${IC.pause}</button>
    <button type="button" class="hs-ib hs-step" aria-label="Next phase">${IC.step}<span>Next phase</span></button>
    <div class="hs-seg" role="group" aria-label="Speed">${[[.1, 'Slowest'], [.25, 'Slow'], [1, 'Real time']].map(([v, l]) => `<button type="button" data-sp="${v}">${l}</button>`).join('')}</div>
    <button type="button" class="hs-ib hs-snd" aria-pressed="false">${IC.mute}<span>Sound off</span></button>
   </div>
   <div class="hs-strip"><canvas class="hs-ecg" aria-label="Live ECG"></canvas><div class="hs-leadlab">Lead <select class="hs-lead" aria-label="ECG lead">${ORDER.map(l => `<option${l === 'II' ? ' selected' : ''}>${l}</option>`).join('')}</select></div><button type="button" class="hs-12" aria-pressed="false">12-lead</button></div>
   <div class="hs-strip ph"><canvas class="hs-ph" aria-label="Heart sounds trace"></canvas><div class="hs-leadlab">Heart sounds <span class="hs-meter" aria-hidden="true"><i></i></span></div></div>
   <ol class="hs-phases" aria-label="Phases of the cycle">${PH.map(([k, l]) => `<li><button type="button" data-ph="${k}">${l}</button></li>`).join('')}</ol>
   <div class="hs-phase" aria-live="polite"><b></b><span></span></div>
  </div>
 </div>
 <div class="hs-twelve" hidden><canvas></canvas></div>
 <div class="hs-about"><h2 class="hs-name"></h2><p class="hs-cap"></p><p class="hs-note"></p></div>
</div>`;
    const $ = s => host.querySelector(s);
    const cv = $('.hs-ecg'), cx = cv.getContext('2d'), pv = $('.hs-ph'), px = pv.getContext('2d');
    const svg = $('svg'), afront = svg.querySelector('.hs-afront'), vfront = svg.querySelector('.hs-vfront'), imp = svg.querySelector('.hs-impulses');
    const atria = svg.querySelectorAll('.hs-atria .hs-ch'), vents = svg.querySelectorAll('.hs-vents .hs-ch');
    const xb = svg.querySelector('.hs-xblock'), inf = svg.querySelector('.hs-infarct'), defect = svg.querySelector('.hs-defect');
    const conds = [...svg.querySelectorAll('.hs-cond')], nSA = svg.querySelector('#nSA'), nAV = svg.querySelector('#nAV');
    const path = id => svg.querySelector('#' + id);
    const WIN = 4; // seconds on the strip

    function size() {
      for (const c of [cv, pv]) { const r = c.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); c.width = r.width * d; c.height = r.height * d; c.getContext('2d').setTransform(d, 0, 0, d, 0, 0); }
    }
    function setScene(id) {
      sc = SCENES[id]; G = Gen(sc); t = 0; scheduled = new Set(); sweepClear(); shownPh = null;
      $('.hs-sel').value = id;
      $('.hs-name').textContent = sc.name; $('.hs-cap').textContent = sc.cap;
      inf.setAttribute('d', sc.infarct ? INFARCT[sc.infarct].d : '');
      defect.setAttribute('d', DEFECT[sc.lesion] || '');
      svg.classList.toggle('hs-mitral', sc.lesion === 'mitral'); svg.classList.toggle('hs-aortic', sc.lesion === 'aortic');
      const best = {inf: 'III', ant: 'V2', lat: 'aVL', rbbb: 'V1', lbbb: 'V6', pe: 'III'}[sc.infarct || Object.keys(sc.mod)[0]];
      lead = best || (sc.rhythm === 'af' ? 'V1' : 'II'); $('.hs-lead').value = lead;
      $('.hs-note').textContent = sc.group === 'Murmurs & heart sounds' ? 'Turn the sound on. Headphones help a lot: real heart sounds are very low-pitched, and phone speakers barely play them, so on a speaker you mostly hear the added harmonics. The sounds are modelled from the timing of each event, so they line up with the trace exactly.' : '';
      host.querySelectorAll('[data-ph]').forEach(b => b.disabled = ['vf', 'asystole'].includes(sc.rhythm) || (b.dataset.ph.startsWith('P') && !['sinus', 'mobitz1', 'mobitz2'].includes(sc.rhythm)));
      if (!$('.hs-twelve').hidden) twelve();
      if (opts.onScene) opts.onScene(id);
    }
    $('.hs-sel').onchange = e => setScene(e.target.value);
    host.querySelectorAll('.hs-arrow').forEach(b => b.onclick = () => { const i = ids.indexOf($('.hs-sel').value); setScene(ids[(i + +b.dataset.dir + ids.length) % ids.length]); });
    $('.hs-lead').onchange = e => { lead = e.target.value; sweepClear(); };
    const setPlay = p => { playing = p; const b = $('.hs-play'); b.innerHTML = p ? IC.pause : IC.play; b.setAttribute('aria-label', p ? 'Pause' : 'Play'); last = performance.now(); scheduled = new Set(); };
    $('.hs-play').onclick = () => setPlay(!playing);
    const setSpeed = v => { speed = v; host.querySelectorAll('[data-sp]').forEach(x => x.setAttribute('aria-pressed', +x.dataset.sp === v)); scheduled = new Set(); };
    host.querySelectorAll('[data-sp]').forEach(b => b.onclick = () => setSpeed(+b.dataset.sp));
    $('.hs-snd').onclick = () => {
      soundOn = !soundOn; audio.on = soundOn; const b = $('.hs-snd'); b.setAttribute('aria-pressed', soundOn);
      b.innerHTML = (soundOn ? IC.snd : IC.mute) + `<span>${soundOn ? 'Sound on' : 'Sound off'}</span>`;
      if (soundOn && !playing) setPlay(true);
      scheduled = new Set();
    };
    $('.hs-12').onclick = () => { const w = $('.hs-twelve'); w.hidden = !w.hidden; $('.hs-12').setAttribute('aria-pressed', !w.hidden); if (!w.hidden) twelve(); };
    // step: jump to the start of the next phase and hold there
    function bounds() {
      const out = [];
      for (const q of G.V) { if (q.pr) out.push([q.t - q.pr, 'P wave'], [q.t - q.pr + .1, 'PR segment']); out.push([q.t, 'QRS complex'], [q.t + q.w, 'ST segment'], [q.t + q.qt - .16, 'T wave'], [q.t + q.qt, 'Diastole']); }
      return out.sort((a, b) => a[0] - b[0]);
    }
    function jump(to) { G.more(to + 4); t = to + .002; setPlay(false); }
    $('.hs-step').onclick = () => { G.more(t + 4); const nx = bounds().find(([x]) => x > t + .005); if (nx) jump(nx[0]); };
    host.querySelectorAll('[data-ph]').forEach(b => b.onclick = () => { G.more(t + 4); const nx = bounds().find(([x, k]) => x > t + .005 && k === b.dataset.ph); if (nx) jump(nx[0]); });
    setSpeed(speed);

    /* ECG sweep */
    let sweepX = 0, lastT = 0;
    function grid(c, W, H, mv) {
      c.fillStyle = '#fff7f7'; c.fillRect(0, 0, W, H);
      const mm = W / (WIN * 25); // 25 mm/s
      c.lineWidth = .5; c.strokeStyle = '#f5c6c6';
      for (let x = 0; x < W; x += mm) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
      for (let y = H / 2 % mm; y < H; y += mm) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
      c.lineWidth = 1; c.strokeStyle = '#ea9a9a';
      for (let x = 0; x < W; x += mm * 5) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
      for (let y = H / 2 % (mm * 5); y < H; y += mm * 5) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
      return mm;
    }
    function sweepClear() { const r = cv.getBoundingClientRect(); grid(cx, r.width, r.height); const q = pv.getBoundingClientRect(); px.fillStyle = '#f7fbfa'; px.fillRect(0, 0, q.width, q.height); sweepX = 0; lastT = t; }
    function drawSweep() {
      const r = cv.getBoundingClientRect(), W = r.width, H = r.height, mm = W / (WIN * 25), y0 = H * .55;
      const q = pv.getBoundingClientRect(), PW = q.width, PH = q.height;
      const from = lastT, to = t; if (to <= from) return;
      const xA = (from % WIN) / WIN * W, xB = (to % WIN) / WIN * W;
      const segs = xB >= xA ? [[xA, xB, from]] : [[xA, W, from], [0, xB, to - (xB / W) * WIN]];
      for (const [a, b] of segs) {
        // erase ahead
        cx.save(); cx.beginPath(); cx.rect(a, 0, Math.min(W - a, b - a + 14), H); cx.clip(); grid(cx, W, H); cx.restore();
        px.fillStyle = '#f7fbfa'; px.fillRect(a, 0, Math.min(PW - a, b - a + 14), PH);
      }
      cx.strokeStyle = '#143a36'; cx.lineWidth = 1.8; cx.lineJoin = 'round'; cx.beginPath();
      px.strokeStyle = '#1b6e68'; px.lineWidth = 1.1; px.beginPath();
      const steps = Math.max(2, Math.ceil((to - from) * 500));
      let prevX = null;
      for (let i = 0; i <= steps; i++) {
        const tt = from + (to - from) * i / steps, x = (tt % WIN) / WIN * W;
        const y = y0 - ecg(sc, G, lead, tt) * mm * 10, py = PH / 2 - phono(sc, G, tt) * PH * .42;
        if (prevX === null || x < prevX) { cx.moveTo(x, y); px.moveTo(x, py); } else { cx.lineTo(x, y); px.lineTo(x, py); }
        prevX = x;
      }
      cx.stroke(); px.stroke();
      // labels for the waves (lead II-style scenes)
      lastT = to;
      const bx = (to % WIN) / WIN * W; cx.fillStyle = 'rgba(18,124,118,.18)'; cx.fillRect(bx, 0, 3, H);
    }

    /* 12-lead snapshot */
    function twelve() {
      const c = $('.hs-twelve canvas'), r = c.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
      c.width = r.width * d; c.height = r.height * d; const x = c.getContext('2d'); x.setTransform(d, 0, 0, d, 0, 0);
      const W = r.width, H = r.height, G2 = Gen(sc, 3); G2.more(12);
      const colW = W / 4, rowH = H / 3, mm = colW / (2.5 * 25);
      x.fillStyle = '#fff7f7'; x.fillRect(0, 0, W, H);
      x.lineWidth = .5; x.strokeStyle = '#f5c6c6'; for (let i = 0; i < W; i += mm) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, H); x.stroke(); } for (let i = 0; i < H; i += mm) { x.beginPath(); x.moveTo(0, i); x.lineTo(W, i); x.stroke(); }
      x.lineWidth = 1; x.strokeStyle = '#ea9a9a'; for (let i = 0; i < W; i += mm * 5) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, H); x.stroke(); } for (let i = 0; i < H; i += mm * 5) { x.beginPath(); x.moveTo(0, i); x.lineTo(W, i); x.stroke(); }
      ORDER.forEach((L, k) => {
        const col = Math.floor(k / 3) === 0 ? 0 : 0, cc = k % 4, rr = Math.floor(k / 4);
        const ox = cc * colW, oy = rr * rowH + rowH * .6, t0 = 1 + cc * 2.5;
        const st = (sc.st[L] || 0);
        x.strokeStyle = st > .05 ? '#c62828' : st < -.05 ? '#1565c0' : '#143a36'; x.lineWidth = 1.4; x.beginPath();
        for (let i = 0; i <= 250; i++) { const tt = t0 + 2.5 * i / 250, y = oy - ecg(sc, G2, L, tt) * mm * 10; i ? x.lineTo(ox + i / 250 * colW, y) : x.moveTo(ox, y); }
        x.stroke(); x.fillStyle = '#143a36'; x.font = '600 13px Fredoka, sans-serif'; x.fillText(L, ox + 6, rr * rowH + 16);
      });
    }

    /* animation of the heart */
    function wave(group, cxp, cyp, r, cls) {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', cxp); c.setAttribute('cy', cyp); c.setAttribute('r', Math.max(0, r)); c.setAttribute('class', cls); group.appendChild(c);
    }
    function dot(pathEl, frac) {
      const L = pathEl.getTotalLength(), p = pathEl.getPointAtLength(clamp(frac, 0, 1) * L);
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); c.setAttribute('cx', p.x); c.setAttribute('cy', p.y); c.setAttribute('r', 6); c.setAttribute('class', 'hs-dot'); imp.appendChild(c);
    }
    function paint() {
      afront.replaceChildren(); vfront.replaceChildren(); imp.replaceChildren();
      let aState = 0, vState = 0; // 0 rest, 1 depolarised
      let block = false, avGlow = 0, saGlow = 0;
      conds.forEach(c => c.classList.remove('lit'));
      // atria
      if (sc.rhythm === 'af') {
        const r = G.rnd; for (let i = 0; i < 7; i++) { const a = (t * 9 + i * 1.7) % 1; wave(afront, 110 + ((i * 53 + Math.floor(t * 9 + i * 1.7) * 37) % 290), 120 + ((i * 29 + Math.floor(t * 9 + i * 1.7) * 23) % 120), a * 40, 'hs-wv'); }
        aState = .5;
      } else if (sc.rhythm === 'flutter') {
        const ph = (t % .2) / .2, ang = ph * TAU, p = {x: 150 + 50 * Math.cos(ang), y: 190 + 45 * Math.sin(ang)};
        wave(afront, p.x, p.y, 26, 'hs-wv'); wave(afront, 150 + 50 * Math.cos(ang - .5), 190 + 45 * Math.sin(ang - .5), 18, 'hs-wv old');
        aState = .35;
      } else {
        for (const a of G.A) {
          const dt = t - a.t; if (dt < -.01 || dt > .6) continue;
          if (a.kind === 'P') {
            if (dt < .1) { saGlow = 1 - dt / .1; wave(afront, 208, 138, dt / .1 * 230, 'hs-wv'); aState = Math.max(aState, .6); }
            else if (dt < .35) aState = Math.max(aState, 1 - (dt - .1) / .5);
            if (dt > .09 && dt < .1 + .2) { if (a.blocked) block = true; else avGlow = 1; }
            if (dt < .1) { const f = dt / .1; dot(path('cBach'), f); dot(path('cInt'), f); }
          }
          if (a.kind === 'retro' && dt < .08) { wave(afront, 236, 250, dt / .08 * 200, 'hs-wv'); aState = .5; }
        }
      }
      // ventricles
      for (const q of G.V) {
        const dt = t - q.t; if (dt < -.25 || dt > q.qt + .2) continue;
        if (q.src === 'sa' || q.src === 'af' || q.src === 'fl') { if (dt < 0 && dt > -(q.pr || .12) + .1) avGlow = Math.max(avGlow, .7); }
        if (q.src === 'svt' && dt < .02 && dt > -.12) { avGlow = 1; const a = ((t % .12) / .12) * TAU; dot({getTotalLength: () => 1, getPointAtLength: () => ({x: 236 + 16 * Math.cos(a), y: 250 + 16 * Math.sin(a)})}, 0); }
        if (dt >= 0 && dt < q.w) {
          const f = dt / q.w;
          if (q.src === 'vt' || q.src === 'escape') { const o = q.src === 'vt' ? [372, 380] : [262, 330]; wave(vfront, o[0], o[1], f * 300, 'hs-wv'); }
          else {
            ['cHis', 'cRB', 'cLB'].forEach(id => dot(path(id), Math.min(1, f * (sc.mod.rbbb && id === 'cRB' ? .4 : sc.mod.lbbb && id === 'cLB' ? .4 : 2.2))));
            if (f > .3) dot(path('cPk'), (f - .3) / .7);
            wave(vfront, 262, 320, f * 270, 'hs-wv');
            if (sc.mod.rbbb && f > .6) wave(vfront, 160, 330, (f - .6) * 300, 'hs-wv');
            conds.forEach(c => { if (['cHis', 'cRB', 'cLB', 'cPk'].includes(c.id)) c.classList.add('lit'); });
          }
          vState = Math.max(vState, .6 + f * .4);
        } else if (dt >= q.w && dt < q.qt) vState = Math.max(vState, dt < q.qt - .18 ? 1 : (q.qt - dt) / .18);
      }
      if (sc.rhythm === 'vf') { for (let i = 0; i < 8; i++) { const a = (t * 6 + i * .37) % 1, k = Math.floor(t * 6 + i * .37); wave(vfront, 120 + ((i * 61 + k * 41) % 300), 280 + ((i * 37 + k * 29) % 180), a * 50, 'hs-wv'); } vState = .4; }
      atria.forEach(e => e.style.fill = mix(aState));
      vents.forEach(e => e.style.fill = mix(vState));
      // contraction (ventricles squeeze after the QRS; atria after the P)
      const last = [...G.V].reverse().find(v => v.t <= t);
      const sq = last && sc.rhythm !== 'vf' ? Math.sin(Math.PI * clamp((t - last.t - .04) / Math.max(.2, last.qt), 0, 1)) : 0;
      svg.querySelector('.hs-vents').style.transform = `scale(${1 - .045 * sq})`;
      const lastA = [...G.A].reverse().find(a => a.t <= t && a.kind === 'P');
      const sqa = lastA && sc.rhythm === 'sinus' || lastA && ['mobitz1', 'mobitz2', 'chb', 'vt'].includes(sc.rhythm) ? Math.sin(Math.PI * clamp((t - lastA.t - .06) / .14, 0, 1)) : 0;
      svg.querySelector('.hs-atria').style.transform = `scale(${1 - .04 * sqa})`;
      // valves: AV valves shut in systole (S1 → S2)
      const shut = last && t >= s1At(last) && t <= s2At(last) + .06 && sc.rhythm !== 'vf';
      svg.classList.toggle('hs-shut', !!shut);
      nSA.style.opacity = sc.rhythm === 'sinus' || ['mobitz1', 'mobitz2', 'chb', 'vt'].includes(sc.rhythm) ? .45 + .55 * saGlow : .25;
      nAV.style.opacity = .4 + .6 * avGlow; nAV.classList.toggle('hot', avGlow > .5);
      xb.style.opacity = block ? 1 : 0;
    }
    const mix = a => { // resting rose → amber when depolarised
      const r = [196, 70, 84], d = [255, 186, 74], k = clamp(a, 0, 1);
      return `rgb(${r.map((v, i) => Math.round(v + (d[i] - v) * k)).join(',')})`;
    };

    function scheduleSound() {
      if (!soundOn || !audio.ctx() || !playing) return;
      const ac = audio.ctx();
      for (let i = 0; i < G.V.length; i++) {
        const q = G.V[i]; const ahead = (q.t - t) / speed; // real seconds until this beat
        if (ahead < -.02 || ahead > .35 || scheduled.has(q.t)) continue;
        scheduled.add(q.t); audio.beat(sc, q, G.V[i + 1], ac.currentTime + ahead, speed);
      }
    }

    let shownPh = null; const meter = $('.hs-meter i');
    function frame(now) {
      const dt = Math.min(.1, (now - last) / 1000); last = now;
      if (playing) { t += dt * speed; G.more(t + 4); G.prune(t); }
      drawSweep(); paint(); scheduleSound();
      const [ph, tx] = phase(sc, G, t);
      if (ph !== shownPh) {
        shownPh = ph; host.querySelectorAll('[data-ph]').forEach(b => b.classList.toggle('on', b.dataset.ph === ph));
        if (playing && speed >= 1) { $('.hs-phase b').textContent = 'Real time'; $('.hs-phase span').textContent = 'Too fast to read along. Choose Slow, or tap Next phase to stop at each step.'; }
        else { $('.hs-phase b').textContent = ph; $('.hs-phase span').textContent = tx; }
      }
      const lv = soundOn ? Math.min(1, audio.level() * 6) : 0; meter.style.transform = `scaleX(${lv})`;
      raf = requestAnimationFrame(frame);
    }
    size(); setScene(sceneId in SCENES ? sceneId : 'nsr'); raf = requestAnimationFrame(frame);
    const onR = () => { size(); sweepClear(); if (!$('.hs-twelve').hidden) twelve(); };
    addEventListener('resize', onR);
    return {destroy() { cancelAnimationFrame(raf); removeEventListener('resize', onR); audio.on = false; const c = audio.ctx(); if (c) c.close(); }, setScene};
  }
  return {mount, SCENES};
})();
