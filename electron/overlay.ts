type Settings = { enabled: boolean; shape: 'cross'|'dot'|'circle'|'crosshair'; color: string; thickness: number; gap: number; size: number; opacity: number };
const root = document.getElementById('sight') as HTMLDivElement | null;
function paint(settings: Settings) {
  if (!root) return;
  root.classList.toggle('hidden', !settings.enabled);
  root.dataset.shape = settings.shape;
  root.style.setProperty('--color', settings.color);
  root.style.setProperty('--thickness', `${settings.thickness}px`);
  root.style.setProperty('--gap', `${settings.gap}px`);
  root.style.setProperty('--size', `${settings.size}px`);
  root.style.setProperty('--box', `${Math.max(settings.size, settings.gap + settings.size)}px`);
  root.style.setProperty('--opacity', String(settings.opacity));
  root.querySelectorAll('.part').forEach(node => node.classList.toggle('hidden', settings.shape === 'dot' || settings.shape === 'circle'));
  root.querySelector('.dot')?.classList.toggle('hidden', settings.shape !== 'dot');
  root.querySelector('.circle')?.classList.toggle('hidden', settings.shape !== 'circle');
}
window.addEventListener('rustflow:overlay-update', (event) => paint((event as CustomEvent<Settings>).detail));
