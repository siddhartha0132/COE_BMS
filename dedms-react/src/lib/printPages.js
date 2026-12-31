/** Prints the page pictures of a document from a hidden frame, so the page around them is not printed. */
export async function printPages(id, pages) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  frame.setAttribute('aria-hidden', 'true');
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument;
    doc.head.innerHTML = '<style>@page{margin:0}body{margin:0}img{display:block;width:100%;height:100vh;object-fit:contain;break-after:page}img:last-child{break-after:auto}</style>';
    for (let n = 1; n <= pages; n += 1) {
      const img = doc.createElement('img');
      img.src = `/api/documents/${id}/pages/${n}`;
      doc.body.appendChild(img);
      await img.decode();
    }
    frame.contentWindow.focus();
    frame.contentWindow.print();
  } finally { setTimeout(() => frame.remove(), 60000); }        // some browsers still read it while their print window is open
}
