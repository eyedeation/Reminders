// ============================================================================
//  phone.html - setting up a practice's text phone, from the link the practice
//  admin sends (Settings > Texts > Set up the text phone):
//      phone.html?c=K7MP4QX2
//  Opened on the Android phone: download the app, install it, connect it.
//  Nobody signs in here; the code in the link is all the app needs.
// ============================================================================
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { h, clear } from './ui.js';
import { drawQr } from './qr.js';

/** The app, kept on this website (see SMS-GATEWAY.md for putting a new copy here). */
const APK = 'download/Reminders-SMS.apk';

const code = (new URLSearchParams(location.search).get('c') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const pretty = code.length === 8 ? code.slice(0, 4) + '-' + code.slice(4) : '';
const isAndroid = /Android/i.test(navigator.userAgent);
const isSamsung = /SM-|Samsung/i.test(navigator.userAgent);
const app = document.getElementById('app');
let info = null;          // what the database says about this code
let timer = null;

/** rm_sms_code_status(code), without signing in. */
async function status() {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/rm_sms_code_status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY },
        body: JSON.stringify({ p_code: code }),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
}

async function load() {
    if (code.length === 8) {
        try { info = await status(); } catch (e) { info = null; }
    }
    draw();
    // while waiting, notice when the phone connects (the app reports in)
    clearInterval(timer);
    if (info && info.state === 'waiting') {
        timer = setInterval(async () => {
            try {
                const now = await status();
                if (now.state !== 'waiting') { info = now; clearInterval(timer); draw(); }
            } catch (e) { /* try again next time */ }
        }, 5000);
    }
}

function draw() {
    const state = info ? info.state : (code ? 'error' : 'none');
    const practice = info && info.practice;
    clear(app, h('div.phonewrap',
        h('header.phonehead',
            h('img', { src: 'icon.svg', alt: '' }),
            h('div', h('h1', 'Set up the text phone'), practice ? h('p', 'for ', h('b', practice)) : h('p', 'Reminders by EyeDeation'))),
        banner(state, practice),
        state === 'connected' ? null : [
            !isAndroid ? onComputer() : null,
            h('p.lead', 'This phone will send ', practice || 'the practice', '\'s reminder texts from its own SIM card. ',
                'Use a phone that stays at the practice, ', h('b', 'plugged in, switched on and with signal'), '. Clients will see its number.'),
            steps(state),
        ],
        h('p.help.foot', 'Problems? Contact EyeDeation, or ask your practice admin for a new set-up link.')));
}

function banner(state, practice) {
    if (state === 'connected') {
        return h('div.banner.ok',
            h('h2', '✓ Connected'),
            h('p', `This phone now sends ${practice}'s reminder texts. You can close this page.`),
            h('p', 'Leave the phone plugged in, switched on and with signal. Reminders SMS shows a small notification while it is working.'));
    }
    if (state === 'expired') return h('div.banner.bad', h('h2', 'This link has run out'), h('p', 'Ask the practice admin for a new set-up link (Settings ▸ Texts ▸ Set up the text phone).'));
    if (state === 'unknown') return h('div.banner.bad', h('h2', 'This link isn\'t right'), h('p', 'It may have been typed wrongly, or a newer link has replaced it. Ask the practice admin for a new one.'));
    if (state === 'error') return h('div.banner.bad', h('h2', 'Can\'t check the link'), h('p', 'Check the phone has internet, then reload this page.'));
    if (state === 'none') return h('div.banner', h('p', 'Open the set-up link the practice sent you, so the app can connect by itself. You can still download the app here.'));
    return null;
}

function onComputer() {
    const qr = h('div.qr');
    drawQr(qr, location.href);
    return h('div.banner',
        h('h2', 'Open this page on the Android phone'),
        h('div.phonelink', qr, h('p', 'Scan this with the phone\'s camera, or e-mail the link to the phone and open it there in Chrome. ',
            'The steps below are what to do on the phone.')));
}

function steps(state) {
    const canConnect = state === 'waiting';
    return h('ol.steps',
        h('li',
            h('h3', 'Download the app'),
            h('a.btn.primary.big', { href: APK, download: 'Reminders-SMS.apk' }, '⬇ Download Reminders SMS'),
            h('p', 'Chrome may warn that the file ', h('i', 'might be harmful'), ': tap ', h('b', 'Download anyway'), '. ',
                'The app comes from EyeDeation, not the Play Store, because Google only lets messaging apps send texts from there.')),
        h('li',
            h('h3', 'Install it'),
            h('p', 'When it has downloaded, tap ', h('b', 'Open'), ' (or find ', h('i', 'Reminders-SMS.apk'), ' in the ', h('b', 'Files'), ' app under Downloads).'),
            h('ul',
                h('li', 'If it says installing unknown apps isn\'t allowed: tap ', h('b', 'Settings'), ', switch on ', h('b', 'Allow from this source'), ', then go back.'),
                h('li', isSamsung ? h('b', 'Samsung phones: ') : 'Samsung phones: ', 'if it says ', h('i', 'blocked by Auto Blocker'), ', go to ',
                    h('b', 'Settings ▸ Security and privacy ▸ Auto Blocker'), ' and switch it off. You can switch it back on once the app is installed.'),
                h('li', 'If ', h('b', 'Play Protect'), ' warns about the app: tap ', h('b', 'More details ▸ Install anyway'), '.')),
            h('p', 'Tap ', h('b', 'Install'), ', then ', h('b', 'Open'), '.')),
        h('li',
            h('h3', 'Let it send texts'),
            h('p', 'In the app, allow it to ', h('b', 'send SMS messages'), ' and to ', h('b', 'show notifications'), '. ',
                'Then tap ', h('b', 'Keep running in the background'), ' and choose ', h('b', 'Allow'), ' - otherwise the phone may stop it overnight.'),
            h('ul', h('li', 'If it says ', h('i', 'restricted setting'), ': go to ', h('b', 'Settings ▸ Apps ▸ Reminders SMS'),
                ', tap ', h('b', '⋮'), ' (top right) ▸ ', h('b', 'Allow restricted settings'), ', then try again.'))),
        h('li',
            h('h3', 'Connect it'),
            canConnect
                ? [h('p', 'Come back to this page and tap:'),
                    h('a.btn.primary.big', { href: 'rmsms://pair?code=' + code }, 'Connect this phone'),
                    h('p', 'Or type this code into the app: ', h('span.paircode', pretty)),
                    h('p.sub', 'Nothing happens when you tap it? The app isn\'t installed yet - go back to step 1. ',
                        'This page changes to "Connected" by itself when it has worked.')]
                : h('p', 'You need the set-up link from the practice (it has a connection code in it). Ask the practice admin for one.')),
        h('li',
            h('h3', 'Leave it running'),
            h('p', 'Keep the phone plugged in, switched on and with signal. The practice can send a test from ',
                h('b', 'Settings ▸ Send a test ▸ Text'), ' on the Reminders website.')));
}

load();
