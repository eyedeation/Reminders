// ============================================================================
//  Start-up, sign-in, choosing the practice, and moving between screens.
//  Sign-in and licence checks work exactly as in Virtual Waiter:
//    sign in -> accept any invitations -> my practices (each with my role and
//    whether its licence is live) -> open one, or explain why not.
// ============================================================================
import * as api from './api.js';
import { ACCOUNT_URL } from './config.js';
import { S } from './state.js';
import { h, clear, toast, showError, promptBox, store } from './ui.js';
import * as upcoming from './upcoming.js';
import * as clients from './clients.js';
import * as outbox from './outbox.js';
import * as settings from './settings.js';

const app = document.getElementById('app');

// ---------------------------------------------------------------- start

async function boot() {
    if (!api.configured) { setupNeeded(); return; }
    api.onAuthChange((event) => {
        if (event === 'PASSWORD_RECOVERY') newPasswordDialog();
        if (event === 'SIGNED_OUT') { stopPractice(); authScreen(); }
    });
    try { S.user = await api.currentUser(); } catch (e) { showError(e); }
    if (S.user) await afterSignIn(); else authScreen();
}

/** The sign-in look shared by EyeDeation apps: the app's icon and name on a white card, "by eyedeation" underneath. */
function authPage(...cardContent) {
    clear(app, h('div.authpage',
        h('div.authglow'),
        h('div.authwrap',
            h('div.authcard',
                h('div.authbrand',
                    h('img.authlogo', { src: 'img/myremindersez-logo.svg', alt: 'MyRemindersEZ' }),
                    h('div.authtag', 'Recall and appointment reminders by e-mail, text and letter')),
                cardContent),
            h('a.authby', { href: 'https://eyedeation.com', target: '_blank', rel: 'noopener' },
                h('span', 'by'), h('img', { src: 'img/eyedeation-logo-white.png', alt: 'eyedeation' }),
                h('span.authmotto', 'Ideas, in focus')))));
}

function setupNeeded() {
    authPage(h('div', h('h2', 'Not connected yet'),
        h('p', 'Open ', h('code', 'js/config.js'), ' and fill in the Supabase project URL and publishable key, then reload this page.')));
}

// ---------------------------------------------------------------- sign in

function authScreen(mode = 'signin') {
    const email = h('input.input', { type: 'email', autocomplete: 'email', placeholder: 'e-mail address', value: store.get('email', '') });
    const pw = h('input.input', { type: 'password', autocomplete: mode === 'signin' ? 'current-password' : 'new-password', placeholder: 'password' });
    const name = h('input.input', { placeholder: 'your name (shown to the rest of the team)' });
    const go = h('button.btn.primary.big', { type: 'submit' }, mode === 'signin' ? 'Sign in' : 'Create account');
    const eye = h('button.pwshow', { type: 'button', 'aria-label': 'Show password', onclick: () => {
        pw.type = pw.type === 'password' ? 'text' : 'password'; eye.textContent = pw.type === 'password' ? 'Show' : 'Hide';
    } }, 'Show');
    const form = h('form.auth',
        h('h2', mode === 'signin' ? 'Welcome back' : 'Create your account'),
        h('p.sub', mode === 'signin' ? 'Sign in with your EyeDeation account.' : 'Use the e-mail address your practice (or EyeDeation) invited.'),
        mode === 'signup' ? h('label.flabel', 'Your name', name) : null,
        h('label.flabel', 'E-mail', email),
        h('label.flabel', 'Password', h('div.pwrow', pw, eye)),
        go,
        mode === 'signin'
            ? h('div.links',
                h('a', { href: '#', onclick: e => { e.preventDefault(); authScreen('signup'); } }, 'Create an account'),
                h('a', { href: '#', onclick: e => { e.preventDefault(); forgot(email.value); } }, 'Forgotten password?'))
            : h('div.links', h('a', { href: '#', onclick: e => { e.preventDefault(); authScreen('signin'); } }, 'I already have an account')));
    form.addEventListener('submit', async e => {
        e.preventDefault();
        go.disabled = true;
        try {
            store.set('email', email.value.trim());
            if (mode === 'signin') {
                await api.signIn(email.value.trim(), pw.value);
            } else {
                if (pw.value.length < 6) throw new Error('Please use a password of at least 6 characters.');
                const r = await api.signUp(email.value.trim(), pw.value, name.value.trim());
                if (!r.session) {
                    authPage(h('div.authdone',
                        h('div.authmail', '✉'),
                        h('h2', 'Check your e-mail'),
                        h('p', 'We have sent a link to ', h('b', email.value.trim()), '. Open it to finish creating your account, then sign in.'),
                        h('p.help', 'Nothing after a few minutes? Look in your junk / spam folder.'),
                        h('button.btn.primary.big', { onclick: () => authScreen('signin') }, 'Back to sign in')));
                    return;
                }
            }
            S.user = await api.currentUser();
            await afterSignIn();
        } catch (err) { showError(err); go.disabled = false; }
    });
    authPage(form);
    (mode === 'signup' ? name : email.value ? pw : email).focus();
}

async function forgot(email) {
    const e = await promptBox('Forgotten password', 'We will e-mail you a link to choose a new password.', email, { type: 'email', ok: 'Send link' });
    if (!e) return;
    try { await api.resetPassword(e.trim()); toast('Link sent - check your e-mail.', 'ok'); } catch (err) { showError(err); }
}

async function newPasswordDialog() {
    const p = await promptBox('Choose a new password', 'New password (at least 6 characters)', '', { type: 'password', ok: 'Save password' });
    if (!p) return;
    try { await api.setPassword(p); toast('Password changed.', 'ok'); } catch (e) { showError(e); }
}

const signOutLink = () => h('div.links', h('a', { href: '#', onclick: e => { e.preventDefault(); api.signOut(); } }, 'Sign out'));

// ---------------------------------------------------------------- choosing the practice

async function afterSignIn() {
    authPage(h('div.authloading', h('div.spinner'), h('p', 'Opening your practice...')));
    try {
        await api.acceptInvites();
        const all = await api.myPractices();
        const list = all.filter(m => m.licensed);
        if (!list.length) { noPracticeScreen(all); return; }
        const last = store.get('practice');
        const pick = list.length === 1 ? list[0] : list.find(m => m.practice.id === last);
        if (pick) await startPractice(pick); else choosePracticeScreen(list);
    } catch (e) {
        showError(e);
        authPage(h('div', h('h2', 'Something went wrong'), h('p', 'Could not load your practices - check the internet connection.'),
            h('button.btn.primary.big', { onclick: () => afterSignIn() }, 'Try again'), signOutLink()));
    }
}

function choosePracticeScreen(list) {
    authPage(h('div',
        h('h2', 'Choose the practice'),
        h('p.sub', 'You work at more than one - which one now?'),
        h('div.choose', list.map(m => h('button.tile', { onclick: () => startPractice(m) },
            h('b', m.practice.name), h('span.sub', m.role === 'admin' ? 'Practice admin' : 'Staff')))),
        signOutLink()));
}

/** Signed in, but no practice to use: not invited yet, or the practice's licence isn't live. */
function noPracticeScreen(all) {
    const lapsed = all.filter(m => !m.licensed);
    authPage(h('div',
        lapsed.length
            ? [h('h2', 'Licence not active'),
                h('p', `The Reminders licence for ${lapsed.map(m => m.practice.name).join(', ')} is not active at the moment, so the app can't be used and no reminders are being sent.`),
                h('p.help', 'Nothing has been lost - everything comes back as soon as the licence is active.'),
                lapsed.some(m => m.role === 'admin')
                    ? h('a.btn.big', { href: ACCOUNT_URL, target: '_blank', rel: 'noopener' }, 'View / renew the subscription')
                    : h('p.help', 'Please ask your practice admin to renew it.')]
            : [h('h2', 'Not linked to a practice yet'),
                h('p', `You are signed in as ${S.user.email}, but this e-mail address hasn't been added to a practice.`),
                h('p.help', 'Ask your practice admin to add you under Staff (with this exact e-mail address), then tap "Check again". New practices are set up by EyeDeation.')],
        h('button.btn.primary.big', { onclick: () => afterSignIn() }, 'Check again'),
        signOutLink()));
}

// ---------------------------------------------------------------- running a practice

let unsubscribe = null;

async function startPractice(m) {
    S.role = m.role;
    S.displayName = m.display_name;
    S.practice = await api.loadPractice(m.practice.id);
    store.set('practice', S.practice.id);
    shell();
    unsubscribe = api.subscribe(S.practice.id, () => { refreshCounts(); S.emit('messages'); });
    window.addEventListener('hashchange', route);
    route();
    // check today's reminders and send anything waiting (the 15-minute schedule does this too)
    S.checkAndSend(true);
}

function stopPractice() {
    if (unsubscribe) unsubscribe();
    unsubscribe = null;
    window.removeEventListener('hashchange', route);
    S.practice = null;
}

/** Queue anything due, then send queued e-mails now. quiet: no message unless something happened. */
S.checkAndSend = async (quiet = false) => {
    try {
        const n = await api.run(S.practice.id);
        const r = await api.sendEmailsNow(S.practice.id);
        if (!quiet || n) toast(n ? `${n} reminder message${n === 1 ? '' : 's'} queued.` : 'Nothing new is due.', 'ok');
        if (r && r.failed) toast(`${r.failed} e-mail${r.failed === 1 ? '' : 's'} could not be sent - see Outbox.`, 'error');
        if (r && r.texts && r.texts.failed) toast(`${r.texts.failed} text${r.texts.failed === 1 ? '' : 's'} could not be sent - see Outbox.`, 'error');
    } catch (e) { if (!quiet) showError(e); }
    refreshCounts();
};

const NAV = [
    ['upcoming', 'Due soon'],
    ['clients', 'Clients'],
    ['outbox', 'Outbox'],
    ['settings', 'Settings', true],
    ['staff', 'Staff', true],
];

function shell() {
    const content = h('main.content');
    const nav = h('nav.nav', NAV.filter(([, , admin]) => !admin || S.role === 'admin').map(([k, label]) =>
        h('a', { href: '#' + k, 'data-route': k }, label, k === 'outbox' ? h('span.badge-count#obadge') : null)));
    const who = h('div.who',
        h('span', S.displayName || S.user.email),
        S.role === 'admin' ? h('a', { href: ACCOUNT_URL, target: '_blank', rel: 'noopener', title: 'Your subscription (EyeDeation account)' }, 'Subscription') : null,
        h('a', { href: '#', onclick: e => { e.preventDefault(); api.signOut(); } }, 'Sign out'));
    clear(app,
        h('header.topbar',
            h('img.logo', { src: 'icon.svg', alt: '' }),
            h('img.plogo', { alt: '', hidden: true }),
            h('div.title', S.practice.name, h('span.by', ' · MyRemindersEZ')),
            nav, who),
        content);
    S.content = content;
    S.showLogo();
}

/** The practice's logo in the top bar (Settings > Logo). */
S.showLogo = () => {
    const img = document.querySelector('.topbar .plogo');
    if (!img) return;
    const url = S.set('logoUrl', '');
    img.hidden = !url;
    if (url && img.getAttribute('src') !== url) img.src = url;
};

async function refreshCounts() {
    if (!S.practice) return;
    try {
        const c = await api.messageCounts(S.practice.id);
        S.counts = c;
        const b = document.getElementById('obadge');
        if (b) { b.textContent = c.problems ? String(c.problems) : ''; b.title = c.problems ? `${c.problems} message(s) not sent` : ''; }
    } catch { /* not important */ }
}

function route() {
    if (!S.practice) return;
    const [name, arg] = (location.hash.slice(1) || 'upcoming').split('/');
    for (const a of document.querySelectorAll('.nav a')) a.classList.toggle('on', a.dataset.route === name);
    const box = S.content;
    box.className = 'content route-' + name;
    clear(box);
    S.off();
    const screens = {
        upcoming: () => upcoming.show(box),
        clients: () => arg ? clients.showClient(box, arg === 'new' ? null : Number(arg)) : clients.show(box),
        outbox: () => outbox.show(box, arg === 'letters' ? 'letters' : ''),
        settings: () => S.role === 'admin' ? settings.show(box) : upcoming.show(box),
        staff: () => S.role === 'admin' ? settings.showStaff(box) : upcoming.show(box),
    };
    (screens[name] || screens.upcoming)();
}

boot();
