// Coordinates belong to the raised V5.2 surfaces and their existing CSS gradients.
const toggle = document.getElementById('glassToggle');
const pointerPreference = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
const staticPreference = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
const surfaces = '.pane,.project-brief,.auth-card,.composer,.flow-card,.message-bubble,.primary,.dark-button,.circle-button,.send-button';
const rest = {x:24, y:0};
const lights = new Map();
let pointer = null;
let targetsDirty = false;
let frame = 0;
let previousTime = 0;

function enabled() {
  return pointerPreference.matches && !staticPreference.matches && !document.body.classList.contains('contrast');
}

function clearSurface(surface) {
  for (const property of ['--light-x', '--light-y', '--light-angle']) surface.style.removeProperty(property);
  lights.delete(surface);
}

function reset() {
  cancelAnimationFrame(frame);
  frame = 0;
  pointer = null;
  targetsDirty = false;
  for (const surface of lights.keys()) clearSurface(surface);
}

function updateTargets() {
  targetsDirty = false;
  for (const light of lights.values()) light.target = rest;
  if (!pointer) return;

  // Keep the parent reflection alive as the pointer crosses a nested control.
  const hit = pointer.hit ?? document.elementFromPoint(pointer.x, pointer.y);
  for (let surface = hit?.closest(surfaces); surface; surface = surface.parentElement?.closest(surfaces)) {
    const rect = surface.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    if (!lights.has(surface)) lights.set(surface, {...rest, innerX:rest.x, innerY:rest.y});
    lights.get(surface).target = {
      x:Math.max(0, Math.min(100, (pointer.x - rect.left) / rect.width * 100)),
      y:Math.max(0, Math.min(100, (pointer.y - rect.top) / rect.height * 100))
    };
  }
}

function render(now) {
  frame = 0;
  if (!enabled()) return reset();
  if (targetsDirty) updateTargets();
  const dt = Math.min(48, Math.max(0, now - previousTime));
  previousTime = now;
  // Two damped stages retain velocity when the pointer reverses between frames.
  const step = dt / 50;
  const decay = Math.exp(-step);
  let moving = false;
  for (const [surface, light] of lights) {
    if (!surface.isConnected) {
      clearSurface(surface);
      continue;
    }
    const target = light.target;
    const dx = light.innerX - target.x;
    const dy = light.innerY - target.y;
    if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(light.x - target.x), Math.abs(light.y - target.y)) < .02) {
      if (target === rest) {
        clearSurface(surface);
        continue;
      }
      if (light.x === target.x && light.y === target.y && !dx && !dy) continue;
      light.x = light.innerX = target.x;
      light.y = light.innerY = target.y;
    } else {
      light.x = target.x + (light.x - target.x + dx * step) * decay;
      light.y = target.y + (light.y - target.y + dy * step) * decay;
      light.innerX = target.x + dx * decay;
      light.innerY = target.y + dy * decay;
      moving = true;
    }
    // A fixed environment light tilts gently across the bevel, including at its center.
    const angle = 125 + (light.x - rest.x) * .44 + (light.y - rest.y) * .18;
    surface.style.setProperty('--light-x', light.x.toFixed(3) + '%');
    surface.style.setProperty('--light-y', light.y.toFixed(3) + '%');
    surface.style.setProperty('--light-angle', angle.toFixed(3) + 'deg');
  }
  if (moving) frame = requestAnimationFrame(render);
}

function wake() {
  if (frame || (!targetsDirty && !lights.size)) return;
  previousTime = performance.now();
  frame = requestAnimationFrame(render);
}

function release() {
  if (!pointer) return;
  pointer = null;
  targetsDirty = true;
  wake();
}

function aim(event) {
  if (event.pointerType !== 'mouse' || !enabled()) return;
  pointer = {x:event.clientX, y:event.clientY, hit:event.target instanceof Element ? event.target : null};
  targetsDirty = true;
  wake();
}

function refreshHit() {
  if (!pointer) return;
  pointer.hit = null;
  targetsDirty = true;
  wake();
}

document.addEventListener('pointerover', aim, {passive:true});
document.addEventListener('pointermove', aim, {passive:true});
document.addEventListener('scroll', refreshHit, {capture:true, passive:true});
window.addEventListener('resize', refreshHit);
document.documentElement.addEventListener('pointerleave', release);
document.addEventListener('pointercancel', release);
window.addEventListener('blur', release);
document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); });
pointerPreference.addEventListener('change', reset);
staticPreference.addEventListener('change', reset);

function syncReadingMode() {
  toggle.setAttribute('aria-pressed', String(document.body.classList.contains('contrast')));
  if (!enabled()) reset();
}
new MutationObserver(syncReadingMode).observe(document.body, {attributes:true, attributeFilter:['class']});
syncReadingMode();
