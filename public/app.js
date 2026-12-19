(() => {
  const video = document.getElementById('hero-video');
  const runway = document.getElementById('top');
  const lowerThird = document.getElementById('lower-third-stage');
  const header = document.getElementById('site-header');
  const progressFill = document.getElementById('progress-fill');
  const timecodeReadout = document.getElementById('timecode-readout');
  const scrollCue = document.getElementById('scroll-cue');
  const flareLine = document.getElementById('cinema-flare-line');
  const modeToggle = document.getElementById('playback-mode-toggle');
  const modeLabel = document.getElementById('playback-mode-label');
  const beats = Array.from(document.querySelectorAll('.story-beat'));
  const dots = Array.from(document.querySelectorAll('.beat-dot'));

  // Concierge modal elements
  const modal = document.getElementById('concierge-modal');
  const modalContext = document.getElementById('modal-context');
  const modalEmailLink = document.getElementById('modal-email-link');
  const modalCloseBtn = document.getElementById('modal-close-btn');
  const headerReserveBtn = document.getElementById('header-reserve-btn');

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const state = {
    duration: 15,
    videoReady: false,
    scrollProgress: 0,
    smoothedProgress: 0,
    targetTime: 0,
    continuousMode: false,
    activeBeat: 0,
    rafId: null,
  };

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function formatTimecode(seconds) {
    const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const mins = Math.floor(safe / 60);
    const secs = Math.floor(safe % 60);
    const tenths = Math.floor((safe - Math.floor(safe)) * 10);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  }

  function getRunwayScrollRange() {
    if (!runway) return Math.max(window.innerHeight * 3, 1);
    return Math.max(runway.offsetHeight - window.innerHeight, 1);
  }

  function computeScrollProgress() {
    const range = getRunwayScrollRange();
    return clamp(window.scrollY / range, 0, 1);
  }

  function resolveBeatIndex(progress) {
    if (progress < 0.24) return 0;
    if (progress < 0.5) return 1;
    if (progress < 0.76) return 2;
    return 3;
  }

  function setActiveBeat(index) {
    if (state.activeBeat === index) return;
    state.activeBeat = index;
    beats.forEach((el, i) => el.classList.toggle('is-active', i === index));
    dots.forEach((el, i) => el.classList.toggle('is-active', i === index));
  }

  function updateChrome(progress, currentSeconds) {
    if (progressFill) {
      progressFill.style.width = `${(progress * 100).toFixed(2)}%`;
    }

    if (timecodeReadout) {
      timecodeReadout.textContent = `${formatTimecode(currentSeconds)} / ${formatTimecode(state.duration)}`;
    }

    if (scrollCue) {
      if (state.continuousMode) {
        scrollCue.textContent = 'CONTINUOUS REEL ACTIVE';
      } else if (progress > 0.94) {
        scrollCue.textContent = 'CONTINUE TO VENUE INFO';
      } else if (progress > 0.04) {
        scrollCue.textContent = 'SCRUBBING 24 FPS';
      } else {
        scrollCue.textContent = 'SCROLL TO SCRUB FILM';
      }
    }

    // Echo crimson laser-eye ignition around 0:05 (~33% of 15s clip)
    if (flareLine) {
      flareLine.classList.toggle('is-ignited', currentSeconds >= state.duration * 0.31);
    }

    // Solidify top bar and gracefully hide lower-third overlay once venue content rises over the stage
    const runwayRange = getRunwayScrollRange();
    const pastRunway = window.scrollY > runwayRange + window.innerHeight * 0.18;
    if (lowerThird) {
      lowerThird.classList.toggle('is-hidden', pastRunway);
    }
    if (header) {
      header.classList.toggle('is-solid', window.scrollY > runwayRange * 0.96);
    }
  }

  function renderFrame() {
    state.scrollProgress = computeScrollProgress();

    if (state.continuousMode && state.videoReady) {
      const ratio = state.duration > 0 ? clamp(video.currentTime / state.duration, 0, 1) : 0;
      setActiveBeat(resolveBeatIndex(state.scrollProgress > 0.02 ? state.scrollProgress : ratio));
      updateChrome(ratio, video.currentTime);
    } else {
      // Smooth exponential damping for silky scroll-to-frame scrubbing
      const lerpFactor = prefersReducedMotion ? 1 : 0.14;
      state.smoothedProgress += (state.scrollProgress - state.smoothedProgress) * lerpFactor;
      if (Math.abs(state.scrollProgress - state.smoothedProgress) < 0.0004) {
        state.smoothedProgress = state.scrollProgress;
      }

      const safeMaxTime = Math.max(0, state.duration - 0.04);
      state.targetTime = state.smoothedProgress * safeMaxTime;

      if (state.videoReady && video.readyState >= 2 && !video.seeking) {
        const delta = Math.abs(video.currentTime - state.targetTime);
        if (delta > 0.025) {
          try {
            video.currentTime = state.targetTime;
          } catch {
            // Ignore transient decode seek exceptions while buffering
          }
        }
      }

      setActiveBeat(resolveBeatIndex(state.smoothedProgress));
      updateChrome(state.smoothedProgress, state.targetTime);
    }

    state.rafId = window.requestAnimationFrame(renderFrame);
  }

  function setContinuousMode(enabled) {
    state.continuousMode = enabled;
    if (modeToggle) {
      modeToggle.setAttribute('aria-pressed', String(enabled));
    }
    if (modeLabel) {
      modeLabel.textContent = enabled ? 'MODE: LOOP' : 'MODE: SCROLL';
    }
    if (!video) return;

    if (enabled) {
      video.loop = true;
      video.play().catch(() => {
        // Fallback silently if autoplay is blocked
      });
    } else {
      video.loop = false;
      video.pause();
    }
  }

  function initVideo() {
    if (!video) return;

    const onReady = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        state.duration = video.duration;
      }
      state.videoReady = true;
      video.pause();
      try {
        video.currentTime = computeScrollProgress() * Math.max(0, state.duration - 0.04);
      } catch {
        // Ignore initial seek errors before first keyframe decode
      }
      updateChrome(state.scrollProgress, video.currentTime || 0);
    };

    video.addEventListener('loadedmetadata', onReady);
    video.addEventListener('loadeddata', onReady);

    if (video.readyState >= 1) {
      onReady();
    }

    // Unlock mobile Safari video decoder on first touch so scrubbing renders frames immediately
    const unlockMobileVideo = () => {
      if (!state.videoReady || state.continuousMode) return;
      const playPromise = video.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (!state.continuousMode) video.pause();
          })
          .catch(() => {});
      }
      window.removeEventListener('touchstart', unlockMobileVideo);
    };
    window.addEventListener('touchstart', unlockMobileVideo, { passive: true });
  }

  // Chapter jump dots & nav scroll links
  function scrollToProgress(progress) {
    const targetY = clamp(progress, 0, 1) * getRunwayScrollRange();
    window.scrollTo({ top: targetY, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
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

  if (modeToggle) {
    modeToggle.addEventListener('click', () => {
      setContinuousMode(!state.continuousMode);
    });
  }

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

  // Boot
  initVideo();
  state.rafId = window.requestAnimationFrame(renderFrame);
})();
