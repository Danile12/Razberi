const paths = {
  folder:'M3 5q0-1 1-1h5l3 3h8q1 0 1 1v11H3ZM3 10h18',
  mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 11a7 7 0 0 0 14 0M12 18v4M8 22h8',
  lock:'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  more:'M5 12h.2M12 12h.2M19 12h.2M5 11v2M12 11v2M19 11v2',
  bell:'M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3ZM10 20q2 3 4 0',
  camera:'M3 7h4l2-3h6l2 3h4v13H3ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  cloud:'M6 19a5 5 0 0 1-1-10 7 7 0 0 1 13 1 4.5 4.5 0 0 1 0 9Z',
  settings:'M9 4l1-2h4l1 2 2 1 2.4-.2 2 3.4-1.4 2V14l1.4 2-2 3.3L17 19l-2 1-1 2h-4l-1-2-2-1-2.4.3-2-3.3L4 14v-4L2.6 8.2l2-3.4L7 5ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  moon:'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z',
  sync:'M3 11a9 9 0 0 1 16-5l2 3m0-6v6h-6M21 13a9 9 0 0 1-16 5l-2-3m0 6v-6h6',
  inbox:'M3 12l3-8h12l3 8v7a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1ZM3 12h5l1.5 3h5l1.5-3h5',
  pin:'M14 3l7 7-2 2-1.6-.4-4.1 4.1-.3 3.8-8.5-8.5 3.8-.3 4.1-4.1L12 5ZM9 15l-6 6',
  archive:'M3 4h18v5H3zM5 9v11h14V9M10 13h4',
  restore:'M4 10a8.5 8.5 0 1 1 1 7M4 4v6h6M12 8v5l3 2',
  note:'M15 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10ZM15 21v-6h6M8 8h8m-8 4h4',
  link:'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l2-2',
  command:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM7 9l3 3-3 3m6 0h4',
  image:'M6 3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3V6q0-3 3-3ZM4 18l5-5 3 3 5-6 4 4M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
  file:'M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7ZM14 2v6h5M9 13h6m-6 4h4',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 5 2q-2 1-2 3m0 3h.01',
  device:'M4 4h16q2 0 2 2v10q0 1-2 1H4q-2 0-2-1V6q0-2 2-2ZM12 17v4m-4 0h8',
  phone:'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2ZM11 18h2',
  menu:'M3 6h18M3 12h18M3 18h18',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  clip:'M20 11l-9 9A6 6 0 0 1 2.5 11.5l9-9A4.2 4.2 0 0 1 17.5 8.5l-9 9a2 2 0 0 1-3-3l8-8',
  clipboard:'M9 5H6q-2 0-2 2v13q0 2 2 2h12q2 0 2-2V7q0-2-2-2h-3M9 2h6v5H9zM8 12h8m-8 4h5',
  enter:'M20 5v8q0 2-2 2H4m5-5-5 5 5 5',
  sort:'M6 4v16m-4-4 4 4 4-4M11 5h10M11 10h7m-5 5h2',
  down:'M6 9l6 6 6-6',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  list:'M4 5h.3M9 5h12M4 12h.3M9 12h12M4 19h.3M9 19h12',
  layers:'M12 2l10 5-10 5L2 7ZM2 12l10 5 10-5M2 17l10 5 10-5',
  close:'M6 6l12 12M6 18 18 6',
  copy:'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM15 5V4q0-1-2-1H5q-2 0-2 2v8q0 2 2 2',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  external:'M14 3h7v7m0-7L10 14M10 4H4v16h16v-6',
  trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  edit:'M16 4l4 4m-17 13 1-5L17 3q1-1 2 0l2 2q1 1 0 2L8 20Z',
  check:'M4 12l5 5L20 6',
  auto:'M10 4q0 7 7 8-7 1-7 8-1-7-8-8 7-1 8-8ZM18 2v6m-3-3h6m-2 11v5m-2.5-2.5h5'
};
function icon(name) {
  return `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
}
document.querySelectorAll('i[data-icon]').forEach(i => {
  i.outerHTML=icon(i.dataset.icon==='device' && window.Pocket ? 'phone' : i.dataset.icon);
});
