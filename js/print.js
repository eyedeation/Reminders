// ============================================================================
//  Printing: reminder letters (A4, address in the window of a window envelope)
//  and address labels (Avery-style A4 sheets).
//
//  Pages are built as HTML and printed from a hidden frame, so nothing opens in
//  a new window. Choose "Actual size" / 100% in the print dialog (not "Fit").
// ============================================================================

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lines = s => String(s || '').split('\n').map(x => x.trim()).filter(Boolean);

/**
 * Where the recipient's address goes, in mm from the top-left of the A4 page. The usual UK
 * window envelopes (DL and C5, with the A4 sheet folded in three or in half) show an area about
 * 20 mm from the left and 50 mm from the top. Settings can move it for other envelopes.
 */
export const ENVELOPE = { top: 50, left: 20, width: 85, height: 40 };

/** Label sheets (A4): columns x rows, label size, the sheet's top/left margins and the step between labels, all in mm. */
export const LABEL_SHEETS = {
    L7160: { name: '21 per sheet (3 x 7, 63.5 x 38.1 mm) - e.g. Avery L7160', cols: 3, rows: 7, w: 63.5, h: 38.1, top: 15.15, left: 7.25, dx: 66.04, dy: 38.1 },
    L7162: { name: '16 per sheet (2 x 8, 99.1 x 33.9 mm) - e.g. Avery L7162', cols: 2, rows: 8, w: 99.1, h: 33.9, top: 12.9, left: 4.65, dx: 101.6, dy: 33.9 },
    L7163: { name: '14 per sheet (2 x 7, 99.1 x 38.1 mm) - e.g. Avery L7163', cols: 2, rows: 7, w: 99.1, h: 38.1, top: 15.15, left: 4.65, dx: 101.6, dy: 38.1 },
    L7159: { name: '24 per sheet (3 x 8, 63.5 x 33.9 mm) - e.g. Avery L7159', cols: 3, rows: 8, w: 63.5, h: 33.9, top: 12.9, left: 7.25, dx: 66.04, dy: 33.9 },
};

/** A client's postal address as lines (the same as the database's _rm_postal). */
export function postalLines(c) {
    const name = [c.title, c.first_name, c.last_name].map(x => (x || '').trim()).filter(Boolean).join(' ');
    return [name, c.address1, c.address2, c.town, c.county, (c.postcode || '').toUpperCase()].map(x => (x || '').trim()).filter(Boolean);
}

const longDate = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * One A4 letter. p = practice {name, settings}; letter = {address (text, one line each), body, showLogo, date}.
 */
export function letterPage(p, letter) {
    const s = p.settings || {};
    const env = { ...ENVELOPE, top: Number(s.envelopeTop) || ENVELOPE.top, left: Number(s.envelopeLeft) || ENVELOPE.left };
    const logo = letter.showLogo !== false && s.logoUrl ? `<img class="logo" src="${esc(s.logoUrl)}" alt="">` : '';
    const from = [s.displayName || p.name, ...lines(s.address), s.phone ? 'Tel: ' + s.phone : '', s.replyTo || ''].filter(Boolean);
    return `<section class="page">
        ${logo}
        <div class="from">${from.map((x, i) => i === 0 ? `<b>${esc(x)}</b>` : esc(x)).join('<br>')}</div>
        <div class="to" style="top:${env.top}mm;left:${env.left}mm;width:${env.width}mm;height:${env.height}mm">${lines(letter.address).map(esc).join('<br>')}</div>
        <div class="date" style="top:${env.top + env.height + 5}mm">${esc(letter.date || longDate(new Date()))}</div>
        <div class="body" style="top:${env.top + env.height + 17}mm">${esc(letter.body).replace(/\n/g, '<br>')}</div>
    </section>`;
}

const LETTER_CSS = `
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; }
    body { font: 11pt/1.45 Arial, Helvetica, sans-serif; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .page { position: relative; width: 210mm; height: 297mm; overflow: hidden; page-break-after: always; break-after: page; }
    .page:last-child { page-break-after: auto; break-after: auto; }
    .logo { position: absolute; top: 14mm; left: 20mm; max-width: 70mm; max-height: 26mm; object-fit: contain; }
    .from { position: absolute; top: 14mm; right: 18mm; width: 75mm; text-align: right; font-size: 9.5pt; line-height: 1.35; }
    .to { position: absolute; font-size: 11pt; line-height: 1.3; overflow: hidden; }
    .date { position: absolute; right: 18mm; }
    .body { position: absolute; left: 20mm; right: 20mm; bottom: 18mm; overflow: hidden; }
    .test { position: absolute; border: 0.3mm dashed #888; }
    .note { position: absolute; left: 20mm; right: 20mm; top: 150mm; font-size: 10pt; color: #444; }
    @media screen { body { background: #ccc; } .page { background: #fff; margin: 8mm auto; box-shadow: 0 2px 12px rgba(0,0,0,.3); } }
`;

/** The letters as one printable document. */
export function lettersDocument(p, letters) {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Letters</title><style>${LETTER_CSS}</style></head>
        <body>${letters.map(l => letterPage(p, l)).join('')}</body></html>`;
}

/** A test page: where the window will be (dashed box) with a sample address, to check against an envelope. */
export function envelopeTestDocument(p) {
    const s = p.settings || {};
    const env = { ...ENVELOPE, top: Number(s.envelopeTop) || ENVELOPE.top, left: Number(s.envelopeLeft) || ENVELOPE.left };
    const page = letterPage(p, { address: 'Mrs Ann Sample\n1 High Street\nAnytown\nAB1 2CD', body: '', showLogo: true })
        .replace('</section>', `<div class="test" style="top:${env.top}mm;left:${env.left}mm;width:${env.width}mm;height:${env.height}mm"></div>
            <div class="note">Test page. Fold it as you would a letter and put it in one of your window envelopes:
            the sample address (inside the dashed box) should show completely in the window. If it doesn't, change
            "Address position" in Settings > Letters and print this page again.<br><br>
            Print at actual size (100%), not "fit to page".</div></section>`);
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Envelope test</title><style>${LETTER_CSS}</style></head><body>${page}</body></html>`;
}

/** Address labels: addresses = [[line, line, ...], ...]; skip = labels already used on the first sheet. */
export function labelsDocument(addresses, sheetKey = 'L7160', skip = 0) {
    const sh = LABEL_SHEETS[sheetKey] || LABEL_SHEETS.L7160;
    const per = sh.cols * sh.rows;
    const cells = [...Array(Math.max(0, Math.min(skip, per - 1))).fill(null), ...addresses];
    const pages = [];
    for (let i = 0; i < cells.length; i += per) pages.push(cells.slice(i, i + per));
    const fontPt = sh.h < 35 ? 9 : 10;
    const css = `
        @page { size: A4; margin: 0; }
        * { box-sizing: border-box; }
        html, body { margin: 0; padding: 0; }
        body { font: ${fontPt}pt/1.25 Arial, Helvetica, sans-serif; color: #000; }
        .sheet { position: relative; width: 210mm; height: 297mm; overflow: hidden; page-break-after: always; break-after: page; }
        .sheet:last-child { page-break-after: auto; break-after: auto; }
        .label { position: absolute; width: ${sh.w}mm; height: ${sh.h}mm; padding: 4mm 5mm; overflow: hidden; display: flex; flex-direction: column; justify-content: center; }
        @media screen { body { background: #ccc; } .sheet { background: #fff; margin: 8mm auto; } .label { outline: 1px dotted #bbb; } }`;
    const html = pages.map(cells => `<section class="sheet">${cells.map((a, i) => {
        const col = i % sh.cols, row = Math.floor(i / sh.cols);
        const pos = `top:${(sh.top + row * sh.dy).toFixed(2)}mm;left:${(sh.left + col * sh.dx).toFixed(2)}mm`;
        return `<div class="label" style="${pos}">${a ? a.map(esc).join('<br>') : ''}</div>`;
    }).join('')}</section>`).join('');
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Address labels</title><style>${css}</style></head><body>${html}</body></html>`;
}

/**
 * Print an HTML document from a hidden frame (waits for the logo to load first).
 * Resolves when the print dialog has closed (it can't tell whether the person printed or cancelled).
 */
export function printDocument(html) {
    return new Promise(resolve => {
        const frame = document.createElement('iframe');
        Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });
        document.body.append(frame);
        const doc = frame.contentDocument;
        doc.open(); doc.write(html); doc.close();
        const go = () => {
            const w = frame.contentWindow;
            let done = false;
            const finish = () => { if (done) return; done = true; setTimeout(() => frame.remove(), 1000); resolve(); };
            w.addEventListener('afterprint', finish);
            w.focus();
            w.print();
            setTimeout(finish, 500);     // print() blocks in most browsers; this covers those where it doesn't
        };
        const imgs = [...doc.images];
        let left = imgs.filter(i => !i.complete).length;
        if (!left) { setTimeout(go, 100); return; }
        const one = () => { if (--left <= 0) setTimeout(go, 100); };
        imgs.forEach(i => { if (!i.complete) { i.addEventListener('load', one); i.addEventListener('error', one); } });
        setTimeout(() => { if (left > 0) { left = 0; go(); } }, 5000);
    });
}
