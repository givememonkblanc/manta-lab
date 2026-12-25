const paths = {
  remora:
    '<g transform="translate(0 1) scale(.6)"><path fill="currentColor" stroke="none" d="M1 19 8 6l7 6C22 5 31 5 39 9 32 19 22 24 13 22l-8 9 2-10Z"/><path fill="currentColor" stroke="none" opacity=".68" d="M18 25q9 0 17-8-3 9-13 12Z"/><circle cx="31.5" cy="11.7" r="1.65" fill="#101114" stroke="none"/></g>',
  home: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  inbox: '<path d="m3 14 4-10h10l4 10v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zm0 0h5l2 3h4l2-3h5"/>',
  run: '<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/>',
  branch:
    '<circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M6 8v8m12 0V9a4 4 0 0 0-4-4h-2m3-3-3 3 3 3"/>',
  sliders:
    '<path d="M4 7h8m4 0h4M4 17h3m4 0h9"/><circle cx="14" cy="7" r="2.5"/><circle cx="9" cy="17" r="2.5"/>',
  arrow: '<path d="m9 6 6 6-6 6"/>',
  external: '<path d="M7 17 17 7M7 7h10v10"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14-5l-3 4m0-6v6h6m-5 3a8 8 0 0 0 14 5l3-4m0 6v-6h-6"/>',
  wave: '<path d="M2 12h4l3-8 5 16 3-8h5"/>',
  boxes: '<path d="m12 3 10 5-10 5L2 8zm-10 9 10 5 10-5M2 16l10 5 10-5"/>',
  watch: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  phone: '<path d="m7 3 3 5-2 2a13 13 0 0 0 6 6l2-2 5 3-1 4C11 22 2 13 3 4z"/>',
  message:
    '<path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2zM8 9h8m-8 4h5"/>',
  plug: '<path d="m14 4 6 6-4 4a4 4 0 0 1-6-6zm2 2 3-3m-1 5 3-3M3 21l7-7m-4 1 3 3"/>',
  warning: '<path d="m12 3 10 17H2zm0 6v4m0 3v.2"/>',
  pause: '<circle cx="12" cy="12" r="9"/><path d="M10 9v6m4-6v6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  up: '<path d="m3 17 7-7 4 4 7-8m-6 0h6v6"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  shield: '<path d="m12 3 8 3v6q-1 6-8 9-7-3-8-9V6zm-4 9 3 3 5-6"/>',
  code: '<path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/>',
  fin: '<path d="M2 17C10 16 9 7 19 4c-4 5-2 9 2 13-6 4-11-3-19 0z" fill="currentColor"/>',
};
export const icon = (name, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" fill="none" aria-hidden="true">${paths[name] || paths.wave}</svg>`;
