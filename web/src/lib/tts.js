// Read-aloud with DhVaani-0.5. The server streams one WAV per sentence as NDJSON; each plays as soon as it
// arrives, queued gap-free on one AudioContext. When the server can't be reached, the device's own voice speaks
// instead (Android: DeviceVoice plugin; browsers: speechSynthesis), only if it has a voice for the text's language.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { fromB64 } from './backup';
import { getState } from './store';
import { apiUrl } from './api';
import { langInfo } from './languages';
const DeviceVoice = registerPlugin('DeviceVoice');
// Each Indian language in the app has its own script, so the text itself says which voice to use.
const SCRIPTS = [
    [/[\u0B80-\u0BFF]/, 'ta'], [/[\u0C00-\u0C7F]/, 'te'], [/[\u0C80-\u0CFF]/, 'kn'],
    [/[\u0D00-\u0D7F]/, 'ml'], [/[\u0980-\u09FF]/, 'bn'], [/[\u0900-\u097F]/, 'hi'],
];
/** Language code for reading `text` aloud. Devanagari is Hindi unless the person speaks Marathi. */
export function textLang(text, speechLang) {
    const hit = SCRIPTS.find(([re]) => re.test(text))?.[1];
    if (!hit)
        return 'en';
    return hit === 'hi' && speechLang === 'mr' ? 'mr' : hit;
}
async function deviceSpeak(text, mine) {
    const lang = langInfo(textLang(text, getState().settings.speechLang)).bcp47;
    if (Capacitor.getPlatform() === 'android') {
        await DeviceVoice.speak({ text, lang }).catch(() => { });
        return;
    }
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!synth || mine !== session)
        return;
    // Without a matching voice the browser would read Tamil with an English voice; silence is better.
    const voices = synth.getVoices();
    if (voices.length && !voices.some((v) => v.lang.replace('_', '-').toLowerCase().startsWith(lang.slice(0, 2))))
        return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    await new Promise((resolve) => { u.onend = u.onerror = () => resolve(); waiters.push(resolve); synth.speak(u); });
}
let ctx = null;
let session = 0;
let controller = null;
let sources = [];
let waiters = [];
function audio() {
    if (!ctx)
        ctx = new AudioContext();
    if (ctx.state === 'suspended')
        ctx.resume().catch(() => { });
    return ctx;
}
export function stopSpeaking() {
    session++;
    controller?.abort();
    controller = null;
    sources.forEach((s) => { try {
        s.stop();
    }
    catch { /* already stopped */ } });
    sources = [];
    waiters.forEach((w) => w());
    waiters = [];
    if (Capacitor.getPlatform() === 'android')
        DeviceVoice.stop().catch(() => { });
    else if (typeof window !== 'undefined')
        window.speechSynthesis?.cancel();
}
/** Speak and resolve when playback ends (or is stopped). If the voice service can't be reached, the device's voice
 *  speaks instead; with no voice for the language either, resolves silently. */
export async function speak(text) {
    stopSpeaking();
    if (!text.trim())
        return;
    const mine = ++session;
    const c = audio();
    controller = new AbortController();
    let res;
    try {
        res = await fetch(apiUrl('/api/tts/speak'), {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text }), signal: controller.signal,
        });
    }
    catch {
        if (mine === session)
            await deviceSpeak(text, mine); // aborted by stopSpeaking() lands here too: session moved on
        return;
    }
    if (!res.ok || !res.body)
        return deviceSpeak(text, mine);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let playAt = 0;
    let played = 0;
    let last = Promise.resolve();
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done)
                break;
            buf += decoder.decode(value, { stream: true });
            let nl;
            while ((nl = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, nl);
                buf = buf.slice(nl + 1);
                if (!line.trim())
                    continue;
                // atob, not fetch(data:): the CSP's connect-src 'self' blocks data: URLs, so nothing played in the Docker build.
                const bytes = fromB64(JSON.parse(line).audio).buffer;
                const decoded = await c.decodeAudioData(bytes);
                if (mine !== session)
                    return;
                const src = c.createBufferSource();
                src.buffer = decoded;
                src.connect(c.destination);
                playAt = Math.max(playAt, c.currentTime + 0.05);
                src.start(playAt);
                playAt += decoded.duration;
                played++;
                sources.push(src);
                last = new Promise((resolve) => { src.onended = () => resolve(); waiters.push(resolve); });
            }
        }
    }
    catch {
        // Not a voice stream at all (e.g. the app has no server and got a web page back), or it broke before any audio.
        if (!played && mine === session)
            await deviceSpeak(text, mine);
        return;
    }
    if (mine !== session)
        return;
    if (!played)
        return deviceSpeak(text, mine);
    await last;
}
/** Prompts the app speaks on its own follow the Read aloud setting; buttons the user taps call speak() directly. */
export const say = (text) => (getState().settings.readAloud ? speak(text) : Promise.resolve());
export async function voiceStatus() {
    try {
        const r = await fetch(apiUrl('/api/tts/health'));
        return r.ok ? (await r.json()).status : 'offline';
    }
    catch {
        return 'offline';
    }
}
/** Tell the voice service the user is busy (recording / transcribing) so background work pauses. */
export function markActivity() {
    fetch(apiUrl('/api/tts/activity'), { method: 'POST' }).catch(() => { });
}
/** Ask the server to pre-generate fixed prompts so they play instantly. */
export function prewarm(texts) {
    fetch(apiUrl('/api/tts/prewarm'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texts }) }).catch(() => { });
}
