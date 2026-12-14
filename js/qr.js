// ============================================================================
//  QR codes (as SVG), for the text phone's set-up link.
//  Uses the small qrcode-generator library, loaded only when a QR code is needed.
// ============================================================================
const LIB = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm';
let lib = null;

/** Put a QR code for `text` into the element `box`. Leaves it empty if the library can't load. */
export async function drawQr(box, text) {
    try {
        if (!lib) { const m = await import(LIB); lib = m.default || m; }
        const q = lib(0, 'M');
        q.addData(text);
        q.make();
        box.innerHTML = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
    } catch (e) {
        box.textContent = '';
    }
}
