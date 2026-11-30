// BeerMat Online's connect page (/connect): a phone signed in to the account approves a TV (#tv=…, from the TV's QR
// code), or runs the quiz from the phone's browser: it picks one of the account's open laptops and opens that laptop's
// phone deck with a ticket.
import {$, say, api, store, stored, ticketParam, reachable, choices} from './link.js';

const SESSION = 'beermat-connect';
const pairing = new URLSearchParams(location.hash.slice(1)).get('tv');
if (pairing) history.replaceState(null, '', location.pathname);

function signIn() {
  $('signIn').hidden = false; $('tv').hidden = $('deck').hidden = true; $('signOut').hidden = true;
  $('signIn').onsubmit = async e => {
    e.preventDefault();
    try {
      const {token} = await api('POST', '/v1/sessions', {email: $('email').value, password: $('password').value});
      store(SESSION, token); $('password').value = ''; start();
    } catch (error) {say(error.message, true);}
  };
}

async function start() {
  const token = stored(SESSION);
  if (!token) return signIn();
  $('signIn').hidden = true; $('signOut').hidden = false; say('');
  if (pairing) {
    $('heading').textContent = 'Sign in a TV'; $('tv').hidden = false;
    $('approve').onclick = async () => {
      try {await api('POST', `/v1/tv-pairings/${pairing}/approve`, {}, token); $('tv').hidden = true; say('Done: the TV is opening the quiz. You can close this page.');}
      catch (e) {if (e.status === 401) {store(SESSION, null); return signIn();} say(e.message, true);}
    };
    return;
  }
  try {
    const laptops = (await api('GET', '/v1/me/desks', null, token)).desks.filter(d => d.role !== 'remote');
    $('deck').hidden = false;
    if (!laptops.length) return say('No quiz laptop is open on your account. Open BeerMat on the laptop, signed in to BeerMat Online.');
    choices($('laptops'), laptops, async laptop => {
      try {
        // The laptop directly (quiz Wi-Fi or LAN), else the relay through BeerMat Online, else its quizmaster link last:
        // a tunnel can fail where the relay works (a laptop's own Cloudflare setup answered it with 404s).
        const direct = async base => {
          const {ticket} = await api('POST', '/v1/desk-tickets', {venueKey: laptop.venueKey, role: 'deck'}, token);
          location.href = `${base}/deck#ticket=${ticketParam(ticket)}`;
        };
        const base = await reachable(laptop, {lanOnly: true});
        if (base) return direct(base);
        let relayed;
        try {relayed = await api('POST', '/v1/relay/connect', {venueKey: laptop.venueKey}, token);}
        catch (e) {if (laptop.link) return direct(laptop.link); throw e;}
        location.href = `/relay-deck#keyId=${encodeURIComponent(relayed.keyId)}&token=${encodeURIComponent(relayed.token)}`;
      } catch (e) {say(e.message, true);}
    });
  } catch (e) {if (e.status === 401) {store(SESSION, null); return signIn();} say(e.message, true);}
}
$('signOut').onclick = () => {store(SESSION, null); signIn();};

// Saved to the phone's home screen, it opens like an app (connect.webmanifest). Android offers its own Install, which
// this button starts; an iPhone only has Share → Add to Home Screen, so it says so. Nothing once it's installed.
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
if (!installed && !pairing) {
  let offer = null;
  addEventListener('beforeinstallprompt', e => {e.preventDefault(); offer = e; $('install').hidden = $('installButton').hidden = false;});
  $('installButton').onclick = async () => {if (!offer) return; offer.prompt(); await offer.userChoice.catch(() => null); offer = null; $('install').hidden = true;};
  addEventListener('appinstalled', () => {$('install').hidden = true;});
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) $('install').hidden = $('installHint').hidden = false;
}
start();
