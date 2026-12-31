export const DAY = 864e5;

const nf = new Intl.NumberFormat('en-IN');
/** 123456 -> "1,23,456" (Indian digit grouping). */
export const num = (n) => nf.format(n);
export const pad = (n, w = 2) => String(n).padStart(w, '0');

export const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dmy = (at) => { const d = new Date(at); return `${pad(d.getDate())} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
export const dtm = (at) => { const d = new Date(at); return `${dmy(d)}, ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export function bytes(kb) {
  if (kb >= 1048576) return (kb / 1048576).toFixed(1) + ' GB';
  if (kb >= 1024) return (kb / 1024).toFixed(kb >= 102400 ? 0 : 1) + ' MB';
  return Math.round(kb) + ' KB';
}

export const uniq = (a) => [...new Set(a)];
export const initials = (name) => name.split(/\s+/).map((w) => w[0] || '').slice(0, 2).join('').toUpperCase();
/** count(1, 'document') -> "1 document"; count(3, 'document') -> "3 documents". */
export const count = (n, one, many) => `${num(n)} ${n === 1 ? one : many || one + 's'}`;
