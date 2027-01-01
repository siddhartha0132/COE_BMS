import qrcode from 'qrcode-generator';
import { dtm } from './format';

/** Leads from the paper to the document in the portal, which says whether the code belongs to the scan on file. */
const checkAddress = ({ id, code }) => `${window.location.origin}/#/doc/${id}?check=${code}`;

/** Prints the page pictures of a document from a hidden frame, so the page around them is not printed.
    `stamp` is the server's record of this print: { id, by, at, code }. Every sheet says so across the page and below it. */
export async function printPages(stamp, pages) {
  const qr = qrcode(0, 'M');
  qr.addData(checkAddress(stamp));
  qr.make();
  const says = `${stamp.id} · printed by ${stamp.by} · ${dtm(new Date(stamp.at))}`;
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  frame.setAttribute('aria-hidden', 'true');
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument;
    doc.head.innerHTML = `<style>@page{margin:0}body{margin:0;font:9pt sans-serif;color:#222}.sheet{position:relative;height:100vh;overflow:hidden;break-after:page}.sheet:last-child{break-after:auto}
      .pg{display:block;width:100%;height:calc(100vh - 22mm);object-fit:contain}.across{position:absolute;inset:0 0 22mm;display:flex;flex-direction:column;justify-content:space-around;align-items:center;font-size:17pt;color:#000;opacity:.13}
      .across span{transform:rotate(-28deg);white-space:nowrap}.below{position:absolute;left:10mm;right:10mm;bottom:3mm;height:17mm;display:flex;gap:4mm;align-items:center}.below img{height:17mm;image-rendering:pixelated}</style>`;
    const add = (parent, tag, name, text = '') => { const x = doc.createElement(tag); x.className = name; x.textContent = text; parent.appendChild(x); return x; };
    for (let n = 1; n <= pages; n += 1) {
      const sheet = add(doc.body, 'div', 'sheet');
      const img = add(sheet, 'img', 'pg');
      img.src = `/api/documents/${encodeURIComponent(stamp.id)}/pages/${n}`;
      const across = add(sheet, 'div', 'across');
      for (let i = 0; i < 3; i += 1) add(across, 'span', '', says);
      const below = add(sheet, 'div', 'below');
      const code = add(below, 'img', '');
      code.src = qr.createDataURL(4, 8);
      add(below, 'span', '', `Copy from DEDMS, B.M.S. College of Engineering. ${says} · page ${n} of ${pages} · code ${stamp.code}. To check this paper, scan the square and sign in.`);
      await Promise.all([img.decode(), code.decode()]);
    }
    frame.contentWindow.focus();
    frame.contentWindow.print();
  } finally { setTimeout(() => frame.remove(), 60000); }        // some browsers still read it while their print window is open
}
