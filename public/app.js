(() => {
  'use strict';

  const stage = document.getElementById('cinema-stage');
  const canvas = document.getElementById('cinema-canvas');
  const ctx = canvas ? canvas.getContext('2d', { alpha: false, desynchronized: true }) : null;
  const fallbackVideo = document.getElementById('hero-video');
  const runway = document.getElementById('top');
  const lowerThird = document.getElementById('lower-third-stage');
  const header = document.getElementById('site-header');
  const viewfinder = document.getElementById('viewfinder-frame');
  const reticle = document.getElementById('optical-reticle');
  const reticleRing = reticle ? reticle.querySelector('.reticle-ring') : null;
  const progressFill = document.getElementById('progress-fill');
  const progressHead = document.getElementById('progress-head');
  const scrubRail = document.getElementById('scrub-rail');
  const timecodeReadout = document.getElementById('timecode-readout');
  const frameReadout = document.getElementById('frame-readout');
  const scrollCue = document.getElementById('scroll-cue');
  const modeToggle = document.getElementById('playback-mode-toggle');
  const modeLabel = document.getElementById('playback-mode-label');
  const bpmBars = Array.from(document.querySelectorAll('#bpm-meter .bpm-bar'));
  const beats = Array.from(document.querySelectorAll('.story-beat'));
  const dots = Array.from(document.querySelectorAll('.beat-dot'));
  const sheenSurfaces = Array.from(document.querySelectorAll('.sheen-surface'));
  const laClockEl = document.getElementById('la-live-clock');
  const doorsStatusEl = document.getElementById('doors-status');

  // Concierge modal
  const modal = document.getElementById('concierge-modal');
  const modalContext = document.getElementById('modal-context');
  const modalEmailLink = document.getElementById('modal-email-link');
  const modalCloseBtn = document.getElementById('modal-close-btn');
  const headerReserveBtn = document.getElementById('header-reserve-btn');

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const BPM = 126;
  const BEAT_HZ = BPM / 60; // 2.1 beats per second

  // Cached layout geometry (updated ONLY on resize — zero layout reads inside RAF)
  const layout = {
    vw: window.innerWidth,
    vh: window.innerHeight,
    dpr: Math.min(window.devicePixelRatio || 1, 2),
    runwayRange: Math.max(window.innerHeight * 2.8, 1),
    railLeft: 0,
    railWidth: window.innerWidth,
  };

  // Landmarks in normalized image space (0..1) from plate measurement
  let landmarks = {
    leftEye: { x: 0.454, y: 0.362 },
    rightEye: { x: 0.524, y: 0.360 },
    neon: { x: 0.107, y: 0.381 },
    disco: { x: 0.356, y: 0.145 },
    sconce: { x: 0.913, y: 0.365 },
  };

  // Loaded GPU-ready ImageBitmaps (or HTMLImageElements)
  const media = {
    mode: 'plates',
    duration: 15.0,
    fps: 24,
    plates: [], // [{ bitmap, at }]
    ready: false,
    posterBitmap: null,
  };

  // Unified simulation state (100% driven by requestAnimationFrame timestamp)
  const state = {
    startTime: 0,
    prevTime: 0,
    scrollTarget: 0,
    progress: 0,
    continuousMode: false,
    loopTime: 0,
    isScrubbingRail: false,
    // Pointer / Touch parity state
    pointerActive: false,
    isTouching: false,
    pointerClientX: window.innerWidth * 0.5,
    pointerClientY: window.innerHeight * 0.38,
    pointerNormX: 0,
    pointerNormY: 0,
    smoothPointerX: 0,
    smoothPointerY: 0,
    smoothClientX: window.innerWidth * 0.5,
    smoothClientY: window.innerHeight * 0.38,
    pointerEnergy: 0,
    pointerVelocity: 0,
    lastPointerEventTime: 0,
    // Smoothed camera & ignition
    ignition: 0,
    peakFlash: 0,
    prevIgnitionRaw: 0,
    // Cached DOM values to avoid unnecessary writes
    activeBeat: 0,
    lastTimecode: '',
    lastFrameText: '',
    lastScrollCue: '',
    lastPastRunway: null,
    lastSolidHeader: null,
    lastClockSecond: -1,
    hasUserScrolled: false,
    hasUserInteracted: false,
  };

  // Procedural living micro-elements (all updated purely by timestamp / dt)
  const DUST_COUNT = 54;
  const dustParticles = Array.from({ length: DUST_COUNT }, (_, i) => {
    const seed = (i + 1) * 1.6180339;
    const fract = (v) => v - Math.floor(v);
    return {
      x: fract(Math.sin(seed * 12.9898) * 43758.5453),
      y: fract(Math.sin(seed * 78.233) * 43758.5453),
      r: 0.9 + fract(Math.sin(seed * 45.164) * 19234.12) * 2.8,
      speedY: 0.012 + fract(Math.sin(seed * 93.719) * 12741.8) * 0.028,
      driftPhase: fract(seed * 3.17) * Math.PI * 2,
      driftAmp: 0.008 + fract(seed * 7.31) * 0.022,
      depth: 0.4 + fract(seed * 5.91) * 1.35,
      warmth: fract(seed * 11.47), // 0 = gold, 1 = crimson ember
      twinkleSpeed: 1.4 + fract(seed * 17.2) * 3.2,
    };
  });

  const DISCO_COUNT = 26;
  const discoSparks = Array.from({ length: DISCO_COUNT }, (_, i) => {
    const t = i / DISCO_COUNT;
    return {
      angle: t * Math.PI * 2,
      radiusX: 0.05 + ((i * 37) % 100) / 100 * 0.34,
      radiusY: 0.03 + ((i * 53) % 100) / 100 * 0.16,
      speed: 0.22 + ((i * 19) % 10) * 0.035,
      size: 1.2 + ((i * 29) % 10) * 0.24,
      phase: i * 1.37,
    };
  });

  const EMBER_COUNT = 30;
  const laserEmbers = Array.from({ length: EMBER_COUNT }, (_, i) => ({
    beam: i % 2, // 0 = left eye beam, 1 = right eye beam
    t: (i / EMBER_COUNT),
    speed: 0.55 + ((i * 23) % 10) * 0.09,
    spread: (((i * 41) % 20) / 10 - 1) * 0.028,
    size: 1.0 + ((i * 17) % 10) * 0.22,
  }));

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function damp(curr, target, lambda, dt) {
    return curr + (target - curr) * (1 - Math.exp(-lambda * dt));
  }

  function formatTimecode(seconds) {
    const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const mins = Math.floor(safe / 60);
    const secs = Math.floor(safe % 60);
    const tenths = Math.floor((safe - Math.floor(safe)) * 10);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  }

  function measureLayout() {
    layout.vw = window.innerWidth;
    layout.vh = window.innerHeight;
    layout.dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas) {
      const targetW = Math.max(1, Math.round(layout.vw * layout.dpr));
      const targetH = Math.max(1, Math.round(layout.vh * layout.dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    }
    if (runway) {
      layout.runwayRange = Math.max(runway.offsetHeight - layout.vh, 1);
    }
    if (scrubRail) {
      const rect = scrubRail.getBoundingClientRect();
      layout.railLeft = rect.left;
      layout.railWidth = Math.max(rect.width, 1);
    }
  }

  // Decode an image URL into a GPU-friendly ImageBitmap (fallback to HTMLImageElement)
  async function loadBitmap(url) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      if (typeof createImageBitmap === 'function') {
        return await createImageBitmap(blob);
      }
      return await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = URL.createObjectURL(blob);
      });
    } catch {
      return null;
    }
  }

  async function initMedia() {
    // Load poster immediately so frame 0 paints in < 30ms
    loadBitmap('/videos/club-poster.jpg').then((bmp) => {
      if (bmp) media.posterBitmap = bmp;
    });

    try {
      const res = await fetch('/videos/scrub-manifest.json');
      if (!res.ok) throw new Error('Manifest unavailable');
      const manifest = await res.json();
      media.mode = manifest.mode || 'plates';
      media.duration = Number(manifest.duration) || 15.0;
      media.fps = Number(manifest.fps) || 24;
      if (manifest.landmarks) {
        landmarks = { ...landmarks, ...manifest.landmarks };
      }

      const entries = Array.isArray(manifest.plates) ? manifest.plates : [];
      const loaded = await Promise.all(
        entries.map(async (entry) => ({
          at: Number(entry.at) || 0,
          bitmap: await loadBitmap(entry.src),
        }))
      );
      media.plates = loaded.filter((p) => p.bitmap !== null);
      media.ready = media.plates.length > 0;
    } catch {
      media.ready = false;
      if (stage) stage.classList.add('use-video-fallback');
    }
  }

  // Compute object-fit: cover projection rectangle + 3D parallax + dolly zoom
  // Returns { drawX, drawY, drawW, drawH } in CSS pixels, plus a helper to project normalized (0..1) image coords to screen coords
  function computeImageProjection(imgW, imgH, zoom, panX, panY) {
    const vw = layout.vw;
    const vh = layout.vh;
    const imgAspect = imgW / imgH;
    const viewAspect = vw / vh;

    let baseW;
    let baseH;
    if (viewAspect > imgAspect) {
      baseW = vw;
      baseH = vw / imgAspect;
    } else {
      baseH = vh;
      baseW = vh * imgAspect;
    }

    // Apply dolly zoom + 7.5% overscan and clamp pan strictly inside edges so neon sign stays framed and no black border ever shows
    const scale = zoom * 1.075;
    const drawW = baseW * scale;
    const drawH = baseH * scale;

    const minX = vw - drawW;
    const maxX = 0;
    const minY = vh - drawH;
    const maxY = 0;

    // Keep Hills/EYES neon sign visible on 16:10 laptops while staying centered on 16:9 and portrait phones
    const anchorX = viewAspect >= 1.25 && viewAspect < 1.72 ? 0.34 : 0.5;
    // Anchor Y at 0.28 so face & horizontal anamorphic eye flare stay cleanly in upper/center two-thirds
    const drawX = clamp((vw - drawW) * anchorX + panX, minX, maxX);
    const drawY = clamp((vh - drawH) * 0.28 + panY, minY, maxY);

    return {
      drawX,
      drawY,
      drawW,
      drawH,
      toScreen(nx, ny) {
        return {
          x: drawX + nx * drawW,
          y: drawY + ny * drawH,
        };
      },
    };
  }

  function resolveBeatIndex(p) {
    if (p < 0.17) return 0;
    if (p < 0.46) return 1;
    if (p < 0.76) return 2;
    return 3;
  }

  function updateCardSheen(clientX, clientY, active) {
    if (!sheenSurfaces.length) return;
    for (let i = 0; i < sheenSurfaces.length; i++) {
      const el = sheenSurfaces[i];
      if (!active) {
        el.style.setProperty('--sheen-o', '0');
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left - 120 &&
        clientX <= rect.right + 120 &&
        clientY >= rect.top - 120 &&
        clientY <= rect.bottom + 120
      ) {
        el.style.setProperty('--mx', `${(clientX - rect.left).toFixed(1)}px`);
        el.style.setProperty('--my', `${(clientY - rect.top).toFixed(1)}px`);
        el.style.setProperty('--sheen-o', '1');
      } else {
        el.style.setProperty('--sheen-o', '0');
      }
    }
  }

  function updateLiveLosAngelesClock(timestamp) {
    const sec = Math.floor(timestamp / 1000);
    if (sec === state.lastClockSecond) return;
    state.lastClockSecond = sec;

    try {
      const now = new Date();
      const timeStr = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(now);
      if (laClockEl) laClockEl.textContent = `${timeStr} PST`;

      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles',
        weekday: 'short',
        hour: 'numeric',
        hour12: false,
      }).formatToParts(now);
      const day = parts.find((p) => p.type === 'weekday')?.value || '';
      const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0);
      const clubNight = ['Thu', 'Fri', 'Sat', 'Sun'].includes(day);
      const isOpen = (clubNight && hour >= 22) || (['Fri', 'Sat', 'Sun', 'Mon'].includes(day) && hour < 4);
      if (doorsStatusEl) {
        doorsStatusEl.textContent = isOpen
          ? 'SANCTUARY OPEN · UNTIL 04:00'
          : clubNight
            ? 'DOORS 22:00 TONIGHT'
            : 'NEXT DOORS · THU 22:00';
      }
    } catch {
      // Ignore environments without Intl timezone data
    }
  }

  // Draw the entire 60fps cinematic scene onto canvas
  function renderCinemaCanvas(elapsed, dt, progress) {
    if (!ctx || !canvas) return;

    const vw = layout.vw;
    const vh = layout.vh;
    const dpr = layout.dpr;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Clear obsidian void
    ctx.fillStyle = '#060505';
    ctx.fillRect(0, 0, vw, vh);

    // 126 BPM nocturnal heartbeat (derived strictly from RAF timestamp)
    const beatPhase = elapsed * BEAT_HZ;
    const beatPulse = Math.pow(0.5 + 0.5 * Math.sin(beatPhase * Math.PI * 2 - Math.PI * 0.5), 4);
    const halfBeatWave = 0.5 + 0.5 * Math.sin(beatPhase * Math.PI);

    // First-second immediate cinema entrance wake-up (makes effect big & unmistakable in < 1.0s!)
    const introTurn = smoothstep(0.08, 0.82, elapsed); // 0 -> 1 in first 0.82s
    const introSweep = smoothstep(0.18, 0.52, elapsed) * (1 - smoothstep(0.85, 1.9, elapsed));
    const introIdleBlend = state.hasUserScrolled || state.continuousMode ? 0 : 1;

    // Gentle organic idle breathing (runs continuously off RAF timestamp)
    const breathX = prefersReducedMotion ? 0 : Math.sin(elapsed * 0.62) * 7.5;
    const breathY = prefersReducedMotion ? 0 : Math.cos(elapsed * 0.48) * 4.5;

    // Big, unmistakable cursor + phone finger-drag 3D optical parallax (bounded so neon sign stays framed)
    const parallaxStrength = prefersReducedMotion ? 0 : 1;
    const maxPanX = Math.min(vw * 0.032, 34) * parallaxStrength;
    const maxPanY = Math.min(vh * 0.025, 24) * parallaxStrength;
    const panX = -state.smoothPointerX * maxPanX + breathX;
    const panY = -state.smoothPointerY * maxPanY + breathY;

    // Continuous smooth dolly push-in across scroll + first-second cinema settle + pointer pull-in
    const introDolly = (1 - smoothstep(0, 1.15, elapsed)) * 0.065;
    const dollyZoom = 1.0 + introDolly + progress * 0.15 + state.pointerEnergy * 0.036;

    // Determine active plate pair & blend factor
    let baseBmp = media.posterBitmap;
    let nextBmp = null;
    let blendAlpha = 0;
    let effectiveP = progress;

    if (media.ready && media.plates.length > 0) {
      const plates = media.plates;
      if (media.mode === 'sequence') {
        const exact = progress * (plates.length - 1);
        const idx0 = clamp(Math.floor(exact), 0, plates.length - 1);
        const idx1 = clamp(idx0 + 1, 0, plates.length - 1);
        baseBmp = plates[idx0].bitmap;
        nextBmp = idx1 !== idx0 ? plates[idx1].bitmap : null;
        blendAlpha = exact - idx0;
      } else {
        // First-second immediate dramatic reveal + BIG cursor/finger interactive laser surge:
        // Within 0.85s of opening, smoothly turns into front gaze with unmistakable glowing laser preview;
        // dragging a finger or moving the cursor surges straight into blazing full-power lasers!
        const introBaseP = introIdleBlend * (introTurn * 0.25 + beatPulse * 0.025);
        const pointerSurge = introIdleBlend * state.pointerEnergy * 0.34;
        effectiveP = clamp(Math.max(progress, introBaseP + pointerSurge), 0, 1);

        let idx0 = 0;
        for (let i = 0; i < plates.length - 1; i++) {
          if (effectiveP >= plates[i].at) idx0 = i;
        }
        const idx1 = Math.min(idx0 + 1, plates.length - 1);
        baseBmp = plates[idx0].bitmap;
        if (idx1 !== idx0) {
          const span = Math.max(plates[idx1].at - plates[idx0].at, 0.001);
          const rawT = clamp((effectiveP - plates[idx0].at) / span, 0, 1);
          blendAlpha = smoothstep(0, 1, rawT);
          nextBmp = plates[idx1].bitmap;
        }
      }
    }

    const imgW = baseBmp ? baseBmp.width : 1600;
    const imgH = baseBmp ? baseBmp.height : 900;
    const proj = computeImageProjection(imgW, imgH, dollyZoom, panX, panY);

    // 1. Draw base & blended cinema plates (full-resolution 60fps GPU blit)
    if (baseBmp) {
      ctx.globalAlpha = 1;
      ctx.drawImage(baseBmp, proj.drawX, proj.drawY, proj.drawW, proj.drawH);
    }
    if (nextBmp && blendAlpha > 0.002) {
      ctx.globalAlpha = blendAlpha;
      ctx.drawImage(nextBmp, proj.drawX, proj.drawY, proj.drawW, proj.drawH);
      ctx.globalAlpha = 1;
    }

    // Project key scene landmarks into live screen space
    const leftEye = proj.toScreen(landmarks.leftEye.x, landmarks.leftEye.y);
    const rightEye = proj.toScreen(landmarks.rightEye.x, landmarks.rightEye.y);
    const eyeMidX = (leftEye.x + rightEye.x) * 0.5;
    const eyeMidY = (leftEye.y + rightEye.y) * 0.5;
    const neonPt = proj.toScreen(landmarks.neon.x, landmarks.neon.y);
    const discoPt = proj.toScreen(landmarks.disco.x, landmarks.disco.y);
    const sconcePt = proj.toScreen(landmarks.sconce.x, landmarks.sconce.y);

    // Gate eye-locked optics strictly once turned front-facing (effectiveP >= 0.14) so pupils align pixel-perfectly
    const frontFacing = smoothstep(0.12, 0.22, effectiveP);
    const scrollIgnition = smoothstep(0.16, 0.30, effectiveP);
    const climaxBoost = smoothstep(0.30, 0.62, effectiveP) * 0.42;
    const pointerIgnitionBoost = state.pointerEnergy * (0.48 + scrollIgnition * 0.28);
    const ignitionTarget = clamp(
      frontFacing * (scrollIgnition * 0.98 + climaxBoost + pointerIgnitionBoost * 0.65),
      0,
      1.4
    );
    state.ignition = damp(state.ignition, ignitionTarget, 9.5, dt);

    // Trigger dramatic crimson optical shockwave on initial ignition crossing
    if (scrollIgnition > 0.42 && state.prevIgnitionRaw <= 0.42) {
      state.peakFlash = 1.0;
    }
    state.prevIgnitionRaw = scrollIgnition;
    state.peakFlash = damp(state.peakFlash, 0, 5.2, dt);

    // ========================================================================
    // 2. RICH ATMOSPHERIC LIGHTING RIG (Additive 'screen' / 'lighter' blending)
    // ========================================================================
    ctx.save();
    ctx.globalCompositeOperation = 'screen';

    // 2A. Sweeping overhead volumetric club spotlight cones (always moving at 60fps!)
    const pointerLightSteer = state.smoothPointerX * 0.22;
    const beams = [
      {
        originX: vw * 0.18 + panX * 0.5,
        originY: -vh * 0.08,
        angle: 0.48 + Math.sin(elapsed * 0.52) * 0.16 + pointerLightSteer,
        spread: 0.21,
        len: vh * 1.15,
        color: `rgba(218, 166, 98, ${(0.09 + beatPulse * 0.055 + state.pointerEnergy * 0.04).toFixed(3)})`,
      },
      {
        originX: vw * 0.78 + panX * 0.45,
        originY: -vh * 0.08,
        angle: -0.44 + Math.cos(elapsed * 0.43 + 1.2) * 0.15 + pointerLightSteer * 0.8,
        spread: 0.19,
        len: vh * 1.12,
        color: `rgba(226, 236, 255, ${(0.075 + halfBeatWave * 0.045).toFixed(3)})`,
      },
      {
        originX: discoPt.x,
        originY: discoPt.y,
        angle: 0.15 + Math.sin(elapsed * 0.78 + 2.4) * 0.34 - pointerLightSteer * 0.9,
        spread: 0.14,
        len: vh * 0.95,
        color: `rgba(255, 86, 56, ${(0.05 + state.ignition * 0.09 + beatPulse * 0.04).toFixed(3)})`,
      },
    ];

    for (let i = 0; i < beams.length; i++) {
      const b = beams[i];
      const x1 = b.originX + Math.sin(b.angle - b.spread) * b.len;
      const y1 = b.originY + Math.cos(b.angle - b.spread) * b.len;
      const x2 = b.originX + Math.sin(b.angle + b.spread) * b.len;
      const y2 = b.originY + Math.cos(b.angle + b.spread) * b.len;
      const grad = ctx.createLinearGradient(
        b.originX,
        b.originY,
        b.originX + Math.sin(b.angle) * b.len,
        b.originY + Math.cos(b.angle) * b.len
      );
      grad.addColorStop(0, b.color);
      grad.addColorStop(0.6, b.color.replace(/[\d.]+\)$/, '0.025)'));
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(b.originX, b.originY);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.closePath();
      ctx.fill();
    }

    // 2B. Interactive Cursor / Finger Volumetric Spotlight Bloom
    if (state.pointerEnergy > 0.015) {
      const spotR = Math.max(vw, vh) * (0.28 + state.pointerEnergy * 0.14);
      const spotGrad = ctx.createRadialGradient(
        state.smoothClientX,
        state.smoothClientY,
        0,
        state.smoothClientX,
        state.smoothClientY,
        spotR
      );
      const crimsonMix = clamp(state.ignition * 0.65, 0, 1);
      const coreAlpha = (0.14 + crimsonMix * 0.1) * state.pointerEnergy;
      spotGrad.addColorStop(0, `rgba(255, ${Math.round(186 - crimsonMix * 110)}, ${Math.round(118 - crimsonMix * 80)}, ${coreAlpha.toFixed(3)})`);
      spotGrad.addColorStop(0.42, `rgba(227, 42, 31, ${(0.075 * state.pointerEnergy).toFixed(3)})`);
      spotGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = spotGrad;
      ctx.fillRect(0, 0, vw, vh);
    }

    // 2C. Organic "Hills / EYES" Neon Sign Transformer Pulse (left wall)
    const neonBuzz =
      0.86 +
      0.08 * Math.sin(elapsed * 3.7) +
      0.06 * Math.sin(elapsed * 29.0) * Math.max(0, Math.sin(elapsed * 1.9));
    const neonR = proj.drawW * 0.16;
    const neonGrad = ctx.createRadialGradient(neonPt.x, neonPt.y, 0, neonPt.x, neonPt.y, neonR);
    neonGrad.addColorStop(0, `rgba(255, 78, 48, ${(0.18 * neonBuzz).toFixed(3)})`);
    neonGrad.addColorStop(0.5, `rgba(224, 42, 28, ${(0.07 * neonBuzz).toFixed(3)})`);
    neonGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neonGrad;
    ctx.fillRect(neonPt.x - neonR, neonPt.y - neonR, neonR * 2, neonR * 2);

    // 2D. Warm Vintage Tungsten Wall Sconce Glow (right wall)
    const sconcePulse = 0.88 + 0.12 * Math.sin(elapsed * 2.1 + 0.8);
    const sconceR = proj.drawW * 0.18;
    const sconceGrad = ctx.createRadialGradient(sconcePt.x, sconcePt.y, 0, sconcePt.x, sconcePt.y, sconceR);
    sconceGrad.addColorStop(0, `rgba(255, 194, 112, ${(0.18 * sconcePulse).toFixed(3)})`);
    sconceGrad.addColorStop(0.55, `rgba(218, 142, 62, ${(0.06 * sconcePulse).toFixed(3)})`);
    sconceGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sconceGrad;
    ctx.fillRect(sconcePt.x - sconceR, sconcePt.y - sconceR, sconceR * 2, sconceR * 2);

    // 2E. Spinning Mirror Disco Ball Faceted Caustic Glints
    for (let i = 0; i < discoSparks.length; i++) {
      const sp = discoSparks[i];
      const theta = sp.angle + elapsed * sp.speed + state.smoothPointerX * 0.35;
      const sx = discoPt.x + Math.cos(theta) * vw * sp.radiusX;
      const sy = discoPt.y + Math.sin(theta) * vh * sp.radiusY * 0.65 + Math.abs(Math.sin(theta * 0.5)) * vh * 0.08;
      const glint = Math.pow(0.5 + 0.5 * Math.sin(elapsed * 3.4 + sp.phase + beatPulse * 1.6), 5);
      if (glint < 0.08) continue;

      const r = sp.size * (1.2 + glint * 2.4);
      ctx.fillStyle = `rgba(255, 244, 224, ${(glint * 0.62).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, r * 0.55, 0, Math.PI * 2);
      ctx.fill();

      // Tiny 4-point star flare on brightest glints
      if (glint > 0.55) {
        ctx.strokeStyle = `rgba(255, 232, 198, ${(glint * 0.42).toFixed(3)})`;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(sx - r * 2.4, sy);
        ctx.lineTo(sx + r * 2.4, sy);
        ctx.moveTo(sx, sy - r * 2.4);
        ctx.lineTo(sx, sy + r * 2.4);
        ctx.stroke();
      }
    }

    // 2F. Drifting Volumetric Haze Ribbons (foreground parallax depth)
    for (let h = 0; h < 2; h++) {
      const dir = h === 0 ? 1 : -1;
      const hx =
        ((elapsed * (16 + h * 9) * dir + state.smoothPointerX * (48 + h * 34)) % (vw * 1.4)) +
        (dir < 0 ? vw * 1.1 : -vw * 0.2);
      const hy = vh * (0.58 + h * 0.14) - state.smoothPointerY * 18;
      const hr = vw * (0.42 + h * 0.12);
      const hazeGrad = ctx.createRadialGradient(hx, hy, 0, hx, hy, hr);
      const hazeRed = clamp(state.ignition * 0.7, 0, 1);
      hazeGrad.addColorStop(
        0,
        `rgba(${Math.round(165 + hazeRed * 85)}, ${Math.round(125 - hazeRed * 62)}, ${Math.round(115 - hazeRed * 75)}, ${(0.065 + hazeRed * 0.045).toFixed(3)})`
      );
      hazeGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = hazeGrad;
      ctx.fillRect(0, 0, vw, vh);
    }

    // ========================================================================
    // 3. BIG, LIVING CRIMSON LASER-EYE IGNITION & ANAMORPHIC OPTICAL FLARE
    // ========================================================================
    const ig = state.ignition;
    const beamDeflectX = state.smoothPointerX * vw * 0.11;
    const beamDeflectY = state.smoothPointerY * vh * 0.05;

    if (ig > 0.02 || introSweep > 0.01) {
      const livePulse = 0.88 + 0.12 * beatPulse + 0.06 * Math.sin(elapsed * 23.0);
      const intensity = clamp(ig * livePulse, 0, 1.35);

      // 3A. Twin interactive volumetric crimson-orange laser cones shooting diagonally down
      if (intensity > 0.12) {
        const beamAlpha = smoothstep(0.12, 0.55, intensity) * 0.58;
        const coneTargets = [
          {
            eye: leftEye,
            tx: -vw * 0.08 + beamDeflectX,
            ty: vh * 0.96 + beamDeflectY,
            spreadNear: 5,
            spreadFar: vw * (0.075 + climaxBoost * 0.11),
          },
          {
            eye: rightEye,
            tx: vw * 1.08 + beamDeflectX,
            ty: vh * 0.98 + beamDeflectY,
            spreadNear: 5,
            spreadFar: vw * (0.075 + climaxBoost * 0.11),
          },
        ];

        for (let b = 0; b < coneTargets.length; b++) {
          const c = coneTargets[b];
          const dx = c.tx - c.eye.x;
          const dy = c.ty - c.eye.y;
          const len = Math.hypot(dx, dy) || 1;
          const nx = -dy / len;
          const ny = dx / len;

          // Multi-layer concentric feathered volumetric sheath (eliminates hard polygon edges)
          const layers = [
            { mult: 1.35, alpha: 0.14, mid: '220, 26, 18' },
            { mult: 0.82, alpha: 0.24, mid: '245, 52, 26' },
            { mult: 0.42, alpha: 0.42, mid: '255, 112, 58' },
          ];
          for (let l = 0; l < layers.length; l++) {
            const ly = layers[l];
            const sNear = c.spreadNear * ly.mult;
            const sFar = c.spreadFar * ly.mult;
            const g = ctx.createLinearGradient(c.eye.x, c.eye.y, c.tx, c.ty);
            g.addColorStop(0, `rgba(255, 224, 198, ${(beamAlpha * ly.alpha * 1.45).toFixed(3)})`);
            g.addColorStop(0.24, `rgba(${ly.mid}, ${(beamAlpha * ly.alpha).toFixed(3)})`);
            g.addColorStop(0.75, `rgba(${ly.mid}, ${(beamAlpha * ly.alpha * 0.32).toFixed(3)})`);
            g.addColorStop(1, 'rgba(180, 12, 12, 0)');

            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.moveTo(c.eye.x + nx * sNear, c.eye.y + ny * sNear);
            ctx.lineTo(c.tx + nx * sFar, c.ty + ny * sFar);
            ctx.lineTo(c.tx - nx * sFar, c.ty - ny * sFar);
            ctx.lineTo(c.eye.x - nx * sNear, c.eye.y - ny * sNear);
            ctx.closePath();
            ctx.fill();
          }

          // Hot white-orange core filament
          const coreGrad = ctx.createLinearGradient(c.eye.x, c.eye.y, c.tx, c.ty);
          coreGrad.addColorStop(0, `rgba(255, 255, 248, ${(beamAlpha * 1.05).toFixed(3)})`);
          coreGrad.addColorStop(0.32, `rgba(255, 138, 76, ${(beamAlpha * 0.52).toFixed(3)})`);
          coreGrad.addColorStop(1, 'rgba(255, 40, 20, 0)');
          ctx.strokeStyle = coreGrad;
          ctx.lineCap = 'round';
          ctx.lineWidth = 2.4 + intensity * 2.8;
          ctx.beginPath();
          ctx.moveTo(c.eye.x, c.eye.y);
          ctx.lineTo(c.tx, c.ty);
          ctx.stroke();
        }

        // Animated glowing plasma embers streaking along the twin laser beams
        for (let e = 0; e < laserEmbers.length; e++) {
          const em = laserEmbers[e];
          em.t = (em.t + dt * em.speed * (0.7 + intensity * 0.5)) % 1;
          const cone = coneTargets[em.beam];
          const px = cone.eye.x + (cone.tx - cone.eye.x) * em.t + em.spread * vw * em.t;
          const py = cone.eye.y + (cone.ty - cone.eye.y) * em.t + Math.sin(elapsed * 8 + e) * 6 * em.t;
          const alpha = Math.sin(em.t * Math.PI) * beamAlpha * 1.35;
          if (alpha > 0.02) {
            ctx.fillStyle = `rgba(255, ${Math.round(160 + (1 - em.t) * 90)}, 110, ${clamp(alpha, 0, 0.9).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(px, py, em.size * (0.7 + em.t * 1.1), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // 3B. Eye-core white-hot + crimson radial blooms (locked to both eyes)
      const eyeGlowAlpha = clamp(intensity * 0.72, 0, 0.92);
      const eyeR = proj.drawW * (0.048 + intensity * 0.04);
      const eyes = [leftEye, rightEye];
      for (let i = 0; i < eyes.length; i++) {
        const pt = eyes[i];
        const g = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, eyeR);
        g.addColorStop(0, `rgba(255, 255, 245, ${eyeGlowAlpha.toFixed(3)})`);
        g.addColorStop(0.22, `rgba(255, 92, 48, ${(eyeGlowAlpha * 0.78).toFixed(3)})`);
        g.addColorStop(0.58, `rgba(220, 24, 18, ${(eyeGlowAlpha * 0.28).toFixed(3)})`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(pt.x - eyeR, pt.y - eyeR, eyeR * 2, eyeR * 2);
      }

      // 3C. Razor-sharp full-width 35mm horizontal crimson anamorphic lens flare
      const flareStrength = clamp(Math.max(intensity, introSweep * 0.85) + state.peakFlash * 0.65, 0, 1.4);
      if (flareStrength > 0.04) {
        const flareW = vw * (0.68 + flareStrength * 0.42);
        const flareX = eyeMidX + state.smoothPointerX * 22;
        const flareY = eyeMidY;
        const flareGrad = ctx.createLinearGradient(flareX - flareW * 0.5, flareY, flareX + flareW * 0.5, flareY);
        flareGrad.addColorStop(0, 'rgba(255, 36, 24, 0)');
        flareGrad.addColorStop(0.24, `rgba(235, 38, 24, ${(0.28 * flareStrength).toFixed(3)})`);
        flareGrad.addColorStop(0.46, `rgba(255, 130, 88, ${(0.68 * flareStrength).toFixed(3)})`);
        flareGrad.addColorStop(0.5, `rgba(255, 250, 240, ${(0.88 * flareStrength).toFixed(3)})`);
        flareGrad.addColorStop(0.54, `rgba(255, 130, 88, ${(0.68 * flareStrength).toFixed(3)})`);
        flareGrad.addColorStop(0.76, `rgba(235, 38, 24, ${(0.28 * flareStrength).toFixed(3)})`);
        flareGrad.addColorStop(1, 'rgba(255, 36, 24, 0)');

        // Soft bloom streak
        ctx.fillStyle = flareGrad;
        ctx.fillRect(flareX - flareW * 0.5, flareY - (5 + flareStrength * 8), flareW, 10 + flareStrength * 16);

        // Razor-sharp core line
        ctx.fillStyle = flareGrad;
        ctx.fillRect(flareX - flareW * 0.5, flareY - 1.2, flareW, 2.4);
      }

      // 3D. Brief optical shockwave ring on ignition crossing
      if (state.peakFlash > 0.02) {
        const shockR = (1 - state.peakFlash) * Math.max(vw, vh) * 0.42;
        const shockGrad = ctx.createRadialGradient(eyeMidX, eyeMidY, shockR * 0.72, eyeMidX, eyeMidY, shockR);
        shockGrad.addColorStop(0, 'rgba(255, 70, 38, 0)');
        shockGrad.addColorStop(0.5, `rgba(255, 110, 68, ${(state.peakFlash * 0.34).toFixed(3)})`);
        shockGrad.addColorStop(1, 'rgba(255, 40, 24, 0)');
        ctx.fillStyle = shockGrad;
        ctx.fillRect(0, 0, vw, vh);
      }
    }

    // ========================================================================
    // 4. FLOATING GOLDEN BOKEH & CRIMSON EMBER DUST MOTES (Always alive 60fps!)
    // ========================================================================
    for (let i = 0; i < dustParticles.length; i++) {
      const p = dustParticles[i];
      if (!prefersReducedMotion) {
        p.y -= p.speedY * dt * (1 + state.ignition * 0.45);
        if (p.y < -0.05) {
          p.y = 1.05;
        }
      }
      const px =
        (p.x + Math.sin(elapsed * 0.65 + p.driftPhase) * p.driftAmp) * vw -
        state.smoothPointerX * 52 * p.depth;
      const py = p.y * vh - state.smoothPointerY * 32 * p.depth;
      const twinkle = 0.4 + 0.6 * Math.sin(elapsed * p.twinkleSpeed + p.driftPhase);

      // Particles brighten when near the cursor/finger spotlight!
      const distPtr = Math.hypot(px - state.smoothClientX, py - state.smoothClientY);
      const ptrBoost = state.pointerEnergy * smoothstep(260, 0, distPtr) * 0.55;
      const alpha = clamp((0.16 + twinkle * 0.32 + ptrBoost) * (0.7 + p.depth * 0.25), 0, 0.9);
      const r = p.r * (0.85 + ptrBoost * 0.9);

      const isCrimson = p.warmth > 0.56 - state.ignition * 0.22;
      ctx.fillStyle = isCrimson
        ? `rgba(255, 102, 68, ${alpha.toFixed(3)})`
        : `rgba(246, 206, 138, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore(); // exit 'screen' composite
    ctx.restore(); // exit dpr scale
  }

  function updateDomChrome(elapsed, progress) {
    const currentSeconds = progress * media.duration;
    const beatIdx = resolveBeatIndex(progress);

    if (beatIdx !== state.activeBeat) {
      state.activeBeat = beatIdx;
      for (let i = 0; i < beats.length; i++) {
        beats[i].classList.toggle('is-active', i === beatIdx);
      }
      for (let i = 0; i < dots.length; i++) {
        dots[i].classList.toggle('is-active', i === beatIdx);
      }
    }

    // GPU-only scrubber transforms (zero layout)
    if (progressFill) {
      progressFill.style.transform = `scaleX(${progress.toFixed(4)})`;
    }
    if (progressHead) {
      const headX = progress * layout.railWidth;
      progressHead.style.transform = `translate3d(${headX.toFixed(1)}px, 0, 0)`;
    }
    if (scrubRail) {
      scrubRail.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
    }

    const tc = `${formatTimecode(currentSeconds)} / ${formatTimecode(media.duration)}`;
    if (tc !== state.lastTimecode && timecodeReadout) {
      state.lastTimecode = tc;
      timecodeReadout.textContent = tc;
    }

    const frm = `FRM ${String(Math.round(currentSeconds * media.fps)).padStart(3, '0')}`;
    if (frm !== state.lastFrameText && frameReadout) {
      state.lastFrameText = frm;
      frameReadout.textContent = frm;
    }

    let cue;
    if (state.continuousMode) {
      cue = 'CONTINUOUS 60 FPS REEL';
    } else if (state.isScrubbingRail) {
      cue = 'SCRUBBING TIMELINE';
    } else if (progress > 0.92) {
      cue = 'CONTINUE TO VENUE INFO';
    } else if (progress > 0.04) {
      cue = 'SCRUBBING 24 FPS · DRAG FOR LIGHT';
    } else {
      cue = 'SCROLL OR DRAG TO IGNITE';
    }
    if (cue !== state.lastScrollCue && scrollCue) {
      state.lastScrollCue = cue;
      scrollCue.textContent = cue;
    }

    // 126 BPM animated visualizer bars driven purely by RAF timestamp
    if (bpmBars.length) {
      const phase = elapsed * BEAT_HZ * Math.PI * 2;
      for (let i = 0; i < bpmBars.length; i++) {
        const wave = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(phase - i * 0.75), 2);
        const boost = 0.65 + state.ignition * 0.4;
        bpmBars[i].style.transform = `scaleY(${clamp(wave * boost, 0.2, 1).toFixed(3)})`;
      }
    }

    // Custom GPU optical cursor / touch halo (hidden cleanly once venue sections rise over the film)
    const pastRunway = window.scrollY > layout.runwayRange + layout.vh * 0.16;
    if (reticle) {
      const reticleOpacity =
        !pastRunway && state.pointerEnergy > 0.03 ? clamp(state.pointerEnergy * 0.9, 0, 0.9) : 0;
      reticle.style.opacity = reticleOpacity.toFixed(3);
      reticle.style.transform = `translate3d(${state.smoothClientX.toFixed(1)}px, ${state.smoothClientY.toFixed(1)}px, 0)`;
      if (reticleRing) {
        const ringScale = 0.85 + state.ignition * 0.35 + (state.isTouching ? 0.25 : 0);
        reticleRing.style.transform = `scale(${ringScale.toFixed(3)})`;
      }
    }

    // Hide lower-third copy once editorial venue sections scroll into view
    if (pastRunway !== state.lastPastRunway) {
      state.lastPastRunway = pastRunway;
      lowerThird?.classList.toggle('is-hidden', pastRunway);
      viewfinder?.classList.toggle('is-dimmed', pastRunway);
    }

    const solidHeader = window.scrollY > layout.runwayRange * 0.94;
    if (solidHeader !== state.lastSolidHeader) {
      state.lastSolidHeader = solidHeader;
      header?.classList.toggle('is-solid', solidHeader);
    }
  }

  // ============================================================================
  // MASTER 60 FPS REQUESTANIMATIONFRAME LOOP (Single Timestamp Clock)
  // ============================================================================
  function tick(timestamp) {
    if (!state.startTime) {
      state.startTime = timestamp;
      state.prevTime = timestamp;
    }
    const dt = Math.min(Math.max((timestamp - state.prevTime) / 1000, 0.0001), 0.05);
    state.prevTime = timestamp;
    const elapsed = (timestamp - state.startTime) / 1000;

    // 1. Update scroll target from cached runway height (no layout reads)
    if (!state.isScrubbingRail) {
      state.scrollTarget = clamp(window.scrollY / layout.runwayRange, 0, 1);
    }

    // 2. Smooth timeline progress via frame-rate-independent exponential decay
    if (state.continuousMode) {
      state.loopTime = (state.loopTime + dt) % media.duration;
      state.progress = state.loopTime / media.duration;
    } else {
      const lambda = prefersReducedMotion ? 40 : state.isScrubbingRail ? 24 : 11;
      state.progress = damp(state.progress, state.scrollTarget, lambda, dt);
      if (Math.abs(state.scrollTarget - state.progress) < 0.00025) {
        state.progress = state.scrollTarget;
      }
      state.loopTime = state.progress * media.duration;
    }

    // 3. Smooth cursor & phone finger coordinates via frame-rate-independent spring damping
    const timeSinceInput = (timestamp - state.lastPointerEventTime) / 1000;
    const pointerIdle = !state.isTouching && timeSinceInput > 2.2;
    const targetEnergy = state.pointerActive && !pointerIdle ? 1 : 0;
    state.pointerEnergy = damp(state.pointerEnergy, targetEnergy, targetEnergy ? 12 : 2.8, dt);

    const targetNormX = pointerIdle ? 0 : state.pointerNormX;
    const targetNormY = pointerIdle ? 0 : state.pointerNormY;
    state.smoothPointerX = damp(state.smoothPointerX, targetNormX, 10, dt);
    state.smoothPointerY = damp(state.smoothPointerY, targetNormY, 10, dt);
    state.smoothClientX = damp(state.smoothClientX, state.pointerClientX, 16, dt);
    state.smoothClientY = damp(state.smoothClientY, state.pointerClientY, 16, dt);

    // 4. Render 60fps canvas + update gated DOM chrome + live LA clock
    renderCinemaCanvas(elapsed, dt, state.progress);
    updateDomChrome(elapsed, state.progress);
    updateLiveLosAngelesClock(timestamp);

    // Keep hidden fallback video synced ONLY if fallback mode is active
    if (!media.ready && fallbackVideo && fallbackVideo.readyState >= 2 && !fallbackVideo.seeking) {
      const targetSec = state.progress * Math.max(0, (fallbackVideo.duration || 15) - 0.04);
      if (Math.abs(fallbackVideo.currentTime - targetSec) > 0.08) {
        try {
          fallbackVideo.currentTime = targetSec;
        } catch {
          // Ignore transient seek exception
        }
      }
    }

    window.requestAnimationFrame(tick);
  }

  // ============================================================================
  // UNIFIED POINTER + PHONE TOUCH INPUT (Finger Drag === Mouse Cursor!)
  // ============================================================================
  function ingestPointerPosition(clientX, clientY, isTouch) {
    const dx = clientX - state.pointerClientX;
    const dy = clientY - state.pointerClientY;
    state.pointerVelocity = Math.hypot(dx, dy);
    state.pointerClientX = clientX;
    state.pointerClientY = clientY;
    state.pointerNormX = clamp((clientX / Math.max(layout.vw, 1)) * 2 - 1, -1, 1);
    state.pointerNormY = clamp((clientY / Math.max(layout.vh, 1)) * 2 - 1, -1, 1);
    state.pointerActive = true;
    state.isTouching = Boolean(isTouch);
    state.hasUserInteracted = true;
    state.lastPointerEventTime = performance.now();

    if (window.scrollY > layout.runwayRange * 0.7) {
      updateCardSheen(clientX, clientY, true);
    }
  }

  // Desktop mouse & unified pointer
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch') return; // handled by passive touchmove for zero-latency mobile parity
      ingestPointerPosition(e.clientX, e.clientY, false);
    },
    { passive: true }
  );

  window.addEventListener(
    'pointerleave',
    () => {
      state.pointerActive = false;
      state.isTouching = false;
      updateCardSheen(0, 0, false);
    },
    { passive: true }
  );

  // First-class mobile phone touch support: dragging a finger does everything the cursor does
  // without blocking native smooth vertical page scrolling!
  window.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches && e.touches.length > 0) {
        const t = e.touches[0];
        ingestPointerPosition(t.clientX, t.clientY, true);
      }
    },
    { passive: true }
  );

  window.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches && e.touches.length > 0) {
        const t = e.touches[0];
        ingestPointerPosition(t.clientX, t.clientY, true);
      }
    },
    { passive: true }
  );

  window.addEventListener(
    'touchend',
    () => {
      state.isTouching = false;
      state.lastPointerEventTime = performance.now();
    },
    { passive: true }
  );

  window.addEventListener(
    'touchcancel',
    () => {
      state.isTouching = false;
      state.pointerActive = false;
    },
    { passive: true }
  );

  window.addEventListener(
    'scroll',
    () => {
      if (window.scrollY > 8) state.hasUserScrolled = true;
    },
    { passive: true }
  );

  // ============================================================================
  // INTERACTIVE SCRUB RAIL (Mouse & Touch Finger Drag Left/Right)
  // ============================================================================
  function scrubFromClientX(clientX) {
    const ratio = clamp((clientX - layout.railLeft) / layout.railWidth, 0, 1);
    if (state.continuousMode) setContinuousMode(false);
    state.scrollTarget = ratio;
    window.scrollTo({ top: ratio * layout.runwayRange, behavior: 'auto' });
  }

  if (scrubRail) {
    scrubRail.addEventListener('pointerdown', (e) => {
      state.isScrubbingRail = true;
      scrubRail.setPointerCapture?.(e.pointerId);
      measureLayout();
      scrubFromClientX(e.clientX);
      ingestPointerPosition(e.clientX, e.clientY, e.pointerType === 'touch');
    });

    scrubRail.addEventListener('pointermove', (e) => {
      if (!state.isScrubbingRail) return;
      scrubFromClientX(e.clientX);
      ingestPointerPosition(e.clientX, e.clientY, e.pointerType === 'touch');
    });

    const endScrub = () => {
      state.isScrubbingRail = false;
    };
    scrubRail.addEventListener('pointerup', endScrub);
    scrubRail.addEventListener('pointercancel', endScrub);

    scrubRail.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        scrollToProgress(clamp(state.progress + 0.08, 0, 1));
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        scrollToProgress(clamp(state.progress - 0.08, 0, 1));
      }
    });
  }

  // Chapter jumps & continuous playback toggle
  function scrollToProgress(progress) {
    const targetY = clamp(progress, 0, 1) * layout.runwayRange;
    window.scrollTo({ top: targetY, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  }

  function setContinuousMode(enabled) {
    state.continuousMode = enabled;
    modeToggle?.setAttribute('aria-pressed', String(enabled));
    if (modeLabel) {
      modeLabel.textContent = enabled ? 'MODE: LOOP' : 'MODE: SCROLL';
    }
  }

  dots.forEach((dot) => {
    dot.addEventListener('click', () => {
      const p = Number(dot.dataset.jumpProgress || 0);
      if (state.continuousMode) setContinuousMode(false);
      scrollToProgress(p);
    });
  });

  document.querySelectorAll('[data-scroll-target]').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const p = Number(link.dataset.scrollTarget || 0);
      if (state.continuousMode) setContinuousMode(false);
      scrollToProgress(p);
    });
  });

  modeToggle?.addEventListener('click', () => {
    setContinuousMode(!state.continuousMode);
  });

  // Concierge modal interactions
  function openConcierge(contextLabel) {
    if (!modal) return;
    const label = contextLabel || 'General Table Inquiry';
    if (modalContext) {
      modalContext.textContent = `Selected: ${label}`;
    }
    if (modalEmailLink) {
      const subject = encodeURIComponent(`Hollywood Hills Have Eyes — ${label}`);
      const body = encodeURIComponent(
        `Hello Concierge,\n\nI would like to inquire about: ${label}\n\nPreferred Date:\nParty Size:\nPrimary Guest Name:\nPhone:\n`
      );
      modalEmailLink.href = `mailto:concierge@hollywoodhillshaveeyes.com?subject=${subject}&body=${body}`;
    }
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    modalCloseBtn?.focus();
  }

  function closeConcierge() {
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    document.body.style.overflow = '';
  }

  document.querySelectorAll('[data-open-concierge]').forEach((btn) => {
    btn.addEventListener('click', () => openConcierge(btn.dataset.openConcierge));
  });

  headerReserveBtn?.addEventListener('click', () => openConcierge('VIP Table Reservation'));
  modalCloseBtn?.addEventListener('click', closeConcierge);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closeConcierge();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeConcierge();
  });

  // Resize listener (sole place layout measurements happen)
  window.addEventListener('resize', measureLayout, { passive: true });
  window.addEventListener('orientationchange', measureLayout, { passive: true });

  // Boot
  measureLayout();
  initMedia();
  window.requestAnimationFrame(tick);
})();
