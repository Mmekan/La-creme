/* ============================================================
   CONFIG, waLink(), openWhatsApp(), fmtNaira(), R2_BASE_URL,
   mediaUrl(), escapeHtml(), isValidPhone() now live in config.js
   (loaded before this file) — single source of truth for both
   index.html and gallery.html.
============================================================ */

/* ============================================================
   SPLASH — the loading screen in index.html (#splash)

   It's real markup with a CSS fallback, not something drawn by JS, so
   it is on screen from the very first paint: a white card with the
   crest and three animated dots (wine, gold, white) while the hero
   photos — the slowest thing on the page — come down. index.css fades
   it on its own after 2.5s even if this script never runs, and it's
   pointer-events:none, so a broken script can't trap anyone behind it.

   This block only removes the element once BOTH of these are true:
     1. at least SPLASH_MS has passed, so it doesn't blink past on a
        warm cache, and
     2. the page has finished loading, or LOAD_CAP_MS has passed so a
        stalled image can't hold the site hostage.

   Those 2.5 seconds are working time, not padding: the arc's first six
   photos are already requested before this runs (see heroArcRotation
   below), and the rest of each band's pool is warmed the moment those
   six land — so the splash is covering fetches that would otherwise
   happen in front of the visitor.

   The <html> class that hides it on a repeat visit within the same
   session is set by a tiny inline script in index.html's <head> — it
   has to run before the body paints, which is earlier than this file.
============================================================ */
(function splashGate(){
  const splash = document.getElementById('splash');
  if(!splash) return;

  const SPLASH_MS   = 2500;   // keep in step with the CSS fade delay
  const FADE_MS     = 600;    // and with the fade duration
  const LOAD_CAP_MS = 4500;   // stop waiting on a stalled `load` event

  const started = Date.now();

  function clear(){
    splash.remove();
    // Hand the notch back to the site's red (see the inline script in
    // index.html, which set it to the splash's ivory before first paint).
    const theme = document.querySelector('meta[name="theme-color"]');
    if(theme) theme.setAttribute('content', '#7A0A1D');
    // Remembered for the rest of the tab, so going back to the site
    // doesn't replay the whole wait every time.
    try { sessionStorage.setItem('lcSplashSeen', '1'); } catch(e){}
  }

  function finish(){
    const left = SPLASH_MS + FADE_MS - (Date.now() - started);
    setTimeout(clear, Math.max(0, left));
  }

  let done = false;
  function once(){
    if(done) return;
    done = true;
    finish();
  }

  if(document.readyState === 'complete') once();
  else{
    window.addEventListener('load', once, { once: true });
    setTimeout(once, LOAD_CAP_MS);
  }
})();

const aboutPhotoEl = document.getElementById('aboutPhoto');
bindMediaSkeleton(aboutPhotoEl.closest('.media-frame'), aboutPhotoEl);
aboutPhotoEl.src = mediaUrl('img/503736309_9061189193984393_2635635431881218558_n.jpg');

/* ============================================================
   NEWS / PROMOTIONS — shared data for the scrolling ticker and
   the auto-dismiss popup. Add a new object here any time there's
   something to announce — both the ticker and the popup pick from
   this list automatically and shuffle the order, so it's not
   always the same item shown first.
============================================================ */
const NEWS_ITEMS = [
  {
    tag: 'New Arrival',
    title: 'Cake Slices',
    price: '₦3,500 / slice',
    blurb: 'Delicious cake slices for any occasion, now on the Finger Foods menu.',
    images: [
      mediaUrl('img/cakeslice1-sm.jpg'),
      mediaUrl('img/cakeslice2-sm.jpg'),
    ],
    ctaLabel: 'Order Now',
    ctaHref: 'index.html#finger-foods', // ticker click-through, and the popup's Order Now button; works from both index.html and gallery.html
  },
];

function shuffleArray(arr){
  const a = arr.slice();
  for(let i = a.length - 1; i > 0; i--){
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ---- Scrolling ticker: builds one looping track from every item ---- */
const newsTickerTrack = document.getElementById('newsTickerTrack');
if(newsTickerTrack && NEWS_ITEMS.length){
  const order = shuffleArray(NEWS_ITEMS);
  const itemsHtml = order.map(n=>
    `<span class="news-ticker-item" data-href="${n.ctaHref || ''}"><span class="tag">${n.tag}:</span>&nbsp;${n.title} — ${n.price}</span><span class="sep">✦</span>`
  ).join('');
  newsTickerTrack.innerHTML = itemsHtml + itemsHtml; // duplicated so the CSS scroll loop is seamless
  newsTickerTrack.querySelectorAll('.news-ticker-item').forEach(el=>{
    el.addEventListener('click', ()=>{
      const href = el.dataset.href;
      if(href) window.location.href = href;
    });
  });
}

/* ---- Auto-dismiss popup: one random item, shown once per session ---- */
const newsModal = document.getElementById('newsModal');
if(newsModal && NEWS_ITEMS.length && !sessionStorage.getItem('lcNewsSeen')){
  const item = NEWS_ITEMS[Math.floor(Math.random() * NEWS_ITEMS.length)];
  const AUTO_DISMISS_MS = 5000;

  document.getElementById('newsModalTag').textContent = item.tag;
  document.getElementById('newsModalTitle').textContent = item.title;
  document.getElementById('newsModalPrice').textContent = item.price;
  document.getElementById('newsModalBlurb').textContent = item.blurb;
  document.getElementById('newsModalGallery').innerHTML = (item.images || []).slice(0, 3)
    .map(src=> `<img src="${src}" alt="${item.title}" fetchpriority="high" decoding="async">`).join('');
  // Timer bar's shrink animation is driven from here (not a fixed
  // CSS duration) so it can never drift out of sync with the actual
  // auto-dismiss delay above.
  document.getElementById('newsModalTimerBar').style.animationDuration = `${AUTO_DISMISS_MS}ms`;
  const ctaEl = document.getElementById('newsModalCta');
  ctaEl.textContent = item.ctaLabel || 'Order Now';
  ctaEl.href = item.ctaHref || '#';

  let dismissTimer;
  function closeNewsModal(){
    closeModal(newsModal);
    clearTimeout(dismissTimer);
  }
  document.getElementById('newsModalClose').addEventListener('click', closeNewsModal);
  document.getElementById('newsModalBackdrop').addEventListener('click', closeNewsModal);
  ctaEl.addEventListener('click', closeNewsModal);
  document.addEventListener('keydown', (e)=>{ if(e.key === 'Escape' && newsModal.classList.contains('open')) closeNewsModal(); });

  sessionStorage.setItem('lcNewsSeen', '1');
  setTimeout(()=>{
    openModal(newsModal);
    dismissTimer = setTimeout(closeNewsModal, AUTO_DISMISS_MS);
  }, 1200);
}

// Generic WhatsApp buttons (nav, hero, contact)
const genericWaMessage = `Hello ${CONFIG.businessName}! I'd like to enquire about your cakes and catering services.`;
['navWaBtn','heroWaBtn','contactWaBtn','contactWaIcon'].forEach(id=>{
  const el = document.getElementById(id);
  if(el){ el.href = waLink(genericWaMessage); }
});

/* The catering section's own CTA, for hosts who want us to plan and price
   the spread rather than build a litres-and-proteins cart themselves. The
   blanks are deliberate — they're the four things we can't quote without,
   and filling them in WhatsApp is quicker than a form they'd abandon. */
const cateringWaMessage = `Hello ${CONFIG.businessName}! I'd like to book catering for an event.

Event type:
Date:
Guests:
Venue: `;
const cateringBookBtn = document.getElementById('cateringBookBtn');
if(cateringBookBtn){ cateringBookBtn.href = waLink(cateringWaMessage); }

/* ============================================================
   TOAST
============================================================ */
let toastTimer;
function showToast(msg){
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=> t.classList.remove('show'), 3200);
}

// Scrolls a field (or field-group container, e.g. a chip-row) into
// view and rings it briefly, so a validation failure always points
// at exactly what needs fixing rather than just toasting about it.
function flagInvalidField(el){
  if(!el) return;
  el.scrollIntoView({ behavior:'smooth', block:'center' });
  if(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement){
    el.focus({ preventScroll:true });
  }
  el.classList.add('field-invalid');
  const clear = ()=> el.classList.remove('field-invalid');
  el.addEventListener('input', clear, { once:true });
  el.addEventListener('change', clear, { once:true });
  el.addEventListener('click', clear, { once:true });
  setTimeout(clear, 2500);
}

// The mounted dropdowns hide their native select, so a failure is flagged
// on the visible box; a picker that never mounted (no element on the page)
// is a no-op, same as flagInvalidField(null).
function flagInvalidPicker(picker){
  if(picker) flagInvalidField(picker.box);
}

/* ============================================================
   NAV BEHAVIOR
============================================================ */
const siteNav = document.getElementById('siteNav');
window.addEventListener('scroll', ()=>{
  const scrolled = window.scrollY > 40;
  siteNav.classList.toggle('scrolled', scrolled);
  // .cart-widget now lives outside the header (so the dock can open it
  // below 981px), so it takes its colour from this body class instead
  // of the old `.nav.scrolled` descendant selector.
  document.body.classList.toggle('cart-on-light', scrolled);
});

/* ============================================================
   BACK TO TOP
============================================================ */
const scrollTopBtn = document.getElementById('scrollTopBtn');
let scrollTopHideTimer;
window.addEventListener('scroll', ()=>{
  if(window.scrollY > 500){
    clearTimeout(scrollTopHideTimer);
    scrollTopBtn.hidden = false;
    requestAnimationFrame(()=> scrollTopBtn.classList.add('show'));
  } else if(scrollTopBtn.classList.contains('show')){
    scrollTopBtn.classList.remove('show');
    scrollTopHideTimer = setTimeout(()=>{ scrollTopBtn.hidden = true; }, 260);
  }
});
scrollTopBtn.addEventListener('click', ()=> window.scrollTo({ top: 0, behavior: 'smooth' }));
// Brand text shows alone while the "what would you like today?" hero
// question is on screen; once the user scrolls past it, the brand
// swaps out for the Gallery/Cakes/Catering links (see .nav.past-hero
// in index.css).
const heroSection = document.getElementById('home');
const mobileDock = document.getElementById('mobileDock');
const heroObserver = new IntersectionObserver((entries)=>{
  entries.forEach(entry=>{
    siteNav.classList.toggle('past-hero', !entry.isIntersecting);
    // Same signal reveals the mobile dock (the CSS keeps it off desktop).
    mobileDock.hidden = entry.isIntersecting;
  });
}, { threshold: 0 });
heroObserver.observe(heroSection);

/* ============================================================
   HERO ARC — rotation engine (Phase 3 of
   docs/superpowers/plans/2026-12-01-hero-arc-plan.md)

   The crescent down the right of the hero cycles gallery photos, but
   each LINE of the crescent is bound to its own set of gallery
   categories, so the arc reads as three curated bands rather than one
   shuffled pile:

     line 1 (top)     Cakes for Men + Cakes for Boys
     line 2 (middle)  Small Chops + Cakes for Women
     line 3 (bottom)  Cakes for Girls + Catering & Events

   Three slots, at every width — one per line. Six was tried and read as
   busy even on a large display; three keep the crescent calm, and one
   tile per line is what makes each band legible as a band. If a big
   display ever needs a fourth, raise CFG.slots to 4 — the bands then
   split 2/1/1, which is why 3 is the comfortable number.

   LINE_CATEGORIES below is the only place the grouping lives.

   The pool is GALLERY_ITEMS itself, so a photo added to the gallery
   under one of those categories becomes eligible with no second list to
   maintain. Photos in every other category (Weddings, Anniversary, the
   plain "Cakes" bucket) stay in the full gallery and out of the arc.

   It's decoration: every step here is allowed to give up quietly, and
   the hardcoded <figure> slots in index.html are the no-JS fallback.

   Slots crossfade one photo at a time, a second apart, so the ribbon
   ripples down the curve instead of flashing as a block. Each line's
   pool is capped at --poolSize: the gallery holds hundreds of
   full-size images, and an uncapped rotation would pull them all over
   a long visit.
============================================================ */
(function heroArcRotation(){
  const ribbon = document.querySelector('.hero-arc-ribbon');
  if(!ribbon || typeof GALLERY_ITEMS === 'undefined') return;

  // One entry per band of the crescent, top to bottom. Every category a
  // band shows goes in its array; a band with no photos falls back to
  // the whole set rather than leaving its tiles blank.
  const LINE_CATEGORIES = [
    ['Cakes for Men', 'Cakes for Boys'],
    ['Small Chops', 'Cakes for Women'],
    ['Cakes for Girls', 'Catering & Events'],
  ];

  const CFG = {
    holdMs: 2500,     // how long a photo sits before it starts leaving
    fadeMs: 900,      // must track the transition on .hero-arc-slot img
    staggerMs: 1000,  // gap between scene changes, so they ripple
    poolSize: 14,     // cap PER LINE on images this page will request
    slots: 3,         // one per line, every width — see the note above
  };

  function shuffle(list){
    const out = list.slice();
    for(let i = out.length - 1; i > 0; i--){
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  // One shuffled shortlist per line, so each band only ever draws its
  // own categories and a reload reshuffles them.
  const linePools = LINE_CATEGORIES.map(cats =>
    shuffle(GALLERY_ITEMS
      .filter(item => item && item.image && cats.indexOf(item.category) !== -1)
      .map(item => item.image))
      .slice(0, CFG.poolSize)
  );
  if(!linePools.some(pool => pool.length)) return;
  const allImages = linePools.reduce((a, b) => a.concat(b), []);

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const phone = window.matchMedia('(max-width: 768px)');
  const hero = document.getElementById('home');
  let slots = [];

  // Geometry is measured and written in px here rather than left to the
  // vw/vh figures in index.css. The CSS values remain as the no-JS
  // fallback, but pinning real numbers means the crescent is sized from
  // the hero it actually lives in, and can be read straight out of
  // DevTools when something looks wrong.
  //
  // Three custom properties drive everything: the crescent's leftmost
  // point (--arc-bulge), the radius of the imaginary circle that carves
  // it (--arc-r), and that circle's centre (--arc-cx). The mask on
  // .hero-arc and the ring gradient on .hero-arc-rim both read them, so
  // the cut edge and the gold rim can never drift apart.
  function layOut(){
    if(!hero) return;
    const w = hero.clientWidth, h = hero.clientHeight;
    if(!w || !h) return;
    const bulge = Math.round(w * (phone.matches ? 0.62 : 0.67));
    const radius = Math.round(h * 1.5);   // 3x the hero's height as a diameter
    hero.style.setProperty('--arc-bulge', `${bulge}px`);
    hero.style.setProperty('--arc-r', `${radius}px`);
    hero.style.setProperty('--arc-cx', `${bulge + radius}px`);
// The empty circle sits off the right edge: its left side is ~83% across
// the hero, so the photos become a band around it, not a solid fill.
hero.style.setProperty('--hole-r', `${Math.round(w * 0.72)}px`);
hero.style.setProperty('--hole-cx', `${Math.round(w * 1.55)}px`);
    // Three tiles, so this only needs a little bleed past the hero's
    // edges — at 1.2x (the six-tile figure) the outer tiles would be
    // cropped by a third each and the middle one would be all you saw.
    ribbon.style.width = `${Math.round(w * 0.5)}px`;
    ribbon.style.height = `${Math.round(h * 1.05)}px`;
  }

  // Draws from one line's pool only, and tries not to repeat a photo
  // that line is already showing in another slot.
  function pickSrc(lineIndex, avoid){
    const pool = linePools[lineIndex].length ? linePools[lineIndex] : allImages;
    for(let i = 0; i < 12; i++){
      const src = pool[Math.floor(Math.random() * pool.length)];
      if(!avoid.has(src)) return src;
    }
    return pool[Math.floor(Math.random() * pool.length)];
  }

  // Crossfade one slot: the incoming photo loads off-DOM first, so a
  // slow or missing image leaves the current one up rather than
  // blanking the tile.
  function advance(slot){
    const avoid = new Set(
      slots.filter(s => s.line === slot.line).map(s => s.src)
    );
    const src = pickSrc(slot.line, avoid);
    const incoming = document.createElement('img');
    incoming.alt = '';
    incoming.decoding = 'async';
    // The tile is ~150x90 CSS px, so it asks for the `-sm` variant and
    // only falls back to the full-size original if that variant is
    // missing (see thumbUrl() in config.js).
    incoming.addEventListener('error', ()=>{
      if(incoming.dataset.fellBack) return;
      incoming.dataset.fellBack = '1';
      incoming.src = src;
    });
    incoming.addEventListener('load', ()=>{
      slot.fig.appendChild(incoming);
      const outgoing = slot.current;
      // Double rAF: the browser needs a paint at opacity 0 before the
      // class flip can animate.
      requestAnimationFrame(()=> requestAnimationFrame(()=>{
        incoming.classList.add('is-on');
        if(outgoing) outgoing.classList.remove('is-on');
      }));
      slot.current = incoming;
      slot.src = src;
      if(outgoing) setTimeout(()=> outgoing.remove(), CFG.fadeMs + 150);
    }, { once: true });
    // A failed image is simply skipped: the tile keeps what it has and
    // this slot tries again on its next turn.
    incoming.src = thumbUrl(src);
  }

  function runSlot(slot, delay){
    slot.timer = setTimeout(()=>{
      if(!document.hidden) advance(slot);
      runSlot(slot, CFG.holdMs + CFG.fadeMs);
    }, delay);
  }

  function stop(){
    slots.forEach(slot => clearTimeout(slot.timer));
    slots = [];
  }

  function build(){
    stop();
    layOut();
    ribbon.replaceChildren();
    const count = CFG.slots;
    // Slots are spread evenly over the bands, so 3 slots over 3 lines is
    // one each. Sizing this off the line count keeps the bands equal if a
    // fourth line or a fourth slot is ever added.
    const perLine = Math.max(1, Math.round(count / LINE_CATEGORIES.length));
    for(let i = 0; i < count; i++){
      const line = Math.min(LINE_CATEGORIES.length - 1, Math.floor(i / perLine));
      const fig = document.createElement('figure');
      fig.className = 'hero-arc-slot';
      fig.dataset.line = String(line + 1);
      ribbon.appendChild(fig);
      const src = pickSrc(line, new Set(slots.filter(s => s.line === line).map(s => s.src)));
      const img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      // Every tile in this first build is above the fold and lands
      // under the splash, while the rest of the page (about photo,
      // menu images) is still queued behind it. High priority here is
      // what actually shortens the splash — the warmed pool below is
      // left at default so it never competes with these six.
      img.setAttribute('fetchpriority', 'high');
      img.addEventListener('error', ()=>{
        if(img.dataset.fellBack) return;
        img.dataset.fellBack = '1';
        img.src = src;
      });
      img.src = thumbUrl(src);
      img.classList.add('is-on');
      fig.appendChild(img);
      slots.push({ fig, current: img, src, line, timer: 0 });
    }
    // Reduced motion: the photos are placed but nothing moves.
    if(reducedMotion.matches) return;
    slots.forEach((slot, i)=> runSlot(slot, CFG.holdMs + i * CFG.staggerMs));
  }

  /* Warms the rest of each band's pool behind the splash, so the first
     handful of crossfades are instant instead of leaving a blank beat
     while a megabyte of cake downloads.

     It waits for the visible tiles to land first: firing fourteen
     full-size photos at once would steal the bandwidth from the six the
     visitor is actually about to see. A 2.5s fallback starts it anyway
     if an image never finishes.

     `warmed` keeps the references alive — an unreferenced Image can be
     collected before its request completes, and the nothing-cached
     visit is exactly the one this exists for. */
  let warmStarted = false;
  const warmed = [];
  function warmTheRest(){
    if(warmStarted) return;
    warmStarted = true;
    const shown = new Set(slots.map(slot => slot.src));
    const queue = allImages.filter(src => !shown.has(src));
    // 160ms apart: the browser keeps 6 connections busy, the rest queue
    // politely instead of stampeding over the tiles already on screen.
    queue.forEach((src, i)=>{
      setTimeout(()=>{
        const im = new Image();
        im.decoding = 'async';
        // The variant, not the original — warming the full-size photo
        // would defeat the point of having one.
        im.src = thumbUrl(src);
        warmed.push(im);
      }, 160 * i);
    });
  }

  // Once the six visible photos are in (or failed), begin warming.
  function scheduleWarm(){
    let pending = slots.length;
    let started = false;
    const go = ()=>{
      if(started) return;
      started = true;
      setTimeout(warmTheRest, 200);
    };
    slots.forEach(slot=>{
      const settle = ()=>{ if(--pending <= 0) go(); };
      if(slot.current.complete) settle();
      else{
        slot.current.addEventListener('load', settle, { once: true });
        slot.current.addEventListener('error', settle, { once: true });
      }
    });
    setTimeout(go, 2500);
  }

  build();
  if(slots.length) scheduleWarm();

  // The slot count no longer depends on the breakpoint, so crossing it
  // only needs a re-measure — phones use a different --arc-bulge.
  // Reduced motion does change behaviour, so that one rebuilds.
  if(phone.addEventListener) phone.addEventListener('change', layOut);
  if(reducedMotion.addEventListener) reducedMotion.addEventListener('change', ()=> build());
  // Resizing just re-measures; rebuilding would churn every photo.
  let resizeTimer = 0;
  window.addEventListener('resize', ()=>{
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(layOut, 150);
  });
})();

// Highlights the matching nav link (Cakes/Catering) while its section
// is centered in the viewport, so the navbar tracks where the user is
// as they scroll.
const navSectionLinks = [
  { section: document.getElementById('cakes'), link: document.querySelector('#navLinks a[href="#cakes"]') },
  { section: document.getElementById('catering'), link: document.querySelector('#navLinks a[href="#catering"]') },
];
const navSectionObserver = new IntersectionObserver((entries)=>{
  entries.forEach(entry=>{
    const match = navSectionLinks.find(item=> item.section === entry.target);
    if(match) match.link.classList.toggle('active', entry.isIntersecting);
  });
}, { threshold: 0, rootMargin: '-50% 0px -50% 0px' });
navSectionLinks.forEach(item=> navSectionObserver.observe(item.section));

/* ============================================================
   SCROLL REVEAL
============================================================ */
const revealEls = document.querySelectorAll('.reveal');
const io = new IntersectionObserver((entries)=>{
  entries.forEach(e=>{ if(e.isIntersecting){ e.target.classList.add('is-visible'); io.unobserve(e.target); } });
}, { threshold: 0.12 });
revealEls.forEach(el=> io.observe(el));

document.getElementById('year').textContent = new Date().getFullYear();

/* ============================================================
   ICONS (small inline set reused for placeholders & menu items)
============================================================ */
const ICONS = {
  play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" width="20" height="20"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  whatsapp: '<svg viewBox="0 0 24 24" width="14" height="14" fill="#fff"><path d="M12.04 2c-5.5 0-9.96 4.46-9.96 9.96 0 1.76.46 3.44 1.33 4.93L2 22l5.24-1.37a9.9 9.9 0 0 0 4.8 1.22h.01c5.5 0 9.96-4.46 9.96-9.96S17.54 2 12.04 2z"/></svg>'
};

/* ============================================================
   VIDEO REEL — behind-the-scenes clips (silent, autoplay while
   in view). Add a real video by setting `video: mediaUrl('videos/
   your-clip.mp4')` — the play placeholder is swapped automatically.
============================================================ */
const videoTestimonials = [
  { name: 'Full Event Catering', video: mediaUrl('videos/InShot_20260612_184349227-sm.mp4'), poster: mediaUrl('videos/InShot_20260612_184349227-poster.jpg'), tone:'' },
  { name: '12inch Cake Reveal', video: mediaUrl('videos/InShot_20251207_154703112-sm.mp4'), poster: mediaUrl('videos/InShot_20251207_154703112-poster.jpg'), tone:'tone-b' },
  { name: 'Wedding Day Moment', video: mediaUrl('videos/InShot_20251122_180814090-sm.mp4'), poster: mediaUrl('videos/InShot_20251122_180814090-poster.jpg'), tone:'tone-c' },
  { name: 'Lunchpack Preparation', video: mediaUrl('videos/InShot_20251122_201354636-sm.mp4'), poster: mediaUrl('videos/InShot_20251122_201354636-poster.jpg'), tone:'' },
];
const videoReel = document.getElementById('videoReel');
videoTestimonials.forEach(v=>{
  const el = document.createElement('div');
  el.className = `media-frame reel-item ${v.tone}`;
  el.innerHTML = v.video
    ? `<video src="${v.video}"${v.poster ? ` poster="${v.poster}"` : ''} muted loop playsinline preload="auto"></video><div class="cap"><span class="who">${v.name}</span></div>`
    : `<div class="ring"></div><span class="play-badge">${ICONS.play}</span><div class="cap">${v.name}</div>`;
  videoReel.appendChild(el);
  const reelVid = el.querySelector('video');
  if(reelVid) bindMediaSkeleton(el, reelVid);
});
// Autoplay each clip only while it's actually in view (muted, so
// autoplay is allowed cross-browser); pause it once scrolled away.
const reelVideoObserver = new IntersectionObserver((entries)=>{
  entries.forEach(entry=>{
    if(entry.isIntersecting) entry.target.play().catch(()=>{});
    else entry.target.pause();
  });
}, { threshold: 0.5 });
videoReel.querySelectorAll('video').forEach(v=> reelVideoObserver.observe(v));

/* ============================================================
   TESTIMONIAL QUOTES
============================================================ */
const testimonials = [
  { quote: 'The cake didn\'t just look expensive, it tasted like it too. Guests kept asking who made it.', name:'Ifeoma A.', event:'Wedding Reception, Lekki' },
  { quote: 'We ordered small chops for 150 guests and everything arrived hot, on time, beautifully packed.', name:'Tunde O.', event:'Corporate Launch' },
];
const testimonialGrid = document.getElementById('testimonialGrid');
// .t-grid defaults to 3 columns (shared with gallery.html's larger
// set) — with just 2 cards here that leaves a lopsided empty column,
// so scope a centered 2-up layout via a modifier class instead of
// touching the shared rule.
testimonialGrid.classList.toggle('t-grid--pair', testimonials.length === 2);
testimonials.forEach(t=>{
  const el = document.createElement('div');
  el.className = 't-card';
  el.innerHTML = `<span class="quote-mark">&ldquo;</span><p>${t.quote}</p>
    <div class="who"><div><div class="name">${t.name}</div><div class="event">${t.event}</div></div></div>`;
  testimonialGrid.appendChild(el);
});

/* ============================================================
   ORDER DATE RESTRICTION — every "Date Needed" field on the site is
   three dropdowns (day / month / year) instead of a native date input.
   A calendar wheel made the window invisible: the customer could scroll
   to a date that had already passed and only be told off at submit. The
   dropdowns cannot offer one.

   The window is: today at the earliest, six months out at the most.

   "Today" is read in Africa/Lagos, not on the visitor's device. A phone
   set to another timezone would otherwise disagree with the kitchen
   about which day it is — the bakery is in Lagos, so Lagos decides.
   Africa/Lagos is UTC+1 all year, no DST, but the timezone is asked for
   by name rather than assumed.

   The hidden input each picker drives still carries a plain YYYY-MM-DD,
   which is what the existing validation, the WhatsApp message and the
   order body already read.
============================================================ */
const ORDER_TIMEZONE = 'Africa/Lagos';
const MAX_ORDER_MONTHS = 6;
const MONTH_NAMES = ['January','February','March','April','May','June',
                     'July','August','September','October','November','December'];

function isoFromUTC(d){
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

// en-CA formats as YYYY-MM-DD, the same shape the pickers and the
// server already use, so no reassembly is needed.
function lagosDateISO(daysAhead = 0){
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: ORDER_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  if(!daysAhead) return today;
  const [y, m, d] = today.split('-').map(Number);
  return isoFromUTC(new Date(Date.UTC(y, m - 1, d + daysAhead)));
}

function minOrderDate(daysAhead = 0){
  return lagosDateISO(daysAhead);
}

// Today + six months, clamped to the last day of the target month so
// 31 August becomes 28/29 February rather than spilling into March.
function maxOrderDate(){
  const [y, m, d] = lagosDateISO().split('-').map(Number);
  const target = m - 1 + MAX_ORDER_MONTHS;
  const lastDay = new Date(Date.UTC(y, target + 1, 0)).getUTCDate();
  return isoFromUTC(new Date(Date.UTC(y, target, Math.min(d, lastDay))));
}

function daysInMonth(y, m){
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/* A compact replacement for a native <select>: a button showing the
   current choice plus a popup list capped at `rows` visible options, the
   rest scrolling. A native select opens a list as long as its option
   count, which on a phone filled the screen.

   The <select> itself stays in the DOM, hidden, as the value store — so
   every .value read, form reset and change listener elsewhere on the page
   behaves exactly as it did before. The button face is repainted only
   when something calls paint(), never by rebuilding the list inside the
   tapped button's own click handler (that is what used to make an iPhone
   drop the next tap). */
function initListSelect({ el, btn, list, rows = 4 }){
  if(!el || !btn || !list) return null;

  list.style.maxHeight = `${rows * 34}px`;

  function paint(){
    const sel = el.options[el.selectedIndex];
    btn.textContent = sel ? sel.textContent : '';
    btn.classList.toggle('ds-placeholder', !sel || !sel.value);
    // A disabled select (Wedding locks the finish to Fondant) has to look
    // disabled on the button, since the select itself is now invisible.
    btn.disabled = !!el.disabled;
    Array.from(list.querySelectorAll('button[data-v]')).forEach(b=>{
      b.setAttribute('aria-selected', b.dataset.v === el.value ? 'true' : 'false');
    });
  }

  function rebuild(){
    list.innerHTML = Array.from(el.options).map(o=>
      `<button type="button" role="option" data-v="${o.value}" aria-selected="${o.value === el.value}">${o.textContent}</button>`
    ).join('');
    paint();
  }

  function close(){
    if(list.hidden) return;
    list.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  }

  function open(){
    rebuild();
    // Drop up instead of down when the field sits near the bottom of the
    // screen, which is the usual case inside the scrolling checkout panel.
    const r = btn.getBoundingClientRect();
    list.classList.toggle('ds-up', (window.innerHeight - r.bottom) < (rows * 34 + 34));
    list.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    const picked = list.querySelector('[aria-selected="true"]');
    if(picked) picked.scrollIntoView({ block: 'nearest' });
  }

  btn.addEventListener('click', ()=>{ if(btn.disabled) return; if(list.hidden) open(); else close(); });
  list.addEventListener('click', (e)=>{
    const item = e.target.closest('button[data-v]');
    if(!item) return;
    el.value = item.dataset.v;
    // Dispatch first so any change handler (occasion rules, date window)
    // has finished adjusting the value, then paint what it settled on.
    el.dispatchEvent(new Event('change'));
    paint();
    close();
  });
  // Taps anywhere else close it. The opening tap lands inside the wrapper,
  // so this does not immediately undo the open.
  document.addEventListener('click', (e)=>{
    if(!list.hidden && !list.parentNode.contains(e.target)) close();
  });
  document.addEventListener('keydown', (e)=>{ if(e.key === 'Escape') close(); });

  rebuild();
  return { paint, rebuild, open, close, box: list.parentNode };
}

/* One call per field: finds the <select>, builds the button and the list
   around it, and hides the select in place. The select keeps its id and
   stays in the DOM as the value store, so nothing that reads .value or
   listens for change has to know this happened.

   field with a <select> in it   ->   mountListSelect({ id: 'cakeFinish' });

   The wrapper is returned as .box, so validation can ring the visible
   control instead of the hidden select. */
function mountListSelect({ id, el, rows = 4 }){
  const select = el || (id ? document.getElementById(id) : null);
  if(!select) return null;
  // Mounting twice would stack a second button over the first.
  if(select.dataset.dsMounted) return select.dsPicker || null;

  const label = select.getAttribute('aria-label') || '';

  const wrap = document.createElement('div');
  wrap.className = 'ds-sel';

  const btn = document.createElement('button');
  btn.type = 'button'; // never a submit button, even inside a form
  btn.className = 'ds-sel-btn';
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  if(label) btn.setAttribute('aria-label', label);
  // A <label for> has to name the visible control, not the hidden select,
  // or tapping the label does nothing.
  if(select.id) btn.id = `${select.id}-btn`;

  const list = document.createElement('div');
  list.className = 'ds-sel-list';
  list.setAttribute('role', 'listbox');
  if(label) list.setAttribute('aria-label', label);
  list.hidden = true;

  select.parentNode.insertBefore(wrap, select);
  wrap.append(btn, list, select);
  select.classList.add('ds-sel-native');
  select.setAttribute('tabindex', '-1');
  select.setAttribute('aria-hidden', 'true');
  select.dataset.dsMounted = '1';

  const picker = initListSelect({ el: select, btn, list, rows });
  select.dsPicker = picker;
  return picker;
}

/* Builds one day / month / year trio and keeps a hidden input in step.
   All three are compact popups: a native select listed all 31 days at
   once at the start of a month, which is what filled the screen on a
   phone, and the year is mounted too so the trio reads as one control. */
function initDateDropdowns({ dayId, monthId, yearEl, hiddenEl }){
  const dayEl = document.getElementById(dayId);
  const monthEl = document.getElementById(monthId);
  if(!dayEl || !monthEl || !yearEl || !hiddenEl) return null;

  // Re-read on every rebuild so a page left open past midnight Lagos time
  // rolls its window forward instead of still offering yesterday.
  let minISO = minOrderDate();
  let maxISO = maxOrderDate();
  let minYear = Number(minISO.slice(0, 4));
  let maxYear = Number(maxISO.slice(0, 4));
  const isoOf = (y, m, d)=> `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

  function refreshWindow(){
    minISO = minOrderDate();
    maxISO = maxOrderDate();
    minYear = Number(minISO.slice(0, 4));
    maxYear = Number(maxISO.slice(0, 4));
  }

  // Unorderable slots are omitted rather than disabled, so this picks the
  // first option that exists at all.
  function firstAvailable(el){
    const opt = Array.from(el.options).find(o=> !o.disabled);
    if(opt) el.value = opt.value;
  }

  function buildYears(){
    let html = '';
    for(let y = minYear; y <= maxYear; y++) html += `<option value="${y}">${y}</option>`;
    yearEl.innerHTML = html;
  }

  // Only months that hold an orderable day are listed. Omitting beats
  // disabling: a disabled option still makes the list long, and on a phone
  // the native picker turns that list into a full-screen wheel.
  function buildMonths(y){
    const keep = Number(monthEl.value) || Number(minISO.slice(5, 7));
    let html = '';
    for(let m = 1; m <= 12; m++){
      const usable = isoOf(y, m, daysInMonth(y, m)) >= minISO && isoOf(y, m, 1) <= maxISO;
      if(usable) html += `<option value="${m}">${MONTH_NAMES[m - 1]}</option>`;
    }
    monthEl.innerHTML = html;
    monthEl.value = String(keep);
    if(!monthEl.value) firstAvailable(monthEl);
  }

  // Same rule for days: the list starts at today when the month is the
  // current one, and runs to the end of the month otherwise.
  function buildDays(y, m){
    const keep = Number(dayEl.value) || 1;
    let html = '';
    for(let d = 1; d <= daysInMonth(y, m); d++){
      const iso = isoOf(y, m, d);
      if(iso >= minISO && iso <= maxISO) html += `<option value="${d}">${d}</option>`;
    }
    dayEl.innerHTML = html;
    dayEl.value = String(keep);
    if(!dayEl.value) firstAvailable(dayEl);
  }

  function sync(){
    const y = Number(yearEl.value), m = Number(monthEl.value), d = Number(dayEl.value);
    hiddenEl.value = (y && m && d) ? isoOf(y, m, d) : '';
  }

  const dayPicker = mountListSelect({ el: dayEl, rows: 4 });
  const monthPicker = mountListSelect({ el: monthEl, rows: 4 });
  const yearPicker = mountListSelect({ el: yearEl, rows: 4 });

  function paintFaces(){
    if(dayPicker) dayPicker.paint();
    if(monthPicker) monthPicker.paint();
    if(yearPicker) yearPicker.paint();
  }

  function setFromISO(iso){
    yearEl.value = iso.slice(0, 4);
    buildMonths(Number(yearEl.value));
    monthEl.value = String(Number(iso.slice(5, 7)));
    buildDays(Number(yearEl.value), Number(iso.slice(5, 7)));
    dayEl.value = String(Number(iso.slice(8, 10)));
    if(!dayEl.value) firstAvailable(dayEl);
    sync();
    paintFaces();
  }

  function applyDefault(){
    setFromISO(lagosDateISO(1)); // tomorrow, so the common case is one less tap
  }

  // Moves the window to the current Lagos day and keeps whatever the
  // customer already picked as long as it is still inside the window.
  function refresh(){
    const prev = hiddenEl.value;
    refreshWindow();
    buildYears();
    const keep = (prev && prev >= minISO && prev <= maxISO) ? prev : lagosDateISO(1);
    setFromISO(keep);
  }

  refresh();

  yearEl.addEventListener('change', ()=>{
    buildMonths(Number(yearEl.value));
    buildDays(Number(yearEl.value), Number(monthEl.value));
    sync();
    paintFaces();
  });
  monthEl.addEventListener('change', ()=>{
    buildDays(Number(yearEl.value), Number(monthEl.value));
    sync();
    paintFaces();
  });
  dayEl.addEventListener('change', ()=>{
    sync();
    paintFaces();
  });

  return { reset: applyDefault, sync, refresh };
}

const cakeDatePicker = initDateDropdowns({
  dayId: 'cakeDateDay',
  monthId: 'cakeDateMonth',
  yearEl: document.getElementById('cakeDateYear'),
  hiddenEl: document.getElementById('cakeDate'),
});
const checkoutDatePicker = initDateDropdowns({
  dayId: 'checkoutDateDay',
  monthId: 'checkoutDateMonth',
  yearEl: document.getElementById('checkoutDateYear'),
  hiddenEl: document.getElementById('checkoutDate'),
});

// Coming back to a tab that was left open overnight re-reads Lagos "today"
// and slides the six-month window forward.
document.addEventListener('visibilitychange', ()=>{
  if(document.hidden) return;
  if(cakeDatePicker) cakeDatePicker.refresh();
  if(checkoutDatePicker) checkoutDatePicker.refresh();
});

/* ============================================================
   CAKE DESIGN GALLERY MODAL — cake-category photos, filtered out of
   GALLERY_ITEMS (gallery-data.js, shared with gallery.html so nothing
   is duplicated). Has its own filter tabs (the cake-only subset of
   the real gallery's categories) and auto-picks the matching one when
   the occasion field already narrows it down — Wedding opens straight
   into "Wedding Cakes", Anniversary into "Anniversary" — so the user
   isn't stuck rebrowsing everything they already told the form.
   Renders in batches with the same lazy-load pattern as the real
   gallery, appended as the user scrolls the modal itself near its
   bottom.
============================================================ */
const OCCASION_TO_CAKE_FILTER = { Wedding: 'Wedding Cakes', 'Bridal Shower': 'Wedding Cakes', Anniversary: 'Anniversary' };
const CGM_BATCH_SIZE = 24;
let cgmActiveFilter = 'All';
let cgmItems = [];
let cgmRendered = 0;

function cgmItemsForFilter(filter){
  return filter === 'All'
    ? GALLERY_ITEMS.filter(item => CAKE_FILTER_CATEGORIES.includes(item.category))
    : GALLERY_ITEMS.filter(item => item.category === filter);
}

const cgmImageObserver = new IntersectionObserver((entries)=>{
  entries.forEach(entry=>{
    if(!entry.isIntersecting) return;
    const img = entry.target;
    img.src = img.dataset.src;
    delete img.dataset.src;
    cgmImageObserver.unobserve(img);
  });
}, { rootMargin: '400px 0px' });

const cgmGrid = document.getElementById('cgmGrid');
const cgmSentinel = document.getElementById('cgmSentinel');
const cgmFilters = document.getElementById('cgmFilters');

function cgmLoadMore(){
  const next = cgmItems.slice(cgmRendered, cgmRendered + CGM_BATCH_SIZE);
  next.forEach(item=>{
    const tile = document.createElement('div');
    tile.className = 'cgm-tile';
    tile.innerHTML = `<div class="media-frame"><img data-src="${item.image}" alt="${escapeHtml(item.caption || 'Cake design')}"></div>`;
    cgmGrid.appendChild(tile);
    const media = tile.querySelector('.media-frame');
    const img = tile.querySelector('img');
    bindMediaSkeleton(media, img);
    cgmImageObserver.observe(img);
  });
  cgmRendered += next.length;
}

function cgmResetGrid(filter){
  cgmActiveFilter = filter;
  cgmItems = cgmItemsForFilter(filter);
  cgmRendered = 0;
  cgmGrid.innerHTML = '';
  cgmFilters.querySelectorAll('.gal-filter').forEach(b=> b.classList.toggle('active', b.dataset.filter === filter));
  cgmLoadMore();
}

const cgmFilterCounts = { All: cgmItemsForFilter('All').length };
CAKE_FILTER_CATEGORIES.forEach(cat=>{ cgmFilterCounts[cat] = cgmItemsForFilter(cat).length; });
['All', ...CAKE_FILTER_CATEGORIES].forEach(cat=>{
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'gal-filter';
  btn.dataset.filter = cat;
  btn.innerHTML = `${cat} <span class="gf-count">${cgmFilterCounts[cat]}</span>`;
  btn.addEventListener('click', ()=>{ if(cat !== cgmActiveFilter) cgmResetGrid(cat); });
  cgmFilters.appendChild(btn);
});
const syncCgmFilters = initScrollableFilters(cgmFilters);

const cgmScrollObserver = new IntersectionObserver((entries)=>{
  entries.forEach(entry=>{
    if(entry.isIntersecting && cgmRendered < cgmItems.length) cgmLoadMore();
  });
}, { rootMargin: '300px 0px' });
cgmScrollObserver.observe(cgmSentinel);

const cakeGalleryModal = document.getElementById('cakeGalleryModal');
document.getElementById('cakeGalleryOpenBtn').addEventListener('click', ()=>{
  const targetFilter = OCCASION_TO_CAKE_FILTER[cakeOccasionEl.value] || 'All';
  if(targetFilter !== cgmActiveFilter || !cgmRendered) cgmResetGrid(targetFilter);
  openModal(cakeGalleryModal);
  syncCgmFilters(); // the panel's width is only settled once it's open
});
document.getElementById('cakeGalleryClose').addEventListener('click', ()=> closeModal(cakeGalleryModal));
document.getElementById('cakeGalleryBackdrop').addEventListener('click', ()=> closeModal(cakeGalleryModal));
document.addEventListener('keydown', (e)=>{ if(e.key === 'Escape' && cakeGalleryModal.classList.contains('open')) closeModal(cakeGalleryModal); });

// Which layer counts are available for each cake size (inches).
const INCH_LAYER_OPTIONS = { '6': [3], '8': [3, 4, 5], '10': [3, 4, 5], '12': [3], '14': [3] };
const CAKE_INCHES = ['6', '8', '10', '12', '14'];

const tierSelectEl = document.getElementById('tierSelect');
const tierConfigEl = document.getElementById('tierConfig');
const tierOpt4 = document.getElementById('tierOpt4');
const tierOpt5plus = document.getElementById('tierOpt5plus');
const tierOptCustom = document.getElementById('tierOptCustom');
const tierCustomCheckbox = document.getElementById('tierCustomCheckbox');
const tierCustomField = document.getElementById('tierCustomField');
const tierCustomCount = document.getElementById('tierCustomCount');
const birthdayTierNote = document.getElementById('birthdayTierNote');
const cakeOccasionEl = document.getElementById('cakeOccasion');
const cakeOccasionPicker = mountListSelect({ el: cakeOccasionEl, rows: 5 });
const MAX_CUSTOM_TIERS = 20;

// Anniversary cakes start at 8" — a 6" is too small for that occasion.
function allowedCakeInches(){
  return cakeOccasionEl.value === 'Anniversary' ? CAKE_INCHES.filter(i=> i !== '6') : CAKE_INCHES;
}

function buildTierRow(index){
  const row = document.createElement('div');
  row.className = 'tier-row';
  row.dataset.index = index;
  // The layers picker is hidden from customers — each size now uses its
  // default layer count (the first entry in INCH_LAYER_OPTIONS). The
  // select stays in the DOM so validation and the WhatsApp message keep
  // carrying a real value.
  row.innerHTML = `
    <span class="tier-row-label">Step ${index}</span>
    <div class="field">
      <label for="tierInches-${index}">Inches</label>
      <select id="tierInches-${index}" class="tier-inches">
        <option value="">Select inches</option>
        ${allowedCakeInches().map(i=> `<option value="${i}">${i}"</option>`).join('')}
      </select>
    </div>
    <div class="field" hidden>
      <select id="tierLayers-${index}" class="tier-layers" tabindex="-1" aria-hidden="true">
        <option value="">Select inches first</option>
      </select>
    </div>`;
  const inchesSel = row.querySelector('.tier-inches');
  const layersSel = row.querySelector('.tier-layers');
  inchesSel.addEventListener('change', ()=>{
    const opts = INCH_LAYER_OPTIONS[inchesSel.value] || [];
    layersSel.innerHTML = opts.length
      ? opts.map(l=> `<option value="${l}">${l}</option>`).join('')
      : `<option value="">Select inches first</option>`;
    layersSel.value = opts.length ? String(opts[0]) : '';
  });
  // Inches is a mounted dropdown like the rest of the form. The label has to
  // follow the button, since the native select is hidden after mounting.
  if(mountListSelect({ el: inchesSel })) row.querySelector('label[for]').htmlFor = `${inchesSel.id}-btn`;
  return row;
}

// Inserts a single tier's row in numeric order without touching the
// others, so inches/layers already picked for other selected tiers
// survive regardless of click order.
function addTierRow(tierNumber){
  if(tierConfigEl.querySelector(`.tier-row[data-index="${tierNumber}"]`)) return;
  const row = buildTierRow(tierNumber);
  const existingRows = Array.from(tierConfigEl.querySelectorAll('.tier-row'));
  const nextRow = existingRows.find(r=> Number(r.dataset.index) > tierNumber);
  if(nextRow) tierConfigEl.insertBefore(row, nextRow);
  else tierConfigEl.appendChild(row);
}

// The full set of tier numbers that should currently have a row —
// one per checked preset (1/2/3/4/5+). Custom deliberately never
// contributes a row: it's for orders too open-ended to spec inches/
// layers for up front, so it only collects a tier/step count and
// gets flagged as a custom order in the WhatsApp message instead
// (see formatCakeLines()).
function getDesiredTierNumbers(){
  const numbers = new Set();
  tierSelectEl.querySelectorAll('.tier-option input[data-count]:checked').forEach(input=>{
    numbers.add(Number(input.dataset.count));
  });
  return numbers;
}

// Reconciles rendered tier-rows with the desired set — removes rows no
// longer wanted by anything, adds rows newly wanted, and leaves the rest
// (and whatever inches/layers were already picked in them) untouched.
function syncTierRows(){
  const desired = getDesiredTierNumbers();
  Array.from(tierConfigEl.querySelectorAll('.tier-row')).forEach(row=>{
    if(!desired.has(Number(row.dataset.index))) row.remove();
  });
  Array.from(desired).sort((a,b)=> a - b).forEach(n=> addTierRow(n));
}

const tierOpt1 = document.getElementById('tierOpt1');
const tierOpt2 = document.getElementById('tierOpt2');
const tierOpt3 = document.getElementById('tierOpt3');
const ALL_TIER_OPTS = [tierOpt1, tierOpt2, tierOpt3, tierOpt4, tierOpt5plus, tierOptCustom];
const cakeInscriptionLabel = document.getElementById('cakeInscriptionLabel');
const cakeInscriptionEl = document.getElementById('cakeInscription');
const cakeFinishEl = document.getElementById('cakeFinish');
const cakeFinishPicker = mountListSelect({ el: cakeFinishEl, rows: 5 });
const cakeFlavorEl = document.getElementById('cakeFlavor');
const cakeFlavorPicker = mountListSelect({ el: cakeFlavorEl, rows: 5 });

// Which preset tier counts (or 'custom') are pickable for a given
// occasion — no entry here means no restriction. Every disallowed tier
// gets unchecked below, not just the ones a given occasion happens to
// restrict, so switching occasions always leaves a clean slate rather
// than a leftover selection from before.
const TIER_RULES = {
  Birthday: { allow: [1, 2, 3], note: 'Birthday cakes are available in 1–3 steps.' },
  Wedding: { allow: ['custom'], note: "Wedding cakes are fully bespoke — choose Custom and we'll confirm the exact tier count with you on WhatsApp." },
};

let cakeFinishPrevValue = '';

function applyOccasionRules(){
  const occasion = cakeOccasionEl.value;
  const rule = TIER_RULES[occasion];

  birthdayTierNote.textContent = rule ? rule.note : '';
  birthdayTierNote.style.display = rule ? 'block' : 'none';

  ALL_TIER_OPTS.forEach(opt=>{
    const input = opt.querySelector('input');
    const isCustomOpt = input === tierCustomCheckbox;
    const key = isCustomOpt ? 'custom' : Number(input.dataset.count);
    const allowed = !rule || rule.allow.includes(key);
    opt.classList.toggle('tier-option--disabled', !allowed);
    input.disabled = !allowed;
    // Every occasion switch clears whatever tier was picked before,
    // allowed under the new occasion or not — carrying a selection
    // over across occasions is more confusing than making the user
    // re-pick it, and it's what keeps this a true single-select.
    if(input.checked){
      input.checked = false;
      opt.classList.remove('selected');
      if(isCustomOpt){
        tierCustomField.style.display = 'none';
        tierCustomCount.value = '';
      }
    }
  });
  syncTierRows();

  // Wedding cake wording is almost always just initials on the topper
  // (e.g. "J & A"), not a full message, so relabel the field instead of
  // adding a second, wedding-only input.
  const isWedding = occasion === 'Wedding';
  cakeInscriptionLabel.textContent = isWedding ? 'Initials on Cake' : 'Inscription / Wording on Cake';
  cakeInscriptionEl.placeholder = isWedding ? 'e.g. J & A' : 'e.g. Happy 30th, Ada!';

  // Wedding cakes default to (and stay) fondant, the standard finish for
  // stacked tiers — whatever was picked before is restored once the
  // occasion changes away from Wedding.
  if(isWedding){
    if(!cakeFinishEl.disabled) cakeFinishPrevValue = cakeFinishEl.value;
    cakeFinishEl.value = 'Fondant';
    cakeFinishEl.disabled = true;
  } else if(cakeFinishEl.disabled){
    cakeFinishEl.disabled = false;
    cakeFinishEl.value = cakeFinishPrevValue;
  }
  // The selects are invisible now, so their faces have to be repainted by
  // hand after the rules above move them. Painting the occasion face here,
  // rather than at each caller, also covers values set programmatically —
  // e.g. an arrival link like ?order=cake&occasion=Birthday, which sets
  // .value and dispatches change without any tap on the button.
  if(cakeOccasionPicker) cakeOccasionPicker.paint();
  if(cakeFinishPicker) cakeFinishPicker.paint();
}
cakeOccasionEl.addEventListener('change', applyOccasionRules);

// Tiers are checkboxes (not radios) so a selection can be cleared by
// re-clicking it, but only one may ever be checked at once — checking
// any of them unchecks whatever else was picked.
function selectSingleTier(chosenInput){
  ALL_TIER_OPTS.forEach(opt=>{
    const input = opt.querySelector('input');
    if(input !== chosenInput && input.checked){
      input.checked = false;
      opt.classList.remove('selected');
      if(input === tierCustomCheckbox){
        tierCustomField.style.display = 'none';
        tierCustomCount.value = '';
      }
    }
  });
}

tierSelectEl.querySelectorAll('.tier-option input[data-count]').forEach(input=>{
  input.addEventListener('change', ()=>{
    if(input.checked) selectSingleTier(input);
    input.closest('.tier-option').classList.toggle('selected', input.checked);
    syncTierRows();
  });
});

tierCustomCheckbox.addEventListener('change', ()=>{
  if(tierCustomCheckbox.checked) selectSingleTier(tierCustomCheckbox);
  tierOptCustom.classList.toggle('selected', tierCustomCheckbox.checked);
  tierCustomField.style.display = tierCustomCheckbox.checked ? 'block' : 'none';
  if(!tierCustomCheckbox.checked) tierCustomCount.value = '';
  syncTierRows();
});
tierCustomCount.addEventListener('input', syncTierRows);

const cakeDeliveryAddressField = document.getElementById('cakeDeliveryAddressField');
const cakeDeliveryAddressInput = document.getElementById('cakeDeliveryAddress');
let cakeDelivery = '';
document.querySelectorAll('#cakeDelivery .chip').forEach(c=>{
  c.addEventListener('click', ()=>{
    document.querySelectorAll('#cakeDelivery .chip').forEach(x=> x.classList.remove('active'));
    c.classList.add('active');
    cakeDelivery = c.dataset.value;
    const needsAddress = cakeDelivery === 'Delivery';
    cakeDeliveryAddressField.style.display = needsAddress ? 'block' : 'none';
    if(!needsAddress) cakeDeliveryAddressInput.value = '';
  });
});

/* ============================================================
   CAKE CART — lets one order cover more than one cake, or a cake plus
   finger foods/catering. "Add to Cart" validates and saves just the cake-specific fields (occasion
   through design) into cakeCart and clears them for a fresh cake;
   the shared fields below (delivery, name, phone) are deliberately
   left untouched since they're the same customer/order either way.
   "Checkout Now" folds whatever's currently in the form in too (if
   it's been touched), then sends every cake in cakeCart as one
   WhatsApp message. If finger foods/catering are also in the cart, the
   nav cart's "Checkout All" sends the cakes along with them instead.
============================================================ */
let cakeCart = [];
let cakeIdCounter = 0;

function cakeFormHasContent(){
  // The date is deliberately not counted: the picker now opens on
  // tomorrow, so a date alone would make an untouched form look filled
  // in and block checkout with "Please select an occasion."
  return !!(
    cakeOccasionEl.value ||
    document.querySelectorAll('#tierSelect input:checked').length ||
    document.getElementById('cakeFlavor').value
  );
}

// Validates and reads back just the per-cake fields — returns null
// (after toasting the problem) if anything required is missing.
function validateCakeFields(){
  const occasion = cakeOccasionEl.value;
  const tierInputs = Array.from(document.querySelectorAll('#tierSelect input:checked'));
  const dateEl = document.getElementById('cakeDate');
  const date = dateEl.value;
  const flavorEl = document.getElementById('cakeFlavor');
  const flavor = flavorEl.value;
  const finish = document.getElementById('cakeFinish').value;
  const inscription = document.getElementById('cakeInscription').value;
  const design = document.getElementById('cakeDesign').value;

  if(!occasion){
    showToast('Please select an occasion.');
    flagInvalidPicker(cakeOccasionPicker);
    return null;
  }
  if(!tierInputs.length){
    showToast('Please choose at least one step size.');
    flagInvalidField(tierSelectEl);
    return null;
  }
  if(!date){
    showToast('Please choose a date needed.');
    flagInvalidField(document.getElementById('cakeDateGroup'));
    return null;
  }
  if(!flavor){
    showToast('Please choose a cake flavor.');
    flagInvalidPicker(cakeFlavorPicker);
    return null;
  }
  if(date < minOrderDate()){
    showToast(`Please pick a date from ${minOrderDate()} onward — we can't schedule for a past date.`);
    flagInvalidField(document.getElementById('cakeDateGroup'));
    return null;
  }
  if(date > maxOrderDate()){
    showToast(`We take cake orders up to ${MAX_ORDER_MONTHS} months ahead — please pick an earlier date.`);
    flagInvalidField(document.getElementById('cakeDateGroup'));
    return null;
  }
  const isCustom = tierCustomCheckbox.checked;
  const customCount = Math.floor(Number(tierCustomCount.value)) || 0;
  if(isCustom && !(customCount > 0)){
    showToast('Please type how many steps for your custom option.');
    flagInvalidField(tierCustomCount);
    return null;
  }
  if(isCustom && customCount > MAX_CUSTOM_TIERS){
    showToast(`Custom orders top out at ${MAX_CUSTOM_TIERS} steps here — message us directly for anything bigger.`);
    flagInvalidField(tierCustomCount);
    return null;
  }

  const tierDetails = [];
  const tierRows = tierConfigEl.querySelectorAll('.tier-row');
  for(const row of tierRows){
    const inchesEl = row.querySelector('.tier-inches');
    const layersEl = row.querySelector('.tier-layers');
    if(!inchesEl.value || !layersEl.value){
      showToast('Please select inches for every step.');
      flagInvalidPicker(inchesEl.dsPicker);
      return null;
    }
    tierDetails.push(`Step ${row.dataset.index}: ${inchesEl.value}" — ${layersEl.value} layers`);
  }

  const tiersLabel = tierInputs.map(i=> i === tierCustomCheckbox ? `Custom (${customCount} Steps)` : i.value).join(', ');

  return { id: ++cakeIdCounter, occasion, tiersLabel, tierDetails, isCustom, customCount, date, flavor, finish, inscription, design };
}

function resetCakeFields(){
  cakeOccasionEl.value = '';
  if(cakeOccasionPicker) cakeOccasionPicker.paint();
  document.querySelectorAll('#tierSelect input[type="checkbox"]').forEach(inp=>{
    inp.checked = false;
    inp.closest('.tier-option').classList.remove('selected');
  });
  tierCustomField.style.display = 'none';
  tierCustomCount.value = '';
  tierConfigEl.innerHTML = '';
  if(cakeDatePicker) cakeDatePicker.reset();
  cakeFlavorEl.value = '';
  if(cakeFlavorPicker) cakeFlavorPicker.paint();
  cakeFinishEl.disabled = false;
  cakeFinishEl.value = '';
  document.getElementById('cakeInscription').value = '';
  document.getElementById('cakeDesign').value = '';
  applyOccasionRules();
}

/* ============================================================
   WHATSAPP MESSAGE FORMATTING

   A wa.me link carries the whole order in its URL, and encoding
   roughly doubles its length — so a big order (a dozen cakes, each
   with free-typed design notes) can grow past what WhatsApp clients
   reliably accept, and the message silently arrives truncated.

   Every message is therefore built at a detail level, and dropped to
   the next level down until it fits: 'full' (everything), 'brief'
   (drops per-tier sizing and the free-text fields), then 'summary'
   (one line per cake). The order number is in the message either way,
   and the untrimmed order is in the order sheet, so nothing is ever
   actually lost — only the WhatsApp copy gets shorter.
============================================================ */
// Measured on the URL-encoded message, since that's what the wa.me link
// actually carries: ₦, × and — expand to 6-9 characters each once encoded,
// so a message that looks short can still make a very long link.
const WA_MAX_ENCODED_CHARS = 1900;
const WA_DETAIL_LEVELS = ['full', 'brief', 'summary'];

function trimText(str, max){
  const s = String(str || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

// Calls buildLines(detail) at successively lower detail levels and
// returns the first message that fits (or the shortest one if none do).
function fitWhatsAppMessage(buildLines){
  let message = '';
  for(const detail of WA_DETAIL_LEVELS){
    message = buildLines(detail).filter(l=> l !== null && l !== undefined).join('\n');
    if(encodeURIComponent(message).length <= WA_MAX_ENCODED_CHARS) break;
  }
  return message;
}

// One cake as a single plain-text line for the order log / admin page.
function cakeLogText(c){
  return [
    `${c.occasion} cake, ${c.tiersLabel}, ${c.flavor}, needed ${c.date}`,
    c.tierDetails.length ? `sizes: ${c.tierDetails.join('; ')}` : '',
    c.isCustom ? `CUSTOM ORDER (${c.customCount} steps)` : '',
    c.finish ? `finish: ${c.finish}` : '',
    c.inscription ? `inscription: ${c.inscription}` : '',
    c.design ? `design: ${c.design}` : ''
  ].filter(Boolean).join(' | ');
}

function formatCakeLines(cake, index, total, detail){
  const label = total > 1 ? `*Cake ${index + 1}*` : `*Cake*`;
  if(detail === 'summary'){
    return [`${label} — ${cake.occasion}, ${cake.tiersLabel}, ${cake.date}, ${cake.flavor}`];
  }
  return [
    label,
    `Occasion: ${cake.occasion}`,
    `Steps: ${cake.tiersLabel}`,
    ...(detail === 'full' ? cake.tierDetails.map(t=> `   ${t}`) : []),
    cake.isCustom ? `CUSTOM ORDER (${cake.customCount} steps) — confirm sizing, design and price directly` : null,
    `Date: ${cake.date}`,
    `Flavor: ${cake.flavor}`,
    detail === 'full' && cake.finish ? `Finish: ${cake.finish}` : null,
    detail === 'full' && cake.inscription ? `Inscription: ${trimText(cake.inscription, 120)}` : null,
    detail === 'full' && cake.design ? `Design: ${trimText(cake.design, 200)}` : null,
  ].filter(Boolean);
}

document.getElementById('cakeAddAnotherBtn').addEventListener('click', ()=>{
  const cake = validateCakeFields();
  if(!cake) return;
  cakeCart.push(cake);
  resetCakeFields();
  refreshCartUI();
  showToast(`Cake added to your cart (${cakeCart.length} cake${cakeCart.length === 1 ? '' : 's'}), add more or check out when ready.`);
});

// Validates and sends the queued cake(s) via WhatsApp — shared by the
// Cakes section's own "Checkout Now" button and by the nav cart's
// "Checkout All", which falls through to this when the cart holds
// only cakes (cakes have no fixed price, so the generic FF/Catering
// checkout modal can't handle them — see CART_SOURCES.cake above).
function finalizeCakeOrder(){
  // Fold the current form into the cart too, unless it's untouched
  // and there's already at least one cake queued up — in that case
  // this click is purely "I'm done, check out" for what's already
  // been added via "Add to Cart".
  if(cakeFormHasContent() || cakeCart.length === 0){
    const cake = validateCakeFields();
    if(!cake) return;
    cakeCart.push(cake);
    resetCakeFields();
    refreshCartUI();
  }

  for (const c of cakeCart) {
    if (c.date < minOrderDate()) {
      showToast(`Please re-pick the date for your ${c.tiersLabel} cake — it is now past due.`);
      flagInvalidField(document.getElementById('cakeDateGroup'));
      return;
    }
  }

  const nameEl = document.getElementById('cakeName');
  const phoneEl = document.getElementById('cakePhone');
  const name = nameEl.value;
  const phone = phoneEl.value;
  const deliveryAddress = cakeDeliveryAddressInput.value.trim();

  if(!cakeDelivery){
    showToast('Please choose a delivery method.');
    flagInvalidField(document.getElementById('cakeDelivery'));
    return;
  }
  if(!name){
    showToast('Please enter your name.');
    flagInvalidField(nameEl);
    return;
  }
  if(!phone){
    showToast('Please enter your WhatsApp number.');
    flagInvalidField(phoneEl);
    return;
  }
  if(!isValidPhone(phone)){
    showToast('Please enter a valid WhatsApp number.');
    flagInvalidField(phoneEl);
    return;
  }
  if(cakeDelivery === 'Delivery' && !deliveryAddress){
    showToast('Please add your delivery location.');
    flagInvalidField(cakeDeliveryAddressInput);
    return;
  }

  const orderNo = generateOrderNumber(name);

  const message = fitWhatsAppMessage((detail)=> [
    `*CAKE ORDER*`,
    `No. ${orderNo}`,
    ``,
    ...cakeCart.flatMap((cake, i, arr)=> [...formatCakeLines(cake, i, arr.length, detail), ``]),
    `${cakeDelivery}${deliveryAddress ? `, ${deliveryAddress}` : ''}`,
    ``,
    `${name}, ${phone}`,
  ]);

  const cakeOrderBody = {
    orderNumber: orderNo,
    orderType: 'Cake',
    name, phone,
    delivery: cakeDelivery,
    address: deliveryAddress,
    dateNeeded: cakeCart.map(c=> c.date).join(' | '),
    items: cakeCart.map(cakeLogText).join('\n'),
    // One invoice line per cake; every cake is bespoke, so price is null
    // and the invoice prints "Price via WhatsApp" instead of ₦0.
    lines: invoiceLines(cakeCart.map(cake=>({
      d: `${cake.occasion} cake, ${cake.tiersLabel}, ${cake.flavor}`,
      q: 1,
      p: null,
      // Tells the Worker this line is priced by the order's spec key,
      // not by its description (R3.4d).
      cake: true
    }))),
    total: '',
    notes: '',
    // Only when the order is a single cake: spec_key is one key per order,
    // and a multi-cake order has no single configuration to match.
    specKey: cakeCart.length === 1 ? cakeSpecKey(cakeCart[0]) : null
  };
  lastOrderMessage = message;
  // Same gate as the mixed checkout: a refused cake order must not vanish
  // silently. The body is kept so the gate can resend it unchanged.
  logOrder(cakeOrderBody, (err, info)=>{
    if(!err) return;
    if(info && info.limited){ showOrderGate(cakeOrderBody); return; }
  });

  const opened = openWhatsApp(message);
  showToast(opened
    ? `Opening WhatsApp — your order no. is ${orderNo}`
    : `Order no. ${orderNo} — taking you to WhatsApp…`);
  cakeCart = [];
  refreshCartUI();
}

document.getElementById('cakeForm').addEventListener('submit', (e)=>{
  e.preventDefault();
  finalizeCakeOrder();
});

/* ============================================================
   FINGER FOOD MENU — data-driven
   Small Chops and Chin Chin are cascading composites: the item
   shows just its option buttons by default, and a quantity
   stepper only appears once a specific variant is chosen. Meat Pie
   is a simple always-visible qty-stepper row. Cake Slices take a
   flavour and an explicit Add to Cart instead — one cart line per
   flavour, adjusted in the cart.
============================================================ */
const CAKE_SLICE_FLAVOURS = ['Red Velvet', 'Chocolate', 'Vanilla', 'Cookies & Cream', 'Triple Delight'];

const SMALL_CHOPS_VARIANTS = [
  { id:'sc-plate-standard', type:'Plate', style:'Standard', name:'Small Chops — Plate (Standard)', unit:'plate', price:2500, contents:'1 Spring roll, 1 Samosa, 5 puff-puff & 1 chicken' },
  { id:'sc-plate-classic', type:'Plate', style:'Classic', name:'Small Chops — Plate (Classic)', unit:'plate', price:4000, contents:'2 Spring rolls, 2 Samosa, 10 puff-puff & 1 chicken' },
  { id:'sc-tray-standard', type:'Tray', style:'Standard', name:'Small Chops — Tray (Standard)', unit:'tray', price:13000, contents:'5 Spring rolls, 5 Samosa, 25 puff-puff & 5 chicken' },
  { id:'sc-tray-classic', type:'Tray', style:'Classic', name:'Small Chops — Tray (Classic)', unit:'tray', price:25000, contents:'10 Spring rolls, 10 Samosa, 50 puff-puff & 10 chicken' },
];
const CHIN_CHIN_VARIANTS = [
  { id:'cc-standard', name:'Chin Chin — Standard Pack', unit:'1 litre pack', price:2000 },
  { id:'cc-bucket', name:'Chin Chin — Bucket', unit:'bucket', price:15000 },
];
const fingerFoodMenu = [
  { id:'meat-pie', name:'Meat Pie', desc:'Buttery pastry, seasoned minced meat', unit:'piece', price:1000 },
  { id:'cake-slices', name:'Cake Slices', desc:'Delicious cake slices for any occasion', unit:'slice', price:3500, needsFlavour:true },
];
const ALL_FF_ITEMS = [...SMALL_CHOPS_VARIANTS, ...CHIN_CHIN_VARIANTS, ...fingerFoodMenu];

const ffState = {};
const ffWidgets = [];
// Cake Slices are the one finger food sold in flavours, and a customer may
// want several flavours at once, each in its own quantity — so they are
// counted per flavour instead of as a single number, and each flavour is
// its own cart line.
const cakeSliceQty = {};
CAKE_SLICE_FLAVOURS.forEach(f=>{ cakeSliceQty[f] = 0; });
ALL_FF_ITEMS.forEach(item=>{ ffState[item.id] = 0; });

const fingerFoodList = document.getElementById('fingerFoodList');

/* ============================================================
   FINGER FOOD PREVIEW — the round "see it" button beside each dish
   name opens one shared photo viewer. Small Chops reuses the gallery's
   Small Chops photos; Cake Slices reuses the first-visit popup's
   photos. Chin Chin and Meat Pie have no photos yet, so they show the
   "ask us on WhatsApp" fallback instead of a broken frame.
============================================================ */
const FF_PEEK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.6"/></svg>';

const FF_PREVIEWS = {
  'small-chops': { title:'Small Chops', images: GALLERY_ITEMS.filter(g=> g.category === 'Small Chops' && g.image).slice(0, 6).map(g=> g.image) },
  'chin-chin': { title:'Chin Chin', images: [] },
  'meat-pie': { title:'Meat Pie', images: [] },
  'cake-slices': { title:'Cake Slices', images: (NEWS_ITEMS.find(n=> n.title === 'Cake Slices') || { images: [] }).images },
};

const ffPreviewModal = document.getElementById('ffPreviewModal');
const ffPreviewTitle = document.getElementById('ffPreviewTitle');
const ffPreviewGrid = document.getElementById('ffPreviewGrid');
const ffPreviewEmpty = document.getElementById('ffPreviewEmpty');
const ffPreviewWa = document.getElementById('ffPreviewWa');

function openFfPreview(key){
  const preview = FF_PREVIEWS[key];
  if(!preview) return;
  const hasImages = preview.images.length > 0;
  ffPreviewTitle.textContent = preview.title;
  ffPreviewGrid.innerHTML = preview.images.map(src=>
    `<div class="media-frame"><img src="${src}" alt="${escapeHtml(preview.title)}" loading="lazy"></div>`
  ).join('');
  ffPreviewGrid.querySelectorAll('.media-frame').forEach(frame=> bindMediaSkeleton(frame, frame.querySelector('img')));
  ffPreviewGrid.hidden = !hasImages;
  ffPreviewEmpty.hidden = hasImages;
  if(!hasImages) ffPreviewWa.href = waLink(`Hi La Crème, please send me photos of the ${preview.title} before I order.`);
  closeFfPeekCallout();
  openModal(ffPreviewModal);
}

function closeFfPeekCallout(){
  document.querySelectorAll('.ff-peek-toast').forEach(el=> el.remove());
  document.querySelectorAll('.ff-peek.is-highlighted').forEach(el=> el.classList.remove('is-highlighted'));
}

/* One-time nudge, the first time a dish is actually chosen: the dish's
   preview button lights up the way the cart icon does, with a small
   toast pointing at it. Tapping the toast, or 8s, clears both. */
const FF_PEEK_HINT_KEY = 'lcFfPeekHintSeen';
function maybeShowFfPeekCallout(itemEl){
  let seen = false;
  try { seen = sessionStorage.getItem(FF_PEEK_HINT_KEY) === '1'; } catch(e){}
  if(seen) return;
  try { sessionStorage.setItem(FF_PEEK_HINT_KEY, '1'); } catch(e){}
  const btn = itemEl.querySelector('.ff-peek');
  const wrap = btn && btn.parentElement;
  if(!wrap) return;
  closeFfPeekCallout();
  btn.classList.add('is-highlighted');
  const toast = document.createElement('span');
  toast.className = 'ff-peek-toast';
  toast.textContent = 'Tap to see photos';
  toast.addEventListener('click', closeFfPeekCallout);
  wrap.appendChild(toast);
  setTimeout(()=>{ if(toast.isConnected) closeFfPeekCallout(); }, 8000);
}

document.getElementById('ffPreviewClose').addEventListener('click', ()=> closeModal(ffPreviewModal));
document.getElementById('ffPreviewBackdrop').addEventListener('click', ()=> closeModal(ffPreviewModal));
document.addEventListener('keydown', (e)=>{ if(e.key === 'Escape' && ffPreviewModal.classList.contains('open')) closeModal(ffPreviewModal); });

fingerFoodList.addEventListener('click', (e)=>{
  const btn = e.target.closest('.ff-peek');
  if(btn) openFfPreview(btn.dataset.preview);
});

/* Small Chops: Plate/Tray -> Style -> Qty */
function buildSmallChopsItem(){
  const wrap = document.createElement('div');
  wrap.className = 'menu-item has-extra';
  wrap.innerHTML = `
    <div class="m-top">
      <div class="m-body">
        <div class="m-head">
          <h4>Small Chops</h4>
          <span class="ff-peek-wrap"><button type="button" class="ff-peek" data-preview="small-chops" aria-label="See what Small Chops look like" aria-haspopup="dialog">${FF_PEEK_ICON}</button></span>
        </div>
        <p>Puff puff, spring rolls &amp; samosa, choose plate or tray</p>
      </div>
    </div>
    <div class="m-extra sc-picker-row">
      <div data-role="type-block">
        <span class="m-extra-label">Plate or Tray?</span>
        <div class="liter-chips" data-role="type">
          <button type="button" class="liter-chip" data-value="Plate">Plate</button>
          <button type="button" class="liter-chip" data-value="Tray">Tray</button>
        </div>
      </div>
      <div data-role="style-wrap" style="display:none;">
        <span class="m-extra-label">Style</span>
        <div class="liter-chips" data-role="style"></div>
        <p class="form-note sc-note" data-role="note" style="display:none;"></p>
      </div>
    </div>
    <div class="m-extra" data-role="qty-wrap" style="display:none;">
      <div class="m-qty-row">
        <div class="m-price" data-role="price"></div>
        <div class="qty-with-label"><span class="qty-label">Quantity</span><div class="qty-control">
          <button type="button" aria-label="Decrease" data-act="dec">−</button>
          <span class="qty-val" data-role="qty-val">0</span>
          <button type="button" aria-label="Increase" data-act="inc">+</button>
        </div></div>
      </div>
    </div>`;

  const typeWrap = wrap.querySelector('[data-role="type"]');
  const styleWrap = wrap.querySelector('[data-role="style-wrap"]');
  const styleChipsEl = wrap.querySelector('[data-role="style"]');
  const noteEl = wrap.querySelector('[data-role="note"]');
  const qtyWrap = wrap.querySelector('[data-role="qty-wrap"]');
  const qtyVal = wrap.querySelector('[data-role="qty-val"]');
  const priceEl = wrap.querySelector('[data-role="price"]');
  let currentVariant = null;

  // The live catalogue wins; the baked-in price is the fallback.
  const priceFor = (v)=> priceOf(v.id, v.price);
  wrap.syncPrice = ()=>{ if(currentVariant) priceEl.textContent = `${fmtPrice(priceFor(currentVariant))} / ${currentVariant.unit}`; };

  function selectVariant(variant){
    currentVariant = variant;
    priceEl.textContent = `${fmtPrice(priceFor(variant))} / ${variant.unit}`;
    qtyVal.textContent = ffState[variant.id];
    qtyWrap.style.display = 'block';
    noteEl.textContent = `Contains: ${variant.contents}`;
    noteEl.style.display = 'block';
  }

  typeWrap.querySelectorAll('.liter-chip').forEach(chip=>{
    chip.addEventListener('click', ()=>{
      typeWrap.querySelectorAll('.liter-chip').forEach(c=> c.classList.remove('selected'));
      chip.classList.add('selected');
      currentVariant = null;
      qtyWrap.style.display = 'none';
      noteEl.style.display = 'none';
      const variants = SMALL_CHOPS_VARIANTS.filter(v=> v.type === chip.dataset.value);
      styleChipsEl.innerHTML = variants.map(v=> `<button type="button" class="liter-chip" data-id="${v.id}">${v.style}</button>`).join('');
      styleChipsEl.querySelectorAll('.liter-chip').forEach(sc=>{
        sc.addEventListener('click', ()=>{
          styleChipsEl.querySelectorAll('.liter-chip').forEach(c=> c.classList.remove('selected'));
          sc.classList.add('selected');
          const variant = variants.find(v=> v.id === sc.dataset.id);
          selectVariant(variant);
          if(ffState[variant.id] === 0) maybeShowFfPeekCallout(wrap);
        });
      });
      styleWrap.style.display = 'block';
    });
  });

  wrap.querySelector('[data-act="dec"]').addEventListener('click', ()=>{
    if(currentVariant && ffState[currentVariant.id] > 0){ ffState[currentVariant.id]--; renderFF(); }
  });
  wrap.querySelector('[data-act="inc"]').addEventListener('click', ()=>{
    if(currentVariant){ ffState[currentVariant.id]++; renderFF(); showCartAfterMenuBump(); }
  });

  wrap.syncQty = ()=>{ if(currentVariant) qtyVal.textContent = ffState[currentVariant.id]; };
  wrap.restoreSelection = ()=>{
    SMALL_CHOPS_VARIANTS.filter(x=> ffState[x.id] > 0).forEach(v=>{
      typeWrap.querySelector('[data-value="' + v.type + '"]').click();
      styleChipsEl.querySelector('[data-id="' + v.id + '"]').click();
    });
  };
  return wrap;
}

/* Chin Chin: option buttons -> Qty */
function buildChinChinItem(){
  const wrap = document.createElement('div');
  wrap.className = 'menu-item has-extra';
  // The live catalogue wins; the baked-in price is the fallback.
  const priceFor = (v)=> priceOf(v.id, v.price);
  // The size chips carry their price in the label, so it is written from
  // here rather than baked into the template — syncPrice() repaints both.
  const optionLabel = (v)=> `${v.name.replace('Chin Chin — ', '')} — ${fmtPrice(priceFor(v))}`;
  wrap.innerHTML = `
    <div class="m-top">
      <div class="m-body">
        <div class="m-head">
          <h4>Chin Chin</h4>
          <span class="ff-peek-wrap"><button type="button" class="ff-peek" data-preview="chin-chin" aria-label="See what Chin Chin looks like" aria-haspopup="dialog">${FF_PEEK_ICON}</button></span>
        </div>
        <p>Crunchy, lightly sweetened bites, choose your size</p>
      </div>
    </div>
    <div class="m-extra">
      <span class="m-extra-label">Choose a Size</span>
      <div class="liter-chips" data-role="option">
        ${CHIN_CHIN_VARIANTS.map(v=> `<button type="button" class="liter-chip" data-id="${v.id}">${optionLabel(v)}</button>`).join('')}
      </div>
    </div>
    <div class="m-extra" data-role="qty-wrap" style="display:none;">
      <div class="m-qty-row">
        <div class="m-price" data-role="price"></div>
        <div class="qty-with-label"><span class="qty-label">Quantity</span><div class="qty-control">
          <button type="button" aria-label="Decrease" data-act="dec">−</button>
          <span class="qty-val" data-role="qty-val">0</span>
          <button type="button" aria-label="Increase" data-act="inc">+</button>
        </div></div>
      </div>
    </div>`;

  const optionWrap = wrap.querySelector('[data-role="option"]');
  const qtyWrap = wrap.querySelector('[data-role="qty-wrap"]');
  const qtyVal = wrap.querySelector('[data-role="qty-val"]');
  const priceEl = wrap.querySelector('[data-role="price"]');
  let currentVariant = null;
  wrap.syncPrice = ()=>{
    optionWrap.querySelectorAll('.liter-chip').forEach(chip=>{
      const v = CHIN_CHIN_VARIANTS.find(x=> x.id === chip.dataset.id);
      if(v) chip.textContent = optionLabel(v);
    });
    if(currentVariant) priceEl.textContent = `${fmtPrice(priceFor(currentVariant))} / ${currentVariant.unit}`;
  };

  optionWrap.querySelectorAll('.liter-chip').forEach(chip=>{
    chip.addEventListener('click', ()=>{
      optionWrap.querySelectorAll('.liter-chip').forEach(c=> c.classList.remove('selected'));
      chip.classList.add('selected');
      currentVariant = CHIN_CHIN_VARIANTS.find(v=> v.id === chip.dataset.id);
      priceEl.textContent = `${fmtPrice(priceFor(currentVariant))} / ${currentVariant.unit}`;
      qtyVal.textContent = ffState[currentVariant.id];
      qtyWrap.style.display = 'block';
      if(ffState[currentVariant.id] === 0) maybeShowFfPeekCallout(wrap);
    });
  });

  wrap.querySelector('[data-act="dec"]').addEventListener('click', ()=>{
    if(currentVariant && ffState[currentVariant.id] > 0){ ffState[currentVariant.id]--; renderFF(); }
  });
  wrap.querySelector('[data-act="inc"]').addEventListener('click', ()=>{
    if(currentVariant){ ffState[currentVariant.id]++; renderFF(); showCartAfterMenuBump(); }
  });

  wrap.syncQty = ()=>{ if(currentVariant) qtyVal.textContent = ffState[currentVariant.id]; };
  wrap.restoreSelection = ()=>{
    const v = CHIN_CHIN_VARIANTS.find(x=> ffState[x.id] > 0);
    if(v) optionWrap.querySelector('[data-id="' + v.id + '"]').click();
  };
  return wrap;
}

ffWidgets.push(buildSmallChopsItem(), buildChinChinItem());
ffWidgets.forEach(w=> fingerFoodList.appendChild(w));

/* Cake Slices: pick a flavour, then Add to Cart. Nothing enters the cart
   until that press, and the press is what the flavour gates — which is the
   whole point of the pattern, since a customer ordering Red Velvet and
   Chocolate wants two lines, not one number. Quantity is adjusted in the
   cart afterwards, like every other item. */
function buildCakeSliceRow(item){
  const row = document.createElement('div');
  row.className = 'menu-item has-extra';
  row.dataset.itemId = item.id;
  row.syncPrice = ()=>{
    row.querySelector('[data-role="price"]').textContent = `${fmtPrice(priceOf(item.id, item.price))} / ${item.unit}`;
  };
  const fid = `ff-flavour-${item.id}`;
  row.innerHTML = `
    <div class="m-top">
      <div class="m-body">
        <div class="m-head">
          <h4>${item.name}</h4>
          <span class="ff-peek-wrap"><button type="button" class="ff-peek" data-preview="${item.id}" aria-label="See what ${item.name} look like" aria-haspopup="dialog">${FF_PEEK_ICON}</button></span>
        </div>
        <p>${item.desc}</p>
        <div class="m-price" data-role="price">${fmtPrice(priceOf(item.id, item.price))} / ${item.unit}</div>
      </div>
    </div>
    <div class="m-extra">
      <div class="field">
        <label for="${fid}">Flavour <span class="req">*</span></label>
        <select id="${fid}" aria-label="Flavour">
          <option value="">Select flavour</option>
          ${CAKE_SLICE_FLAVOURS.map(f=> `<option value="${f}">${f}</option>`).join('')}
        </select>
      </div>
      <button type="button" class="cart-add-btn" disabled>Add to Cart</button>
    </div>`;

  const flavourEl = row.querySelector(`#${fid}`);
  const addBtn = row.querySelector('.cart-add-btn');
  const picker = mountListSelect({ el: flavourEl, rows: 4 });

  // Add stays shut until a flavour is picked: the flavour is what identifies
  // the line, so an add without one has nothing to add.
  function syncAddState(){ addBtn.disabled = !flavourEl.value; }
  flavourEl.addEventListener('change', syncAddState);

  addBtn.addEventListener('click', ()=>{
    const flavour = flavourEl.value;
    if(!flavour) return;
    cakeSliceQty[flavour] = (cakeSliceQty[flavour] || 0) + 1;
    // Clear the pick so the next press can be a different flavour. The
    // quantity now lives in the cart, where it can be bumped like any line.
    flavourEl.value = '';
    if(picker) picker.paint();
    syncAddState();
    renderFF();
    maybeShowFfPeekCallout(row);
    showCartAfterMenuBump();
  });

  return row;
}

fingerFoodMenu.forEach(item=>{
  if(item.needsFlavour){ fingerFoodList.appendChild(buildCakeSliceRow(item)); return; }
  const row = document.createElement('div');
  row.className = 'menu-item';
  // data-item-id + syncPrice put this row on the same repaint path as the
  // soup/rice/protein rows (see the loadPrices() block at the bottom).
  row.dataset.itemId = item.id;
  row.syncPrice = ()=>{
    row.querySelector('[data-role="price"]').textContent = `${fmtPrice(priceOf(item.id, item.price))} / ${item.unit}`;
  };
  row.innerHTML = `
    <div class="m-top">
      <div class="m-body">
        <div class="m-head">
          <h4>${item.name}</h4>
          <span class="ff-peek-wrap"><button type="button" class="ff-peek" data-preview="${item.id}" aria-label="See what ${item.name} looks like" aria-haspopup="dialog">${FF_PEEK_ICON}</button></span>
        </div>
        <p>${item.desc}</p>
        <div class="m-price" data-role="price">${fmtPrice(priceOf(item.id, item.price))} / ${item.unit}</div>
      </div>
      <div class="qty-with-label"><span class="qty-label">Quantity</span><div class="qty-control">
        <button type="button" aria-label="Decrease" data-act="dec">−</button>
        <span class="qty-val" id="ff-qty-${item.id}">0</span>
        <button type="button" aria-label="Increase" data-act="inc">+</button>
      </div></div>
    </div>`;

  row.querySelector('[data-act="dec"]').addEventListener('click', ()=>{ if(ffState[item.id] > 0){ ffState[item.id]--; renderFF(); } });
  row.querySelector('[data-act="inc"]').addEventListener('click', ()=>{
    ffState[item.id]++;
    renderFF();
    if(ffState[item.id] === 1) maybeShowFfPeekCallout(row);
    // Bumping from the menu should surface the cart, so the customer can see
    // what the tap did and keep going without hunting for the nav icon.
    showCartAfterMenuBump();
  });
  fingerFoodList.appendChild(row);
});

function renderFF(){
  fingerFoodMenu.forEach(item=>{
    // Cake Slices have no stepper on the menu any more — their quantities
    // live per flavour and are adjusted in the cart.
    if(item.needsFlavour) return;
    document.getElementById(`ff-qty-${item.id}`).textContent = ffState[item.id];
  });
  ffWidgets.forEach(w=> w.syncQty());
  if(typeof refreshCartUI === 'function') refreshCartUI();
}

/* ============================================================
   CATERING — Soups, Rice, Proteins (liter/qty based)
============================================================ */
// Each soup prices its own 5L/10L (10L = 2× the 5L price) rather than
// sharing one flat per-litre rate across all flavours.
const cateringSoups = [
  { id:'afang', name:'Afang Soup', desc:'Waterleaf, afang leaf, assorted meat or fish', sizes:[{label:'5L', price:30000}, {label:'10L', price:60000}] },
  { id:'edikang-ikong', name:'Edikang Ikong', desc:'Ugu & waterleaf, rich with assorted meat', sizes:[{label:'5L', price:30000}, {label:'10L', price:60000}] },
  { id:'atama', name:'Atama Soup', desc:'Atama leaf, periwinkle & assorted meat', sizes:[{label:'5L', price:28000}, {label:'10L', price:56000}] },
  { id:'white-soup', name:'White Soup', desc:'Catfish soup, native spice base', sizes:[{label:'5L', price:28000}, {label:'10L', price:56000}] },
  { id:'egusi', name:'Egusi Soup', desc:'Melon seed, assorted meat or fish', sizes:[{label:'5L', price:28000}, {label:'10L', price:56000}] },
];
const SOUP_PROTEINS = ['Goat meat', 'Beef', 'Fish', 'Cow Leg'];

const cateringRice = [
  { id:'jollof', name:'Jollof Rice', desc:'Smoky party-style jollof' },
  { id:'fried-rice', name:'Fried Rice', desc:'Mixed vegetables, Nigerian-style' },
  { id:'coconut-rice', name:'Coconut Rice', desc:'Rich coconut milk base' },
];
// Lunchpack = personal portion, Tray = serves 10. Classic adds a side.
const RICE_TYPES = ['Lunchpack', 'Tray'];
const RICE_STYLES = ['Standard', 'Classic'];
const RICE_SIDES = ['Salad', 'Plantain'];
const RICE_PRICING = {
  Lunchpack: { Standard: 3500, Classic: 4500 },
  Tray: { Standard: 20000, Classic: 24000 },
};
// What's actually in each pack. Listed up front on every rice row
// rather than tucked behind a selection, so the difference between the
// two is obvious before choosing.
const RICE_STYLE_NOTES = {
  Standard: 'Rice and Chicken',
  Classic: 'Rice, Chicken and a Side (Salad or Plantain)',
};

const cateringProteins = [
  { id:'chicken', name:'Chicken', unit:'per portion', price:2500 },
  { id:'turkey', name:'Turkey', unit:'per portion', price:3000 },
  { id:'beef', name:'Beef', unit:'per portion', price:2200 },
  { id:'fish', name:'Fish (Titus/Croaker)', unit:'per portion', price:3200 },
];

// Soups and rice are arrays of committed cart entries rather than one
// slot per item id (only proteins are keyed that way) — the same item
// can be added more than once with a different configuration each time
// (see each row's "Add to Cart").
const catState = { soups:[], rice:[], proteins:{} };
let soupEntryCounter = 0;
let riceEntryCounter = 0;

/* Soup: pick a litre size, then which protein it should be made
   with — the protein choice doesn't change price, it just specifies
   the order (soup pricing already assumes assorted meat/fish). Like
   rice, the pick is staged and only lands in the cart on Add, so the
   same soup can go in twice with a different protein. */
function buildSoupRow(item){
  const row = document.createElement('div');
  row.className = 'menu-item has-extra';
  row.dataset.itemId = item.id;
  row.innerHTML = `
    <div class="m-top">
      <div class="m-body"><h4>${item.name}</h4><p>${item.desc}</p></div>
    </div>
    <p class="form-note" data-role="price" style="display:none; text-align:left; margin:0 0 10px;"></p>
    <div class="m-extra">
      <span class="m-extra-label">Size</span>
      <div class="liter-chips" data-role="size">
        ${item.sizes.map(o=> `<button type="button" class="liter-chip" data-label="${o.label}">${chipLabel(o.label, soupPriceOf(item.id, o.label, o.price))}</button>`).join('')}
      </div>
    </div>
    <div class="m-extra" data-role="protein-wrap" style="display:none;">
      <span class="m-extra-label">Protein</span>
      <div class="liter-chips" data-role="protein">
        ${SOUP_PROTEINS.map(p=> `<button type="button" class="liter-chip" data-value="${p}">${p}</button>`).join('')}
      </div>
    </div>
    <div class="m-extra m-qty-row" data-role="qty-row" style="display:none;">
      <div class="qty-with-label">
        <span class="qty-label">Quantity</span>
        <div class="qty-control">
          <button type="button" aria-label="Decrease quantity" data-act="dec">−</button>
          <span class="qty-val" data-role="qty-val">0</span>
          <button type="button" aria-label="Increase quantity" data-act="inc">+</button>
        </div>
      </div>
    </div>
    <button type="button" class="cart-add-btn" data-role="add-btn" style="display:none;">Add to Cart</button>`;

  const sel = { label:'', price:null, protein:'', qty:1 };
  const sizeChips = row.querySelector('[data-role="size"]');
  const proteinWrap = row.querySelector('[data-role="protein-wrap"]');
  const proteinChips = row.querySelector('[data-role="protein"]');
  const qtyRow = row.querySelector('[data-role="qty-row"]');
  const qtyVal = row.querySelector('[data-role="qty-val"]');
  const addBtn = row.querySelector('[data-role="add-btn"]');

  // A size the catalogue has no price for is still orderable: it lands in
  // the cart as a pending line, the same as a cake. Only an incomplete
  // pick (no size, no protein) holds Add back.
  function priceReady(){
    return !!(sel.label && sel.protein);
  }

  // Said only when the catalogue really lacks the key — a soup picked
  // before prices loaded keeps its baked-in price and says nothing.
  let missingPrice = false;
  function syncPriceNote(){
    const note = row.querySelector('[data-role="price"]');
    note.textContent = missingPrice
      ? 'Price being confirmed — we\'ll share the exact total on WhatsApp.'
      : '';
    note.style.display = missingPrice ? 'block' : 'none';
  }

  // Prices landing after render: repaint the size chips and re-resolve the
  // staged pick, so Add can't commit a figure the chip no longer shows.
  row.syncPrice = ()=>{
    sizeChips.querySelectorAll('.liter-chip').forEach(chip=>{
      const o = item.sizes.find(s=> s.label === chip.dataset.label);
      if(o) chip.textContent = chipLabel(o.label, soupPriceOf(item.id, o.label, o.price));
    });
    if(sel.label){
      const o = item.sizes.find(s=> s.label === sel.label);
      sel.price = soupPriceOf(item.id, sel.label, o.price);
      missingPrice = sel.price == null;
      syncPriceNote();
    }
  };

  // Pure UI sync — picking chips only stages a selection; it lands in
  // catState.soups when Add is clicked (see addBtn below).
  function updateVisibility(){
    proteinWrap.style.display = sel.label ? 'block' : 'none';
    const ready = priceReady();
    qtyRow.style.display = ready ? 'flex' : 'none';
    addBtn.style.display = ready ? 'flex' : 'none';
    qtyVal.textContent = ready ? sel.qty : '0'; // keeps syncCartStates() honest pre-selection
  }

  function resetSelection(){
    sel.label = ''; sel.price = null; sel.protein = ''; sel.qty = 1;
    missingPrice = false;
    row.querySelectorAll('.liter-chip.selected').forEach(c=> c.classList.remove('selected'));
    syncPriceNote();
    updateVisibility();
  }

  sizeChips.querySelectorAll('.liter-chip').forEach(chip=>{
    chip.addEventListener('click', ()=>{
      const already = chip.classList.contains('selected');
      resetSelection(); // a size change starts the pick over
      if(already) return; // tapping the chosen size deselects it
      chip.classList.add('selected');
      sel.label = chip.dataset.label;
      const size = item.sizes.find(o=> o.label === sel.label);
      sel.price = soupPriceOf(item.id, sel.label, size.price);
      missingPrice = sel.price == null;
      syncPriceNote();
      updateVisibility();
    });
  });
  proteinChips.querySelectorAll('.liter-chip').forEach(chip=>{
    chip.addEventListener('click', ()=>{
      const already = chip.classList.contains('selected');
      proteinChips.querySelectorAll('.liter-chip').forEach(c=> c.classList.remove('selected'));
      sel.protein = already ? '' : chip.dataset.value;
      if(!already) chip.classList.add('selected');
      updateVisibility();
    });
  });
  qtyRow.querySelector('[data-act="dec"]').addEventListener('click', ()=>{
    if(sel.qty <= 1) return;
    sel.qty -= 1;
    qtyVal.textContent = sel.qty;
  });
  qtyRow.querySelector('[data-act="inc"]').addEventListener('click', ()=>{
    // Deliberately no showCartAfterMenuBump() here: this + only edits the
    // pending selection, nothing enters the cart until Add to Cart. Opening
    // the cart here raised the backdrop over an unchanged panel and ate the
    // next tap.
    sel.qty += 1;
    qtyVal.textContent = sel.qty;
  });
  addBtn.addEventListener('click', ()=>{
    if(!priceReady()) return;
    // An identical pick already in the cart isn't a second, distinct
    // order — fold it into that line's quantity instead. A different
    // protein or size is a genuinely different pick and gets its own
    // line, so e.g. two Afang with different proteins can both be
    // ordered.
    const existing = catState.soups.find(s=>
      s.itemId === item.id && s.sel.label === sel.label && s.sel.protein === sel.protein
    );
    if(existing){
      existing.qty += sel.qty;
      showToast(`Already in your cart — bumped to ${existing.qty} × ${item.name}, ${existing.label}.`);
    } else {
      catState.soups.push({
        key: String(++soupEntryCounter), itemId: item.id, name: item.name,
        label: `${sel.label}, ${sel.protein}`, unitPrice: sel.price, qty: sel.qty,
        sel: { label: sel.label, protein: sel.protein }
      });
    }
    resetSelection();
    renderCatering();
  });

  return row;
}

/* Rice: pick Lunchpack or Tray, then Standard or Classic — Classic
   (either type) reveals a required side choice. */
function buildRiceRow(item){
  const row = document.createElement('div');
  row.className = 'menu-item has-extra';
  row.dataset.itemId = item.id;
  row.innerHTML = `
    <div class="m-top">
      <div class="m-body"><h4>${item.name}</h4><p>${item.desc}</p></div>
    </div>
    <div class="m-extra">
      <span class="m-extra-label">Type</span>
      <div class="liter-chips" data-role="type">
        ${RICE_TYPES.map(t=> `<button type="button" class="liter-chip" data-value="${t}">${typeLabel(t)}</button>`).join('')}
      </div>
    </div>
    <div class="m-extra" data-role="style-wrap" style="display:none;">
      <span class="m-extra-label">Style</span>
      <div class="liter-chips" data-role="style">
        ${RICE_STYLES.map(s=> `<button type="button" class="liter-chip" data-value="${s}">${s}</button>`).join('')}
      </div>
      <ul class="pack-contents">
        ${RICE_STYLES.map(s=> `<li><strong>${s}</strong><span>${RICE_STYLE_NOTES[s]}</span></li>`).join('')}
      </ul>
    </div>
    <div class="m-extra m-qty-row" data-role="finish-row" style="display:none;">
      <div data-role="sides-wrap" style="display:none;">
        <span class="m-extra-label">Choose a Side</span>
        <div class="liter-chips" data-role="sides">
          ${RICE_SIDES.map(s=> `<button type="button" class="liter-chip" data-value="${s}">${s}</button>`).join('')}
        </div>
      </div>
      <div class="qty-with-label" data-role="qty-wrap" style="display:none;">
        <span class="qty-label">Quantity</span>
        <div class="qty-control">
          <button type="button" aria-label="Decrease quantity" data-act="dec">−</button>
          <span class="qty-val" data-role="qty-val">0</span>
          <button type="button" aria-label="Increase quantity" data-act="inc">+</button>
        </div>
      </div>
    </div>
    <button type="button" class="cart-add-btn" data-role="add-btn" style="display:none;">Add to Cart</button>`;

  const sel = { type:'', style:'', sides:'', qty:1 };
  const typeChips = row.querySelector('[data-role="type"]');
  const styleWrap = row.querySelector('[data-role="style-wrap"]');
  const styleChips = row.querySelector('[data-role="style"]');
  const finishRow = row.querySelector('[data-role="finish-row"]');
  const sidesWrap = row.querySelector('[data-role="sides-wrap"]');
  const sidesChips = row.querySelector('[data-role="sides"]');
  const qtyWrap = row.querySelector('[data-role="qty-wrap"]');
  const qtyVal = row.querySelector('[data-role="qty-val"]');
  const addBtn = row.querySelector('[data-role="add-btn"]');

  // Price only exists once type + style (+ sides, for Classic) are all
  // picked — quantity (and the Add button) only make sense, and only
  // show, once there's a price to multiply it by.
  function priceReady(){
    return !!(sel.type && sel.style && (sel.style !== 'Classic' || sel.sides));
  }

  // Pure UI sync — no longer touches catState.rice. Picking chips just
  // stages a selection; it only lands in the cart when Add is clicked
  // (see addBtn below), so the same item can be configured and added
  // more than once (e.g. two Jollof orders with different proteins)
  // instead of a second pick silently overwriting the first.
  function updateVisibility(){
    finishRow.style.display = sel.style ? 'flex' : 'none';
    sidesWrap.style.display = sel.style === 'Classic' ? 'block' : 'none';
    const ready = priceReady();
    qtyWrap.style.display = ready ? 'flex' : 'none';
    addBtn.style.display = ready ? 'flex' : 'none';
    qtyVal.textContent = ready ? sel.qty : '0'; // keeps syncCartStates() honest pre-selection
  }

  function resetSelection(){
    sel.type = ''; sel.style = ''; sel.sides = ''; sel.qty = 1;
    row.querySelectorAll('.liter-chip.selected').forEach(c=> c.classList.remove('selected'));
    styleWrap.style.display = 'none';
    updateVisibility();
  }

  // Style chips' prices depend on which type is picked (Lunchpack vs
  // Tray), so their label is (re)written here rather than baked into
  // the static template.
  // Live catalogue price for this row's type+style, or the constant.
  function priceFor(type, style){
    return ricePriceOf(item.id, type, style, RICE_PRICING[type][style]);
  }
  // A type shows its Standard-Classic range. If the catalogue has only one
  // of the two, or neither, the label shrinks rather than inventing a price.
  function typeLabel(t){
    const std = priceFor(t, 'Standard'), cls = priceFor(t, 'Classic');
    if(std == null && cls == null) return t;
    if(std == null || cls == null) return chipLabel(t, std ?? cls);
    return `${t} (${fmtNaira(std)}–${fmtNaira(cls)})`;
  }
  function refreshTypeChipLabels(){
    typeChips.querySelectorAll('.liter-chip').forEach(chip=>{
      chip.textContent = typeLabel(chip.dataset.value);
    });
  }
  function refreshStyleChipLabels(){
    if(!sel.type) return;
    styleChips.querySelectorAll('.liter-chip').forEach(chip=>{
      chip.textContent = chipLabel(chip.dataset.value, priceFor(sel.type, chip.dataset.value));
    });
  }
  // Prices landing after render: redo every label this row derives.
  row.syncPrice = ()=>{ refreshTypeChipLabels(); refreshStyleChipLabels(); };

  typeChips.querySelectorAll('.liter-chip').forEach(chip=>{
    chip.addEventListener('click', ()=>{
      const already = chip.classList.contains('selected');
      typeChips.querySelectorAll('.liter-chip').forEach(c=> c.classList.remove('selected'));
      styleChips.querySelectorAll('.liter-chip').forEach(c=> c.classList.remove('selected'));
      sidesChips.querySelectorAll('.liter-chip').forEach(c=> c.classList.remove('selected'));
      sel.style = ''; sel.sides = ''; sel.qty = 1; // changing type starts the pick over
      if(already){
        sel.type = '';
        styleWrap.style.display = 'none';
      } else {
        chip.classList.add('selected');
        sel.type = chip.dataset.value;
        styleWrap.style.display = 'block';
        refreshStyleChipLabels();
      }
      updateVisibility();
    });
  });
  styleChips.querySelectorAll('.liter-chip').forEach(chip=>{
    chip.addEventListener('click', ()=>{
      const already = chip.classList.contains('selected');
      styleChips.querySelectorAll('.liter-chip').forEach(c=> c.classList.remove('selected'));
      sidesChips.querySelectorAll('.liter-chip').forEach(c=> c.classList.remove('selected'));
      sel.sides = '';
      if(already){
        sel.style = '';
      } else {
        chip.classList.add('selected');
        sel.style = chip.dataset.value;
      }
      updateVisibility();
    });
  });
  sidesChips.querySelectorAll('.liter-chip').forEach(chip=>{
    chip.addEventListener('click', ()=>{
      const already = chip.classList.contains('selected');
      sidesChips.querySelectorAll('.liter-chip').forEach(c=> c.classList.remove('selected'));
      sel.sides = already ? '' : chip.dataset.value;
      if(!already) chip.classList.add('selected');
      updateVisibility();
    });
  });
  qtyWrap.querySelector('[data-act="dec"]').addEventListener('click', ()=>{
    if(sel.qty <= 1) return;
    sel.qty -= 1;
    qtyVal.textContent = sel.qty;
  });
  qtyWrap.querySelector('[data-act="inc"]').addEventListener('click', ()=>{
    // Same as the soup row: this + stages a quantity, it adds nothing to
    // the cart, so it must not reach for the cart dropdown.
    sel.qty += 1;
    qtyVal.textContent = sel.qty;
  });
  addBtn.addEventListener('click', ()=>{
    if(!priceReady()) return;
    const price = priceFor(sel.type, sel.style);
    const labelBits = [sel.type, sel.style];
    if(sel.sides) labelBits.push(sel.sides);
    // An identical configuration already in the cart isn't a second,
    // distinct order — fold it into that line's quantity instead of
    // listing the exact same pick twice. A genuinely different pick
    // (different side/style/type) still lands as its own line.
    const existing = catState.rice.find(r=>
      r.itemId === item.id && r.sel.type === sel.type && r.sel.style === sel.style && r.sel.sides === sel.sides
    );
    if(existing){
      existing.qty += sel.qty;
      showToast(`Already in your cart — bumped to ${existing.qty} × ${item.name}, ${existing.label}.`);
    } else {
      catState.rice.push({
        key: String(++riceEntryCounter), itemId: item.id, name: item.name,
        label: labelBits.join(', '), unitPrice: price, qty: sel.qty,
        sel: { type: sel.type, style: sel.style, sides: sel.sides }
      });
    }
    resetSelection();
    renderCatering();
  });

  return row;
}

const soupList = document.getElementById('soupList');
cateringSoups.forEach(item=> soupList.appendChild(buildSoupRow(item)));

const riceList = document.getElementById('riceList');
cateringRice.forEach(item=> riceList.appendChild(buildRiceRow(item)));

const proteinList = document.getElementById('proteinList');
cateringProteins.forEach(item=>{
  catState.proteins[item.id] = 0;
  const row = document.createElement('div');
  row.className = 'menu-item';
  row.dataset.itemId = item.id;
  row.syncPrice = ()=>{
    row.querySelector('[data-role="price"]').textContent = `${fmtPrice(proteinPriceOf(item))} ${item.unit}`;
  };
  row.innerHTML = `
    <div class="m-body"><h4>${item.name}</h4><div class="m-price" data-role="price">${fmtPrice(proteinPriceOf(item))} ${item.unit}</div></div>
    <div class="qty-with-label"><span class="qty-label">Quantity</span><div class="qty-control">
      <button type="button" aria-label="Decrease" data-act="dec">−</button>
      <span class="qty-val" id="cat-qty-${item.id}">0</span>
      <button type="button" aria-label="Increase" data-act="inc">+</button>
    </div></div>`;
  row.querySelector('[data-act="dec"]').addEventListener('click', ()=>{ if(catState.proteins[item.id] > 0){ catState.proteins[item.id]--; renderCatering(); } });
  row.querySelector('[data-act="inc"]').addEventListener('click', ()=>{ catState.proteins[item.id]++; renderCatering(); showCartAfterMenuBump(); });
  proteinList.appendChild(row);
});

function renderCatering(){
  cateringProteins.forEach(p=>{
    document.getElementById(`cat-qty-${p.id}`).textContent = catState.proteins[p.id];
  });
  if(typeof refreshCartUI === 'function') refreshCartUI();
}

/* ============================================================
   CHECKOUT — one modal, shared by Finger Foods and Catering (cakes
   have their own always-inline form and send straight to WhatsApp,
   so they never touch this). Opened from either section's Checkout
   button or the nav cart dropdown's Checkout All — never sits
   inline on the page. Reviews everything in the cart and sends it
   all as a single WhatsApp message; the event-specific fields only
   show up if there's a catering item in the mix.
============================================================ */
const checkoutModal = document.getElementById('checkoutModal');
// The event type only shows when there's catering in the mixed cart, but
// it's mounted up front so its button face is already right the first time
// the field is revealed.
const checkoutEventTypePicker = mountListSelect({ id: 'checkoutEventType', rows: 4 });

function renderCheckoutModal(){
  const ffLines = CART_SOURCES.ff.lines();
  const catLines = CART_SOURCES.cat.lines();
  const hasCat = catLines.length > 0;

  const reviewEl = document.getElementById('checkoutReview');
  reviewEl.innerHTML = '';
  [...ffLines, ...catLines, ...CART_SOURCES.cake.lines()].forEach(line=>{
    const row = document.createElement('div');
    row.className = 'checkout-review-row';
    row.innerHTML = `<span>${escapeHtml(line.name)}${line.qty > 1 ? ` × ${line.qty}` : ''}</span><span>${line.priceLabel || lineTotal(line)}</span>`;
    reviewEl.appendChild(row);
  });

  const total = [...ffLines, ...catLines].reduce((n,l)=> n + lineAmount(l), 0);
  document.getElementById('checkoutTotal').textContent = fmtNaira(total);

  document.getElementById('checkoutEventTypeField').hidden = !hasCat;
  document.getElementById('checkoutEventDetailsRow').hidden = !hasCat;
  document.getElementById('checkoutDateReq').hidden = !hasCat;
}

function openCheckoutModal(){
  const ffLines = CART_SOURCES.ff.lines();
  const catLines = CART_SOURCES.cat.lines();
  if(!ffLines.length && !catLines.length){
    // Nothing but cakes queued up (or a cake form filled in but not
    // yet added) — cakes have no fixed price, so they skip this
    // generic modal and go straight to their own WhatsApp flow.
    if(cakeCart.length || cakeFormHasContent()){
      closeCartDropdown();
      finalizeCakeOrder();
      return;
    }
    showToast('Your cart is empty.');
    return;
  }
  closeCartDropdown();
  renderCheckoutModal();
  restoreCheckoutDetails();
  carryCakeDeliveryIntoCheckout(); // no-ops when a saved delivery is already set
  openModal(checkoutModal);
}
document.getElementById('checkoutClose').addEventListener('click', ()=> closeModal(checkoutModal));
document.getElementById('checkoutBackdrop').addEventListener('click', ()=> closeModal(checkoutModal));
document.addEventListener('keydown', (e)=>{ if(e.key === 'Escape' && checkoutModal.classList.contains('open')) closeModal(checkoutModal); });
document.getElementById('cartCheckoutAllBtn').addEventListener('click', openCheckoutModal);

let checkoutServiceType = '';
document.querySelectorAll('#checkoutServiceType .chip').forEach(c=>{
  c.addEventListener('click', ()=>{
    document.querySelectorAll('#checkoutServiceType .chip').forEach(x=> x.classList.remove('active'));
    c.classList.add('active');
    checkoutServiceType = c.dataset.value;
  });
});

const checkoutAddressField = document.getElementById('checkoutAddressField');
const checkoutAddressInput = document.getElementById('checkoutAddress');
const checkoutDeliveryNote = document.getElementById('checkoutDeliveryNote');
let checkoutDelivery = '';

function applyCheckoutDelivery(value){
  document.querySelectorAll('#checkoutDelivery .chip').forEach(x=>{
    x.classList.toggle('active', x.dataset.value === value);
  });
  checkoutDelivery = value;
  const needsAddress = value === 'Delivery';
  checkoutAddressField.style.display = needsAddress ? 'block' : 'none';
  if(!needsAddress) checkoutAddressInput.value = '';
}

document.querySelectorAll('#checkoutDelivery .chip').forEach(c=>{
  c.addEventListener('click', ()=>{
    applyCheckoutDelivery(c.dataset.value);
    // Once they've picked for themselves, the "we carried this over" hint
    // no longer describes what's on screen.
    checkoutDeliveryNote.hidden = true;
  });
});

/* The cake form already asked for Delivery/Pickup and the address, and this
   modal then asked again from a blank slate — a host who'd just typed their
   venue out had to type it a second time. Carry the cake order's answer
   across and say where it came from, so the step still runs (the combined
   message carries one delivery line for the whole order) but starts
   answered: confirm it, or pick the other option. */
function carryCakeDeliveryIntoCheckout(){
  checkoutDeliveryNote.hidden = true;
  // Nothing to carry, no delivery picked on the cake form yet, or the
  // customer has already chosen in this modal — their own answer wins.
  if(!cakeCart.length || !cakeDelivery || checkoutDelivery) return;

  applyCheckoutDelivery(cakeDelivery);
  if(cakeDelivery === 'Delivery'){
    const cakeAddress = cakeDeliveryAddressInput.value.trim();
    if(cakeAddress && !checkoutAddressInput.value.trim()) checkoutAddressInput.value = cakeAddress;
  }
  checkoutDeliveryNote.textContent = cakeDelivery === 'Delivery'
    ? 'Carried over from your cake order, address included. If this one is going somewhere else, change it above.'
    : 'Carried over from your cake order. If this one needs collecting instead, change it above.';
  checkoutDeliveryNote.hidden = false;
}

/* The contact details typed the last time an order was sent, so a repeat
   order doesn't retype them. Kept on the cart's own 3-day clock and cleared
   with "Clear Cart" — same lifetime as the cart, no separate policy. */
const CHECKOUT_STORAGE_KEY = 'lcCheckoutV1';

function saveCheckoutDetails(details){
  try{
    localStorage.setItem(CHECKOUT_STORAGE_KEY, JSON.stringify({ t: Date.now(), ...details }));
  }catch(e){ /* private mode / quota — best-effort, same as the cart */ }
}

// Fills only what's empty, so a form the visitor has started editing is
// never overwritten by an old submission.
function restoreCheckoutDetails(){
  let saved;
  try{
    saved = JSON.parse(localStorage.getItem(CHECKOUT_STORAGE_KEY) || 'null');
    if(saved && !(saved.t && Date.now() - saved.t <= CART_TTL_MS)){
      localStorage.removeItem(CHECKOUT_STORAGE_KEY);
      saved = null;
    }
  }catch(e){ saved = null; }
  if(!saved) return;

  const nameEl = document.getElementById('checkoutName');
  const phoneEl = document.getElementById('checkoutPhone');
  if(!nameEl.value) nameEl.value = saved.name || '';
  if(!phoneEl.value) phoneEl.value = saved.phone || '';
  if(!checkoutDelivery && saved.delivery) applyCheckoutDelivery(saved.delivery);
  if(!checkoutAddressInput.value.trim()) checkoutAddressInput.value = saved.address || '';
}

document.getElementById('checkoutForm').addEventListener('submit', (e)=>{
  e.preventDefault();

  const ffLines = CART_SOURCES.ff.lines();
  const catLines = CART_SOURCES.cat.lines();
  if(!ffLines.length && !catLines.length){ showToast('Your cart is empty.'); return; }
  const hasCat = catLines.length > 0;

  const eventTypeEl = document.getElementById('checkoutEventType');
  const eventType = eventTypeEl.value;
  const guests = document.getElementById('checkoutGuests').value;
  const nameEl = document.getElementById('checkoutName');
  const phoneEl = document.getElementById('checkoutPhone');
  const name = nameEl.value;
  const phone = phoneEl.value;
  const address = checkoutAddressInput.value.trim();
  const dateEl = document.getElementById('checkoutDate');
  const date = dateEl.value;
  const notes = document.getElementById('checkoutNotes').value;

  if(hasCat && !eventType){
    showToast('Please select an event type.');
    flagInvalidPicker(checkoutEventTypePicker);
    return;
  }
  if(hasCat && !date){
    showToast('Please choose the date of your event.');
    flagInvalidField(document.getElementById('checkoutDateGroup'));
    return;
  }
  if(date && date < minOrderDate()){
    showToast(`Please pick a date from ${minOrderDate()} onward — we can't schedule for a past date.`);
    flagInvalidField(document.getElementById('checkoutDateGroup'));
    return;
  }
  if(date && date > maxOrderDate()){
    showToast(`We take orders up to ${MAX_ORDER_MONTHS} months ahead — please pick an earlier date.`);
    flagInvalidField(document.getElementById('checkoutDateGroup'));
    return;
  }
  if(!checkoutDelivery){
    showToast('Please choose a delivery method.');
    flagInvalidField(document.getElementById('checkoutDelivery'));
    return;
  }
  if(!name){
    showToast('Please enter your name.');
    flagInvalidField(nameEl);
    return;
  }
  if(!phone){
    showToast('Please enter your WhatsApp number.');
    flagInvalidField(phoneEl);
    return;
  }
  if(!isValidPhone(phone)){
    showToast('Please enter a valid WhatsApp number.');
    flagInvalidField(phoneEl);
    return;
  }
  if(checkoutDelivery === 'Delivery' && !address){
    showToast('Please add your delivery location.');
    flagInvalidField(checkoutAddressInput);
    return;
  }

  // Soups are committed cart entries now, so re-check each one against
  // the live menu before it goes into the message — a cart restored
  // from storage must not carry a size/protein that's since changed.
  for(const s of catState.soups){
    const soup = s.sel && cateringSoups.find(i=> i.id === s.itemId);
    if(!soup || !soup.sizes.some(o=> o.label === s.sel.label)
       || !SOUP_PROTEINS.includes(s.sel.protein) || !(s.qty > 0)){
      showToast(`Please re-pick ${s.name || 'one of your soups'} — that selection is no longer on the menu.`);
      return;
    }
  }

  // Built from the same line objects the cart and the checkout review use,
  // so the chat text, the cart and the invoice can't disagree on a price —
  // and a line the catalogue has no price for reads as pending here too.
  const ffItemLines = ffLines.map(l=> `${l.qty} × ${l.name} — ${lineTotal(l)}`);
  const cateringItemLines = catLines.map(l=> `${l.qty} × ${l.name} — ${lineTotal(l)}`);
  const eventBits = [eventType, guests ? `${guests} guests` : '', checkoutServiceType].filter(Boolean);
  const total = [...ffLines, ...catLines].reduce((n,l)=> n + lineAmount(l), 0);
  const orderNo = generateOrderNumber(name);
  const cakes = cakeCart.slice(); // cakes queued via "Add to Cart" ride along in this order
  for (const c of cakes) {
    if (c.date < minOrderDate()) {
      showToast(`Please re-pick the date for your ${c.tiersLabel} cake — it is now past due.`);
      flagInvalidField(document.getElementById('cakeDateGroup'));
      return;
    }
  }

  const message = fitWhatsAppMessage((detail)=> {
    const strip = (arr)=> detail === 'summary'
      ? [`${arr.length} item${arr.length === 1 ? '' : 's'}`]
      : arr.map(l=> detail === 'brief' ? l.replace(/ — ₦[\d,]+$/, '') : l);
    return [
      `*ORDER*`,
      `No. ${orderNo}`,
      ``,
      ffItemLines.length ? `*Finger Foods*` : null,
      ...(ffItemLines.length ? strip(ffItemLines) : []),
      ffItemLines.length ? `` : null,
      cateringItemLines.length ? `*Catering*` : null,
      ...(cateringItemLines.length ? strip(cateringItemLines) : []),
      cateringItemLines.length ? `` : null,
      cakes.length ? `*Cakes*` : null,
      // a lone cake under the *Cakes* heading doesn't need its own "*Cake*" label
      ...cakes.flatMap((cake, i)=>{
        const lines = formatCakeLines(cake, i, cakes.length, detail);
        return [...(cakes.length === 1 && detail !== 'summary' ? lines.slice(1) : lines), ``];
      }),
      eventBits.length ? `Event: ${eventBits.join(', ')}` : null,
      `*Total ${fmtNaira(total)}*${cakes.length ? ` (cake price${cakes.length > 1 ? 's' : ''} to be shared on WhatsApp)` : ''}`,
      `${checkoutDelivery}${address ? `, ${address}` : ''}`,
      date ? `Needed: ${date}` : null,
      notes ? `Notes: ${trimText(notes, detail === 'full' ? 300 : 100)}` : null,
      ``,
      `${name}, ${phone}`,
    ];
  });

  const orderBody = {
    orderNumber: orderNo,
    orderType: [cakes.length ? 'Cake' : '', ffLines.length ? 'Finger Foods' : '', hasCat ? 'Catering' : ''].filter(Boolean).join(' + '),
    name, phone,
    delivery: checkoutDelivery,
    address,
    dateNeeded: [date, ...cakes.map(c=> c.date)].filter(Boolean).join(' | '),
    eventType: hasCat ? eventType : '',
    guests: hasCat ? guests : '',
    serviceType: hasCat ? checkoutServiceType : '',
    items: [...ffItemLines, ...cateringItemLines, ...cakes.map(cakeLogText)].join('\n'),
    // priceLabel lines are quoted on WhatsApp, not here (see
    // CART_SOURCES.cake); unitPrice 0 on those must never invoice as ₦0.
    lines: invoiceLines([
      // `|| null` so a line with no catalogue price sends p:null — never
      // p:0, which the invoice would print as a genuine free item.
      ...ffLines.map(l=>({ d: l.name, q: l.qty, k: l.key, p: l.priceLabel ? null : (l.unitPrice || null) })),
      ...catLines.map(l=>({ d: l.name, q: l.qty, k: l.key, p: l.priceLabel ? null : (l.unitPrice || null) })),
      ...cakes.map(c=>({ d: `${c.occasion} cake, ${c.tiersLabel}, ${c.flavor}`, q: 1, p: null, cake: true }))
    ]),
    total: fmtNaira(total) + (cakes.length ? ' + cake price via WhatsApp' : ''),
    notes,
    // Same one-cake-only rule as the cake-only checkout: a mixed order's
    // spec_key must describe the whole order, and it can't.
    specKey: cakes.length === 1 ? cakeSpecKey(cakes[0]) : null
  };
  saveCheckoutDetails({ name, phone, address, delivery: checkoutDelivery });
  lastOrderMessage = message;

  // The cart is cleared below whether or not the order reaches the server.
  // Keeping the order object is what lets the gate resend it unchanged, and
  // keeping the message is what gives WhatsApp open and the gate's fallback
  // link the same text.
  logOrder(orderBody, (err, info)=>{
    if(!err) return;
    if(info && info.limited){ showOrderGate(orderBody); return; }
    // Any other failure is the old behaviour: the order still reached
    // WhatsApp and a toast already told the visitor their order number.
  });

  const opened = openWhatsApp(message);
  closeModal(checkoutModal);
  cakeCart = [];
  clearFingerFoodAndCateringCart();
  showToast(opened
    ? `Opening WhatsApp — your order no. is ${orderNo}`
    : `Order no. ${orderNo} — taking you to WhatsApp…`);
});

// Empties the finger-food and catering cart after an order has been sent,
// so a returning visitor (the cart is persisted) doesn't resend it and
// create a duplicate order. Drives the real widgets so their chips and
// steppers reset along with the underlying state. Cakes clear themselves
// in finalizeCakeOrder().
/* ============================================================
   ORDER CHALLENGE GATE — shown when the order API refuses an order
   for being too frequent (see the 429 branch in the checkout submit
   handler). Full-screen, scroll locked, no dismiss control: the only
   way out is to solve the check or reload. The order object is held
   here so a solved check resends the same order rather than asking a
   visitor to rebuild a cart that has already been cleared.

   Turnstile is loaded lazily, only when the gate is first shown, so
   the main page still ships nothing from Cloudflare's script host.
   ============================================================ */
const TURNSTILE_SITE_KEY = '0x4AAAAAAGG8LsW-btDaKwPe'; // la-creme-order-protection
let lastOrderMessage = '';

function ensureTurnstile(){
  if(document.getElementById('cf-turnstile-script')) return;
  const s = document.createElement('script');
  s.id = 'cf-turnstile-script';
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  s.async = true; s.defer = true;
  document.head.appendChild(s);
}

function showOrderGate(order){
  let gate = document.getElementById('orderGate');
  if(!gate){
    gate = document.createElement('div');
    gate.id = 'orderGate';
    gate.className = 'order-gate';
    gate.setAttribute('role', 'dialog');
    gate.setAttribute('aria-modal', 'true');
    gate.setAttribute('aria-labelledby', 'orderGateTitle');
    gate.innerHTML = `
      <div class="order-gate-card" role="document">
        <h2 id="orderGateTitle">One quick check</h2>
        <p>We have received many order requests from you at the moment, and our
          customer service has added you to a queue. Please solve the check below
          to send this order, order no. <strong id="orderGateNo"></strong>.</p>
        <div class="cf-turnstile" id="orderGateWidget"></div>
        <p class="order-gate-note" id="orderGateNote">Your order is ready to send — nothing is lost.</p>
        <a class="order-gate-wa" id="orderGateWa" target="_blank" rel="noopener">Or send it yourself on WhatsApp</a>
      </div>`;
    document.body.appendChild(gate);
  }
  document.getElementById('orderGateNo').textContent = order.orderNumber || '';
  document.getElementById('orderGateNote').textContent = 'Your order is ready to send — nothing is lost.';
  document.getElementById('orderGateWa').href = waLink(lastOrderMessage);
  lockBodyScroll('orderGate');
  ensureTurnstile();

  const widget = document.getElementById('orderGateWidget');
  widget.innerHTML = '';
  let waited = 0;
  const mount = ()=>{
    if(!window.turnstile || typeof window.turnstile.render !== 'function'){
      waited += 200;
      if(waited > 10000){
        widget.innerHTML = '<p class="order-gate-note">The check did not load. Use the WhatsApp link below.</p>';
        return;
      }
      setTimeout(mount, 200);
      return;
    }
    window.turnstile.render(widget, {
      sitekey: TURNSTILE_SITE_KEY,
      callback: (token)=>{ resendOrder(order, token); },
      'error-callback': ()=>{ document.getElementById('orderGateNote').textContent = 'That check failed. Please try again.'; },
    });
  };
  mount();
}

function resendOrder(order, token){
  document.getElementById('orderGateNote').textContent = 'Sending your order…';
  logOrder({ ...order, turnstileToken: token }, (err, info)=>{
    // A second refusal means the challenge was not accepted; leave the gate
    // up so the visitor can try again rather than pretending it worked.
    if(err){
      document.getElementById('orderGateNote').textContent =
        info && info.limited ? 'The check did not clear. Please solve it again.' : 'Could not send. Try the WhatsApp link below.';
      if(window.turnstile) window.turnstile.reset(document.getElementById('orderGateWidget'));
      return;
    }
    document.getElementById('orderGate').remove();
    unlockBodyScroll('orderGate');
    showToast(`Order no. ${order.orderNumber} sent.`);
  });
}

function clearFingerFoodAndCateringCart(){
  ALL_FF_ITEMS.forEach(item=>{ ffState[item.id] = 0; });
  // Cake Slice quantities live per flavour. The menu picker is already back
  // to its placeholder by the time a slice is added, so there is nothing to
  // reset there — only the counts.
  CAKE_SLICE_FLAVOURS.forEach(f=>{ cakeSliceQty[f] = 0; });
  document.querySelectorAll('#soupList [data-role="size"] .liter-chip.selected').forEach(chip=> chip.click());
  document.querySelectorAll('#riceList [data-role="type"] .liter-chip.selected').forEach(chip=> chip.click());
  cateringProteins.forEach(p=>{ catState.proteins[p.id] = 0; });
  catState.soups = [];
  catState.rice = [];
  renderFF();
  renderCatering();
}

/* ============================================================
   CART WIDGET — nav icon + dropdown (Finger Foods + Catering only;
   cakes go straight to WhatsApp so they never appear here)

   Problem: at <=980px .menu-layout collapses to one column, which
   stacks the order summary below the entire menu list. A customer
   building an order has no idea what their running total is until
   they've scrolled past every item — so they can't tell when to
   stop adding. This keeps a running total + review panel reachable
   from the nav at all times, on any screen size.

   Deliberately NOT a toast per tap: that's noise on mobile. Per-add
   feedback is in-place (digit pulse, badge pop, wine rule on cards
   already in the cart) plus — desktop only — the dropdown itself
   popping open briefly. See updateCartIcon() below.
============================================================ */
const cartWidget        = document.getElementById('cartWidget');
const cartIconBtn       = document.getElementById('cartIconBtn');
const cartIconBadge     = document.getElementById('cartIconBadge');
const cartDropdown      = document.getElementById('cartDropdown');
const cartDropdownBody  = document.getElementById('cartDropdownBody');
const cartDropdownTotal = document.getElementById('cartDropdownTotal');

/* ============================================================
   MOBILE DOCK — the only navigation below 981px (see .dock in
   index.css). renderDock() keeps its two faces in step with the
   cart; its cart button opens the same dropdown the header icon
   does, and its menu pops the section list straight up.
============================================================ */
const dockNavFace     = document.getElementById('dockNavFace');
const dockCartFace    = document.getElementById('dockCartFace');
const dockCartBtn     = document.getElementById('dockCartBtn');
const dockBackBtn     = document.getElementById('dockBackBtn');
const dockMenuBtn     = document.getElementById('dockMenuBtn');
const dockMenu        = document.getElementById('dockMenu');
const dockBadge       = document.getElementById('dockBadge');
const dockCartSummary = document.getElementById('dockCartSummary');
const dockCartCount   = document.getElementById('dockCartCount');
const dockCartTotal   = document.getElementById('dockCartTotal');

// Back from the cart summary pins the nav face so the shopper can browse
// on; the next add or removal unpins it so the fresh total shows again.
let dockNavPinned = false;
let dockCountSeen = 0;

function renderDock(){
  const { count, total } = getCartTotals();
  if(count !== dockCountSeen){ dockCountSeen = count; dockNavPinned = false; }
  const showNav = count === 0 || dockNavPinned;
  dockNavFace.hidden = !showNav;
  dockCartFace.hidden = showNav;
  dockBadge.hidden = count === 0;
  dockBadge.textContent = count;
  dockCartCount.textContent = count === 1 ? '1 item' : `${count} items`;
  // Cakes carry no price until the spec is quoted on WhatsApp, so a
  // cake-only cart has a count but nothing to total.
  dockCartTotal.textContent = total ? fmtNaira(total) : 'Price on WhatsApp';
}
dockBackBtn.addEventListener('click', ()=>{ dockNavPinned = true; renderDock(); });

function setDockMenu(open){
  dockMenu.hidden = !open;
  dockMenuBtn.setAttribute('aria-expanded', String(open));
}
dockMenuBtn.addEventListener('click', (e)=>{ e.stopPropagation(); setDockMenu(dockMenu.hidden); });
// Same detached-target guard as the cart's outside-click listener: the
// tap that rebuilt a row can reach here with a target already gone.
document.addEventListener('click', (e)=>{
  if(dockMenu.hidden) return;
  if(e.target && !e.target.isConnected) return;
  if(dockMenu.contains(e.target) || dockMenuBtn.contains(e.target)) return;
  setDockMenu(false);
});
document.addEventListener('keydown', (e)=>{
  if(e.key === 'Escape' && !dockMenu.hidden) setDockMenu(false);
});
// The links themselves scroll (native anchors + smooth scrolling); the
// only job here is to get the list out of the way afterwards.
dockMenu.addEventListener('click', (e)=>{ if(e.target.closest('a')) setDockMenu(false); });

dockCartBtn.addEventListener('click', ()=>{
  if(!getCartTotals().count){ showToast('Your cart is empty.'); return; }
  toggleCartDropdown();
});
dockCartSummary.addEventListener('click', toggleCartDropdown);
document.getElementById('dockCheckoutBtn').addEventListener('click', openCheckoutModal);

/* The catering CTA sits above the menu with nothing below it to hint that
   the soups and rice carry on past it. This scrolls to them, and respects
   a reduced-motion preference by jumping instead of gliding. */
const menuScrollHint = document.getElementById('menuScrollHint');
if(menuScrollHint){
  menuScrollHint.addEventListener('click', ()=>{
    const target = document.getElementById('soupList');
    if(!target) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  });
}

/* Each cart exposes the same shape so the dropdown can render every
   section generically. */
const CART_SOURCES = {
  ff: {
    title: 'Finger Foods Order',
    lines(){
      const out = ALL_FF_ITEMS.filter(i=> !i.needsFlavour && ffState[i.id] > 0).map(i=>({
        id: i.id,
        // The catalogue key the Worker re-prices this line from (R3.4c).
        key: i.id,
        name: i.name,
        qty: ffState[i.id],
        // The catalogue price is what the invoice must charge, and what
        // the dropdown shows; the menu chip above is display only.
        unitPrice: priceOf(i.id, i.price),
        stepper: true
      }));
      // Cake Slices: one line per flavour. The id carries the flavour so the
      // rows stay distinct, while `key` stays the plain catalogue key the
      // Worker re-prices from.
      const slices = fingerFoodMenu.find(i=> i.needsFlavour);
      if(slices){
        CAKE_SLICE_FLAVOURS.forEach(flavour=>{
          const qty = cakeSliceQty[flavour] || 0;
          if(qty <= 0) return;
          out.push({
            id: `${slices.id}:${flavour}`,
            key: slices.id,
            name: `${slices.name} — ${flavour}`,
            qty,
            unitPrice: priceOf(slices.id, slices.price),
            stepper: true
          });
        });
      }
      return out;
    },
    setQty(id, qty){
      const cut = id.indexOf(':');
      if(cut === -1){ ffState[id] = Math.max(0, qty); }
      else { cakeSliceQty[id.slice(cut + 1)] = Math.max(0, qty); }
      renderFF();
    }
  },
  cat: {
    title: 'Catering Order',
    lines(){
      const out = [];
      // Each soup/rice entry is one committed Add-to-Cart (see
      // buildSoupRow/buildRiceRow) with its quantity already set in the
      // menu, so they get a remove action here rather than a +/- stepper.
      // Price is re-resolved on every read rather than taken from the
      // entry's snapshot, so a catalogue price that lands after the item
      // was added (or a restored cart from an older catalogue) is priced
      // at what the menu says now. The snapshot is only the pre-catalogue
      // fallback.
      catState.soups.forEach(s=>
        out.push({ id:`soup:${s.key}`, key: s.sel ? soupKey(s.itemId, s.sel.label) : '',
                   name:`${s.name}, ${s.label}`, qty:s.qty,
                   unitPrice: soupEntryPrice(s), stepper:false }));
      catState.rice.forEach(r=>
        out.push({ id:`rice:${r.key}`, key: r.sel ? riceKey(r.itemId, r.sel.type, r.sel.style) : '',
                   name:`${r.name}, ${r.label}`, qty:r.qty,
                   unitPrice: riceEntryPrice(r), stepper:false }));
      cateringProteins.forEach(p=>{
        if(catState.proteins[p.id] > 0)
          out.push({ id:`protein:${p.id}`, key: p.id, name:p.name, qty:catState.proteins[p.id], unitPrice:proteinPriceOf(p), stepper:true });
      });
      return out;
    },
    setQty(id, qty){
      const sep = id.indexOf(':');
      const kind = id.slice(0, sep), key = id.slice(sep + 1);
      if(kind === 'protein') catState.proteins[key] = Math.max(0, qty);
      else if(kind === 'soup') catState.soups = catState.soups.filter(s=> s.key !== key);
      else if(kind === 'rice') catState.rice = catState.rice.filter(r=> r.key !== key);
      renderCatering();
    }
  },
  // Cakes have no fixed price (shared directly on WhatsApp, since every
  // cake is bespoke) and no per-line quantity — each entry is one full
  // cake spec, added via "Add to Cart" and only removable, not
  // adjustable, from here. Rides along with Finger Foods/Catering when
  // "Checkout All" is used; see the checkout submit handler below.
  cake: {
    title: 'Cake Order',
    lines(){
      return cakeCart.map(c=>({
        id: c.id,
        name: `${c.occasion} Cake — ${c.tiersLabel}`,
        qty: 1,
        unitPrice: 0,
        priceLabel: 'Price via WhatsApp',
        stepper: false
      }));
    },
    setQty(id){
      cakeCart = cakeCart.filter(c=> c.id !== id);
      refreshCartUI();
    }
  }
};

const isDesktopCart = ()=> window.matchMedia('(min-width: 981px)').matches;

let lastCartCount = 0;
let cartAnnounceTimer;
let cartAutoDismissTimer;
let cartDropdownHovered = false;
const CART_AUTO_DISMISS_MS = 4500;

function announceCart(count, total){
  // Debounced so rapid +/- taps don't flood a screen reader.
  clearTimeout(cartAnnounceTimer);
  cartAnnounceTimer = setTimeout(()=>{
    document.getElementById('cartLive').textContent =
      `${count} item${count === 1 ? '' : 's'} in your order. Estimated total ${fmtNaira(total)}.`;
  }, 600);
}

function buildCartLineRow(line, src){
  const row = document.createElement('div');
  row.className = 'cart-dd-line';
  // Keyed so syncCartDropdown can patch this row in place. Rebuilding the
  // row on every quantity change detached the button from under the
  // customer's finger and swallowed the next tap.
  row.dataset.lineId = line.id;
  // Read the quantity live rather than from this closure's snapshot: the
  // row now outlives the tap, so a second quick + must not act on a stale
  // number.
  const liveQty = ()=> (src.lines().find(l=> l.id === line.id) || line).qty;

  const body = document.createElement('div');
  body.className = 'cart-dd-line-body';
  const nameEl = document.createElement('div');
  nameEl.className = 'cart-dd-line-name';
  nameEl.textContent = line.qty > 1 ? `${line.name} × ${line.qty}` : line.name;
  const priceEl = document.createElement('div');
  priceEl.className = 'cart-dd-line-price';
  // Same helper as the checkout review, so a pending line reads as pending
  // here too instead of printing NGN NaN.
  priceEl.textContent = line.priceLabel || lineTotal(line);
  body.append(nameEl, priceEl);
  row.appendChild(body);

  const ctrl = document.createElement('div');
  ctrl.className = 'cart-dd-line-qty';
  if(line.stepper){
    const dec = document.createElement('button');
    dec.type = 'button'; dec.textContent = '−';
    dec.setAttribute('aria-label', `Decrease ${line.name}`);
    dec.addEventListener('click', ()=>{ holdCartStepper(); src.setQty(line.id, liveQty() - 1); });
    const val = document.createElement('span');
    val.textContent = line.qty;
    const inc = document.createElement('button');
    inc.type = 'button'; inc.textContent = '+';
    inc.setAttribute('aria-label', `Increase ${line.name}`);
    inc.addEventListener('click', ()=>{ holdCartStepper(); src.setQty(line.id, liveQty() + 1); flashCartTotal(); });
    ctrl.append(dec, val, inc);
  } else {
    const rm = document.createElement('button');
    rm.type = 'button'; rm.textContent = '×';
    rm.setAttribute('aria-label', `Remove ${line.name}`);
    rm.addEventListener('click', ()=> src.setQty(line.id, 0));
    ctrl.appendChild(rm);
  }
  row.appendChild(ctrl);
  return row;
}

// One section per source that actually has items — omitted entirely
// when empty, so a customer with only a Finger Foods order doesn't
// see a blank "Catering Order" heading.
function buildCartSection(key){
  const src = CART_SOURCES[key];
  const lines = src.lines();
  if(!lines.length) return null;

  const section = document.createElement('div');
  section.className = 'cart-dd-section';
  section.innerHTML = `<div class="cart-dd-section-head"><span>${src.title}</span></div>`;
  const linesWrap = document.createElement('div');
  linesWrap.className = 'cart-dd-lines';
  lines.forEach(line=> linesWrap.appendChild(buildCartLineRow(line, src)));
  section.appendChild(linesWrap);
  return section;
}

function renderCartDropdown(){
  cartDropdownBody.innerHTML = '';
  const sections = ['ff','cat','cake'].map(buildCartSection).filter(Boolean);
  if(!sections.length){
    const empty = document.createElement('p');
    empty.className = 'cart-dropdown-empty';
    empty.textContent = 'Nothing added yet.';
    cartDropdownBody.appendChild(empty);
    cartRenderedSig = cartLineSignature();
    return;
  }
  sections.forEach(s=> cartDropdownBody.appendChild(s));
  cartRenderedSig = cartLineSignature();
}

let cartRenderedSig = null;

/* Which rows exist, ignoring their quantities — the only thing that
actually needs a rebuild. */
function cartLineSignature(){
  return ['ff','cat','cake'].map(k=>{
    const lines = CART_SOURCES[k].lines();
    return k + ':' + lines.map(l=> l.id).join(',');
  }).join('|');
}

/* Patches the open dropdown in place. Adding or removing a row still
rebuilds, but a quantity bump only rewrites the numbers, so the button
under the customer's finger survives its own click. Rebuilding it was the
reason a tap did nothing: iOS had already decided which element it was
going to deliver the click to, and that element no longer existed. */
function syncCartDropdown(){
  const sig = cartLineSignature();
  if(sig !== cartRenderedSig){ renderCartDropdown(); return; }
  const byId = new Map();
  ['ff','cat','cake'].forEach(k=> CART_SOURCES[k].lines().forEach(l=> byId.set(l.id, l)));
  cartDropdownBody.querySelectorAll('.cart-dd-line').forEach(row=>{
    const line = byId.get(row.dataset.lineId);
    if(!line) return;
    const nameEl = row.querySelector('.cart-dd-line-name');
    if(nameEl) nameEl.textContent = line.qty > 1 ? `${line.name} × ${line.qty}` : line.name;
    const qtyEl = row.querySelector('.cart-dd-line-qty span');
    if(qtyEl) qtyEl.textContent = line.qty;
    const priceEl = row.querySelector('.cart-dd-line-price');
    if(priceEl) priceEl.textContent = line.priceLabel || lineTotal(line);
  });
}

function getCartTotals(){
  const allLines = [...CART_SOURCES.ff.lines(), ...CART_SOURCES.cat.lines(), ...CART_SOURCES.cake.lines()];
  return {
    count: allLines.reduce((n,l)=> n + l.qty, 0),
    total: allLines.reduce((n,l)=> n + lineAmount(l), 0)
  };
}

/* A + tapped on a menu row (not inside the cart) should bring the cart up
rather than quietly changing a number the customer can't see. Same hold as
the dropdown's own steppers, so the panel doesn't time out mid-burst. */
function showCartAfterMenuBump(){
  // A menu-row + on soups/rice only edits that row's pending quantity; it
  // commits nothing to the cart. Opening the cart there raised the backdrop
  // over an empty panel and swallowed the next tap (the Add to Cart button).
  if(!getCartTotals().count) return;
  holdCartStepper();
  flashCartTotal();
  // This ran inside a menu row's own click, which is outside the widget —
  // whatever the cart does next (open, or stay open and just patch), that
  // same click must not then bubble out and close it.
  suppressOutsideClose = true;
  setTimeout(()=>{ suppressOutsideClose = false; }, 0);
}

/* Confirms a quantity bump landed where the customer is looking: the total
flashes red and grows toward them, then settles back to ink. Called straight
after setQty so it runs against the total updateCartIcon has just written.
The class is removed on animationend rather than a timer, so a rapid burst
restarts the animation cleanly instead of stacking timeouts. */
let cartTotalFlashTimer;
function flashCartTotal(){
  if(!cartDropdownTotal) return;
  // A reduced-motion customer still needs to see the number change; it just
  // doesn't get the movement.
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){
    cartDropdownTotal.classList.add('is-flashing');
    clearTimeout(cartTotalFlashTimer);
    cartTotalFlashTimer = setTimeout(()=> cartDropdownTotal.classList.remove('is-flashing'), 450);
    return;
  }
  cartDropdownTotal.classList.remove('is-bumping');
  void cartDropdownTotal.offsetWidth; // force reflow so the animation re-runs on every tap
  cartDropdownTotal.classList.add('is-bumping');
}
cartDropdownTotal.addEventListener('animationend', (e)=>{
  if(e.animationName === 'cartTotalBump') cartDropdownTotal.classList.remove('is-bumping');
  if(e.animationName === 'cartTotalFlash') cartDropdownTotal.classList.remove('is-flashing');
});

/* ============================================================
   CART ICON ATTENTION PULSE — every 20s, briefly pulses the nav
   cart icon while it's on screen and holds at least one item, as a
   lightweight nudge to come back and finish checking out.
============================================================ */
let cartIconInView = false;
new IntersectionObserver((entries)=>{
  entries.forEach(entry=> cartIconInView = entry.isIntersecting);
}, { threshold: 0 }).observe(cartIconBtn);

setInterval(()=>{
  if(!getCartTotals().count) return;
  // Below 981px the header icon is hidden, so the nudge lands on the
  // dock's Cart button instead — and only while that face is showing
  // (the cart summary already states the count and total).
  const target = isDesktopCart()
    ? (cartIconInView ? cartIconBtn : null)
    : (!mobileDock.hidden && !dockNavFace.hidden ? dockCartBtn : null);
  if(!target) return;
  target.classList.add('cart-pulse');
  setTimeout(()=> target.classList.remove('cart-pulse'), 1000);
}, 20000);

function scheduleCartAutoDismiss(){
  clearTimeout(cartAutoDismissTimer);
  if(cartDropdownHovered) return; // don't count down while the cursor is on it
  if(cartStepperHeld) return; // a +/- burst is in progress; holdCartStepper re-arms it
  cartAutoDismissTimer = setTimeout(closeCartDropdown, CART_AUTO_DISMISS_MS);
}

/* A +/- tap inside the dropdown must not be the last thing that happens to
it. Two separate faults used to close it mid-burst:
 1. it only reopened after a setQty on desktop (the count-changed branch in
    updateCartIcon is gated on isDesktopCart), so on a phone the customer
    was left tapping a panel that had already gone, and
 2. the 4.5s auto-dismiss kept counting down under their thumb, so even on
    desktop a slow burst got cut off between taps.
cartStepperHeld covers both: while it is set the dropdown stays open and
the auto-dismiss is held off rather than firing mid-burst. */
let cartStepperHeld = 0;

function holdCartStepper(){
  clearTimeout(cartStepperHeld);
  // Long enough to bridge the gaps in a deliberate burst, short enough that
  // the cart still steps out of the way on its own afterwards.
  cartStepperHeld = setTimeout(()=>{
    cartStepperHeld = 0;
    if(cartOpen) scheduleCartAutoDismiss();
  }, 6000);
  clearTimeout(cartAutoDismissTimer);
  if(!cartOpen) openCartDropdown();
}
cartDropdown.addEventListener('mouseenter', ()=>{
  cartDropdownHovered = true;
  clearTimeout(cartAutoDismissTimer);
});
cartDropdown.addEventListener('mouseleave', ()=>{
  cartDropdownHovered = false;
  if(cartOpen) scheduleCartAutoDismiss();
});

const cartBackdrop = document.getElementById('cartBackdrop');
// The lock has to go on <html>, not <body>: the base reset already sets
// overflow-x:hidden on <html>, and once the root's overflow isn't
// `visible` the viewport stops taking its overflow from <body> — so
// locking <body> alone does nothing to page scrolling.
// Keyed by owner ('cart', 'walkthrough', ...) rather than counted, so a
// repeat lock from the same owner can't leak and leave the page frozen
// (e.g. two cart-opens landing in the same tick).
const scrollLockOwners = new Set();
function lockBodyScroll(owner){
  scrollLockOwners.add(owner);
  document.documentElement.style.overflow = 'hidden';
}
function unlockBodyScroll(owner){
  scrollLockOwners.delete(owner);
  if(scrollLockOwners.size === 0) document.documentElement.style.overflow = '';
}

/* ============================================================
   ONBOARDING WALKTHROUGH — a generic, reusable "spotlight this
   element and say something about it, once" primitive. Only one step
   is wired up right now (see the first-add branch in updateCartIcon()
   below), but showWalkthroughStep() takes any target/text/storageKey
   so more can be added later without new plumbing.
============================================================ */
const walkthroughBackdrop     = document.getElementById('walkthroughBackdrop');
const walkthroughTip          = document.getElementById('walkthroughTip');
const walkthroughTipText      = document.getElementById('walkthroughTipText');
const walkthroughTipDismissBtn = document.getElementById('walkthroughTipDismiss');
let walkthroughActive = null; // the current step's dismiss(), or null

function positionWalkthroughTip(target){
  const rect = target.getBoundingClientRect();
  const margin = 14;
  walkthroughTip.classList.remove('walkthrough-tip--above');
  // Measure first at a provisional spot so getBoundingClientRect below
  // reflects the tip's real (wrapped) size at this viewport width.
  walkthroughTip.style.left = '0px';
  walkthroughTip.style.top = '0px';
  const tipRect = walkthroughTip.getBoundingClientRect();

  let left = Math.min(
    Math.max(16, rect.right - tipRect.width),
    window.innerWidth - tipRect.width - 16
  );
  let top = rect.bottom + margin;
  if(top + tipRect.height > window.innerHeight - 16){
    top = rect.top - tipRect.height - margin;
    walkthroughTip.classList.add('walkthrough-tip--above');
  }

  walkthroughTip.style.left = `${left}px`;
  walkthroughTip.style.top = `${top}px`;
  const arrowLeft = Math.max(16, Math.min(rect.left + rect.width / 2 - left, tipRect.width - 16));
  walkthroughTip.style.setProperty('--wt-arrow-left', `${arrowLeft}px`);
}

function hasSeenWalkthrough(key){
  try{ return !!localStorage.getItem(key); }catch(e){ return true; } // storage unusable — don't show
}
function markWalkthroughSeen(key){
  try{ localStorage.setItem(key, '1'); }catch(e){}
}

function showWalkthroughStep({ target, text, storageKey }){
  if(storageKey && hasSeenWalkthrough(storageKey)) return;
  if(walkthroughActive) walkthroughActive();

  walkthroughTipText.textContent = text;
  // Lifts the mobile dock above the walkthrough backdrop so its cart
  // button can be the thing being pointed at (see index.css).
  document.body.classList.add('walkthrough-open');
  walkthroughBackdrop.hidden = false;
  walkthroughTip.hidden = false;
  target.classList.add('walkthrough-highlight');
  positionWalkthroughTip(target);
  requestAnimationFrame(()=>{
    walkthroughBackdrop.classList.add('open');
    walkthroughTip.classList.add('open');
  });
  lockBodyScroll('walkthrough');

  const reposition = ()=> positionWalkthroughTip(target);
  window.addEventListener('resize', reposition);
  window.addEventListener('scroll', reposition, { passive:true, capture:true });

  let dismissed = false;
  let autoDismissTimer;
  function dismiss(){
    if(dismissed) return;
    dismissed = true;
    clearTimeout(autoDismissTimer);
    walkthroughBackdrop.classList.remove('open');
    walkthroughTip.classList.remove('open');
    document.body.classList.remove('walkthrough-open');
    target.classList.remove('walkthrough-highlight');
    unlockBodyScroll('walkthrough');
    window.removeEventListener('resize', reposition);
    window.removeEventListener('scroll', reposition, { capture:true });
    document.removeEventListener('keydown', onKeydown);
    walkthroughBackdrop.removeEventListener('click', dismiss);
    walkthroughTipDismissBtn.removeEventListener('click', dismiss);
    target.removeEventListener('click', dismiss);
    setTimeout(()=>{
      walkthroughBackdrop.hidden = true;
      walkthroughTip.hidden = true;
    }, 260);
    if(storageKey) markWalkthroughSeen(storageKey);
    if(walkthroughActive === dismiss) walkthroughActive = null;
  }
  function onKeydown(e){ if(e.key === 'Escape') dismiss(); }

  document.addEventListener('keydown', onKeydown);
  walkthroughBackdrop.addEventListener('click', dismiss);
  walkthroughTipDismissBtn.addEventListener('click', dismiss);
  // Clicking the spotlighted element itself both ends the tour and
  // still performs whatever it normally does (e.g. opens the cart) —
  // nothing here calls preventDefault/stopPropagation.
  target.addEventListener('click', dismiss);

  autoDismissTimer = setTimeout(dismiss, 8000);
  walkthroughActive = dismiss;
}

const WALKTHROUGH_CART_KEY = 'lc_walkthrough_cart_seen_v1';
// Guards against the initial cart-restore-from-storage render (a page
// load with a saved cart, not a real "just added something" moment)
// counting as the first add — flipped true once init below settles.
let cartOnboardingReady = false;

// `cartOpen` rather than the .open class: that class lands a frame later
// (see the rAF below), so two adds in the same frame would otherwise both
// look like "not open yet" and each re-run the open path, double-locking.
let cartOpen = false;
// Opening isn't always a direct click on the widget — adding an item
// auto-opens the cart too, and that click (e.g. a menu "+") bubbles past
// cartWidget up to the outside-click listener below in this same tick.
// Suppress it for the rest of this tick so that bubble doesn't read as
// "clicked outside" and immediately close the cart it just opened.
let suppressOutsideClose = false;
function openCartDropdown(){
  // Already showing: patch it in place rather than rebuilding. A rebuild
  // detaches the row the click came from, and that same click then reaches
  // the outside-click listener with a target that is no longer inside the
  // widget — which read as "clicked outside" and shut the panel mid-burst.
  // This is the desktop-only path (the count-changed branch in
  // updateCartIcon is gated on isDesktopCart), which is why mobile was fine.
  if(cartOpen){ syncCartDropdown(); return; }
  renderCartDropdown();
  cartOpen = true;
  suppressOutsideClose = true;
  setTimeout(()=>{ suppressOutsideClose = false; }, 0);
  cartDropdown.hidden = false;
  requestAnimationFrame(()=> cartDropdown.classList.add('open'));
  cartIconBtn.setAttribute('aria-expanded', 'true');
  cartBackdrop.hidden = false;
  requestAnimationFrame(()=> cartBackdrop.classList.add('open'));
  lockBodyScroll('cart');
}
function closeCartDropdown(){
  if(!cartOpen) return;
  cartOpen = false;
  cartDropdown.classList.remove('open');
  cartIconBtn.setAttribute('aria-expanded', 'false');
  clearTimeout(cartAutoDismissTimer);
  setTimeout(()=>{ if(!cartOpen) cartDropdown.hidden = true; }, 240);
  cartBackdrop.classList.remove('open');
  setTimeout(()=>{ if(!cartOpen) cartBackdrop.hidden = true; }, 240);
  unlockBodyScroll('cart');
}
function toggleCartDropdown(){
  if(cartOpen) closeCartDropdown();
  else openCartDropdown();
}

cartIconBtn.addEventListener('click', (e)=>{ e.stopPropagation(); toggleCartDropdown(); });
document.getElementById('cartDropdownClose').addEventListener('click', closeCartDropdown);
// Unconditional (not gated on the dropdown's own .open class, unlike the
// generic outside-click listener below) — the backdrop's only job is
// "tap me to close the cart", so it always does exactly that.
cartBackdrop.addEventListener('click', closeCartDropdown);
document.getElementById('cartClearBtn').addEventListener('click', ()=>{
  cakeCart = [];
  clearFingerFoodAndCateringCart();
  try{ localStorage.removeItem(CHECKOUT_STORAGE_KEY); }catch(e){} // saved details go with the cart
  refreshCartUI(); // count drops to 0, which hides the widget and closes the dropdown
  showToast('Cart cleared.');
});
document.addEventListener('click', (e)=>{
  if(!cartOpen || suppressOutsideClose) return;
  // A target that is no longer in the document was detached by our own
  // repaint (a row rebuilt because a line was added or removed). It can
  // never be a genuine click outside the widget, so it must not close it.
  if(e.target && !e.target.isConnected) return;
  if(cartWidget.contains(e.target)) return; // clicks on the icon/panel itself aren't "outside"
  closeCartDropdown();
});
document.addEventListener('keydown', (e)=>{
  if(e.key === 'Escape' && cartOpen) closeCartDropdown();
});

function updateCartIcon(){
  const { count, total } = getCartTotals();

  if(!count){
    cartWidget.hidden = true;
    lastCartCount = 0;
    if(cartOpen) closeCartDropdown();
    return;
  }

  cartWidget.hidden = false;
  cartIconBadge.textContent = count;
  cartDropdownTotal.textContent = fmtNaira(total);
  if(cartOpen) syncCartDropdown();

  if(count !== lastCartCount){
    cartIconBadge.classList.remove('pop');
    void cartIconBadge.offsetWidth; // force reflow so the animation re-runs
    cartIconBadge.classList.add('pop');
    announceCart(count, total);

    const isFirstEverAdd = cartOnboardingReady && count > lastCartCount && lastCartCount === 0;

    // The very first thing ever added, on any device, gets the
    // one-time walkthrough instead of the usual behavior below —
    // it's a clearer first "here's your cart" moment than an
    // unexplained dropdown popping open.
    if(isFirstEverAdd && !hasSeenWalkthrough(WALKTHROUGH_CART_KEY)){
      showWalkthroughStep({
        // The header icon is hidden below 981px. There the dock shows
        // its cart face after an add, so the summary button (which
        // opens the dropdown) is the thing to point at — the nav
        // face's Cart button is hidden at that moment.
        target: isDesktopCart() ? cartIconBtn : dockCartSummary,
        text: 'Click here to view & edit everything in your order, then checkout.',
        storageKey: WALKTHROUGH_CART_KEY
      });
    } else if(count > lastCartCount && isDesktopCart()){
      // Auto-pop the dropdown on desktop, only when an item was just
      // added (not on removals) — mobile stays click-only so nothing
      // pops open unexpectedly on a small screen.
      openCartDropdown();
      scheduleCartAutoDismiss();
    }
  }
  lastCartCount = count;
}

/* In-place feedback: mark cards that are in the cart, and pulse the
   quantity digit when it changes. Keyed off .qty-val so it covers
   plain menu items, the small-chops/chin-chin widgets and the
   catering protein rows without needing three separate hooks. */
const prevCardQty = new WeakMap();
function syncCartStates(){
  document.querySelectorAll('.menu-item').forEach(card=>{
    const committed = riceList.contains(card) ? catState.rice
      : soupList.contains(card) ? catState.soups
      : null;
    if(committed){
      // Rice/soup .qty-val is an in-progress stepper for a not-yet-
      // added selection, not cart truth (see their Add to Cart
      // buttons) — "in cart" means at least one committed entry for
      // this item, checked against the cart arrays directly instead.
      card.classList.toggle('in-cart', committed.some(e=> e.itemId === card.dataset.itemId));
      return;
    }
    const val = card.querySelector('.qty-val');
    if(!val){
      // A row with no stepper is "in cart" once its own chip is picked.
      // Cake Slices have no chips either — their line only exists once a
      // flavour has been added, so they read off the flavour counts.
      const sliceSelect = document.getElementById('ff-flavour-cake-slices');
      if(sliceSelect && card.contains(sliceSelect)){
        card.classList.toggle('in-cart', CAKE_SLICE_FLAVOURS.some(f=> (cakeSliceQty[f] || 0) > 0));
        return;
      }
      card.classList.toggle('in-cart', !!card.querySelector('[data-role="size"] .liter-chip.selected'));
      return;
    }
    const n = Number(val.textContent) || 0;
    card.classList.toggle('in-cart', n > 0);
    if(prevCardQty.has(card) && prevCardQty.get(card) !== n){
      val.classList.remove('bump');
      void val.offsetWidth;
      val.classList.add('bump');
    }
    prevCardQty.set(card, n);
  });
}

/* ============================================================
   CART PERSISTENCE — the whole order-in-progress (finger foods,
   catering, queued cakes) is mirrored to localStorage on every change
   and rebuilt on load, so a refresh or a trip to the gallery page
   doesn't wipe it. Expires after CART_TTL_MS so a stale order from
   last week doesn't greet a returning visitor. Restoring drives the
   real menu widgets with .click() so their own internal state (chips,
   steppers) stays consistent with what's in the cart.
============================================================ */
const CART_STORAGE_KEY = 'lcCartV1';
const CART_TTL_MS = 3 * 24 * 60 * 60 * 1000;
// Starts true so the initial renderFF()/renderCatering() at load can't
// wipe the saved cart before restoreCartState() has read it.
let cartRestoring = true;

function saveCartState(){
  if(cartRestoring) return;
  try{
    // n/tot are a summary for gallery.js, which has no cart code of its
    // own but shows the same count and total in its dock.
    const { count, total } = getCartTotals();
    if(!count){ localStorage.removeItem(CART_STORAGE_KEY); return; }
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify({
      t: Date.now(), n: count, tot: total,
      ff: ffState, sl: cakeSliceQty, cat: catState, cake: cakeCart, cid: cakeIdCounter
    }));
  }catch(e){ /* private mode / quota — persistence is best-effort */ }
}

function restoreCartState(){
  let saved;
  try{
    saved = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) || 'null');
  }catch(e){ cartRestoring = false; return; }
  if(!saved || typeof saved !== 'object' || Date.now() - saved.t > CART_TTL_MS){
    cartRestoring = false;
    try{ localStorage.removeItem(CART_STORAGE_KEY); }catch(e){}
    return;
  }
  try{
    const qtyOf = v => Math.max(0, Math.min(999, Math.floor(Number(v)) || 0));

    // Finger foods
    ALL_FF_ITEMS.forEach(item=>{ ffState[item.id] = qtyOf(saved.ff && saved.ff[item.id]); });
    // Cake Slices restore per flavour. A cart saved before that existed
    // carried a single 'fl' flavour instead, so those simply come back with
    // no slices rather than half-restored.
    CAKE_SLICE_FLAVOURS.forEach(f=>{ cakeSliceQty[f] = qtyOf(saved.sl && saved.sl[f]); });
    ffWidgets.forEach(w=> w.restoreSelection && w.restoreSelection());
    renderFF();

    // Catering: proteins are plain counts; soups/rice re-drive their chips.
    cateringProteins.forEach(p=>{ catState.proteins[p.id] = qtyOf(saved.cat && saved.cat.proteins && saved.cat.proteins[p.id]); });
    const clickChip = (root, sel)=>{ const c = root.querySelector(sel); if(c) c.click(); return c; };
    // Soups replay like rice below: stage each saved entry's chips and
    // quantity on its row, click Add, and let the row reset itself
    // before the next entry — so repeats and different proteins land
    // back as separate entries. A stored size/protein that no longer
    // matches the live menu is skipped rather than pasted into a
    // selector.
    (Array.isArray(saved.cat && saved.cat.soups) ? saved.cat.soups : []).forEach(s=>{
      if(!s || !s.sel || !s.itemId) return;
      const soup = cateringSoups.find(i=> i.id === s.itemId);
      if(!soup || !soup.sizes.some(o=> o.label === s.sel.label)) return;
      if(!SOUP_PROTEINS.includes(s.sel.protein)) return;
      const row = document.querySelector('#soupList [data-item-id="' + s.itemId + '"]');
      if(!row) return;
      if(!clickChip(row, '[data-role="size"] .liter-chip[data-label="' + s.sel.label + '"]')) return;
      if(!clickChip(row, '[data-role="protein"] .liter-chip[data-value="' + s.sel.protein + '"]')) return;
      for(let i = 1; i < qtyOf(s.qty); i++) row.querySelector('[data-role="qty-row"] [data-act="inc"]').click();
      const addBtn = row.querySelector('[data-role="add-btn"]');
      if(addBtn) addBtn.click();
    });
    // Rice is an array of committed entries now (possibly several for the
    // same item), not one slot per item id — replay each one in full:
    // stage its chips/qty on that item's row, then click Add, same as a
    // real user would, so it lands back in catState.rice as its own entry
    // and the row resets clean before the next saved entry (if any).
    (Array.isArray(saved.cat && saved.cat.rice) ? saved.cat.rice : []).forEach(r=>{
      if(!r || !r.sel || !r.itemId) return;
      const row = document.querySelector('#riceList [data-item-id="' + r.itemId + '"]');
      if(!row) return;
      if(!clickChip(row, '[data-role="type"] .liter-chip[data-value="' + r.sel.type + '"]')) return;
      if(!clickChip(row, '[data-role="style"] .liter-chip[data-value="' + r.sel.style + '"]')) return;
      if(r.sel.sides) clickChip(row, '[data-role="sides"] .liter-chip[data-value="' + r.sel.sides + '"]');
      for(let i = 1; i < qtyOf(r.qty); i++) row.querySelector('[data-role="qty-wrap"] [data-act="inc"]').click();
      const addBtn = row.querySelector('[data-role="add-btn"]');
      if(addBtn) addBtn.click();
    });
    renderCatering();

    // Cakes
    if(Array.isArray(saved.cake)){
      cakeCart = saved.cake.filter(c=> c && typeof c.occasion === 'string' && typeof c.tiersLabel === 'string' && Array.isArray(c.tierDetails));
      cakeIdCounter = Math.max(Number(saved.cid) || 0, ...cakeCart.map(c=> Number(c.id) || 0));
    }
  } catch(err) {
    // A saved cart that can't be replayed (edited by hand, or from an
    // older menu) is dropped rather than left to fail on every load.
    try{ localStorage.removeItem(CART_STORAGE_KEY); }catch(e){}
    ALL_FF_ITEMS.forEach(item=>{ ffState[item.id] = 0; });
    CAKE_SLICE_FLAVOURS.forEach(f=>{ cakeSliceQty[f] = 0; });
    catState.soups = []; catState.rice = [];
    cateringProteins.forEach(p=>{ catState.proteins[p.id] = 0; });
    cakeCart = [];
    renderFF();
    renderCatering();
  } finally {
    cartRestoring = false;
  }
  refreshCartUI();
}

// renderDock() before updateCartIcon(): the first-add walkthrough in
// there spotlights the dock's cart summary, which has to be showing
// already or it measures as a zero-size rect.
function refreshCartUI(){ syncCartStates(); renderDock(); updateCartIcon(); saveCartState(); }

/* ============================================================
   GALLERY → MENU ARRIVALS — the gallery lightbox's Order button
   links here with ?order=… (plus ?occasion=… for cakes). Land on the
   right menu, pulse it, say what to do next, then drop the query so
   a refresh doesn't repeat the prompt.
============================================================ */
function pulseArrival(el){
  if(!el) return;
  el.classList.remove('arrival-pulse');
  void el.offsetWidth;
  el.classList.add('arrival-pulse');
  setTimeout(()=> el.classList.remove('arrival-pulse'), 2800);
}

function handleOrderArrival(){
  const params = new URLSearchParams(location.search);
  const order = params.get('order');
  if(!order) return;

  if(order === 'cake'){
    // Only an occasion the form actually offers — the query is
    // user-editable, and an unknown value would leave the select blank.
    const occasion = params.get('occasion');
    if(occasion && [...cakeOccasionEl.options].some(o=> o.value === occasion)){
      cakeOccasionEl.value = occasion;
      cakeOccasionEl.dispatchEvent(new Event('change'));
    }
    document.getElementById('cakes').scrollIntoView({ behavior:'smooth', block:'start' });
    pulseArrival(document.getElementById('cakeForm'));
    showToast('How would you like the cake?');
  } else if(order === 'smallchops'){
    const section = document.getElementById('finger-foods');
    section.scrollIntoView({ behavior:'smooth', block:'start' });
    pulseArrival(section.querySelector('.menu-item'));
    showToast('Complete your small chops order.');
  } else if(order === 'catering'){
    // Land on the booking CTA, not the soup list: someone who tapped
    // "Book your event" on a catering photo wants a quote, not litres.
    const book = document.getElementById('cateringBook');
    (book || document.getElementById('catering')).scrollIntoView({ behavior:'smooth', block:'center' });
    pulseArrival(book);
    showToast('Planning an event? Tap Book Event Catering below.');
  } else {
    return;
  }

  // Keep the hash so a refresh still lands on the section, but drop the
  // query so it doesn't re-pulse or re-force the occasion.
  history.replaceState(null, '', location.pathname + location.hash);
}

// renderFF()/renderCatering()/restoreCartState() call refreshCartUI()
// internally — they must run after every const/function above is
// initialized (cartWidget, prevCardQty, etc.), or the page throws a TDZ
// ReferenceError on load and the cart widget never initializes. See git
// history for the incident.
renderFF();
renderCatering();
restoreCartState();
// Repaints everything that shows a price from the catalogue in PRICES:
// the small-chops widgets, every menu row, then the cart dropdown, whose
// lines re-resolve their price on every read.
function repaintPrices(){
  try{
    ffWidgets.forEach(w=>{ if(w.syncPrice) w.syncPrice(); });
    document.querySelectorAll('.menu-item[data-item-id]').forEach(row=>{ if(row.syncPrice) row.syncPrice(); });
    refreshCartUI();
  }catch(e){ /* a repaint must never break a working menu */ }
}

// The rows above rendered from the baked-in constants. If the owner has
// since changed a price, the catalogue fetch repaints them in place.
// A failed fetch changes nothing: every element keeps the figure it has.
let pricesCheckedAt = 0;
async function refreshPrices(){
  const ok = await loadPrices();
  if(!ok) return false;   // menu keeps its constants; nothing to repaint
  pricesCheckedAt = Date.now();
  repaintPrices();
  return true;
}

refreshPrices();

// A page left open is the normal case — the owner changes a price while a
// customer is already on the menu, so the catalogue is re-read whenever the
// tab comes back rather than only at load. The 15s floor keeps a quick
// tab-flip from turning into a fetch per flick.
document.addEventListener('visibilitychange', ()=>{
  if(document.visibilityState !== 'visible') return;
  if(Date.now() - pricesCheckedAt < 15000) return;
  refreshPrices();
});
handleOrderArrival();
// From here on, any cart-count change reflects a real user action
// (add/remove), not the initial restore-from-storage render above —
// safe for the first-add walkthrough to key off of.
cartOnboardingReady = true;
