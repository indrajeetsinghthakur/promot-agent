// The window of Promot Agent: a small web server that only this computer can reach. The page is ui.html.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

/** The user went back to the start screen. */
export class Back extends Error {}
/** The user closed the window. */
export class Quit extends Error {}

/** graceMs: how long the program waits for a page that is lost without a word (a closed window says goodbye).
    facts() gives what the start screen shows; edit(change) changes a row of entries.md, or returns what is wrong. */
export async function startUi({ facts, edit, graceMs, onSeen }) {
  const secret = randomBytes(24).toString('hex'); // other pages and programs do not know it
  const html = readFileSync(new URL('./ui.html', import.meta.url), 'utf8');
  const clients = new Set();
  let prompt = null, waiting = null, log = [], notice = null, promptId = 0, busy = '', canStop = false, leaving = null, bye = false, steps = null, guide = null;
  const ui = {
    closed: false, stopped: false, seen: false,
    /** Shows one question and waits for its answer. */
    ask(p) {
      if (ui.closed) return Promise.reject(new Quit());
      return new Promise((ok, no) => { prompt = { ...p, id: ++promptId }; busy = ''; waiting = { ok, no }; push(); });
    },
    say(text) {
      for (const part of String(text).split('\n').map(t => t.trim()).filter(Boolean)) {
        const m = /^\[(\w+)\] (.*)$/.exec(part);
        log.push(m ? { who: m[1], text: m[2] } : { text: part });
        busy = part.replace(/^\[\w+\] /, '');
      }
      push();
    },
    notice(kind, text) { notice = { kind, text }; push(); },
    /** While true, the user can stop the waiting. */
    stoppable(on) { canStop = on; ui.stopped = false; push(); },
    clear() { log = []; },
    /** Where the user is: names of the steps and the current one; null on the start screen. */
    steps(names, now) { steps = names && { names, at: names.indexOf(now) }; push(); },
    /** What the user has to do elsewhere while the program waits: { title, steps, text }, or null. */
    guide(g) { guide = g; push(); },
    close() { ui.closed = true; for (const c of clients) c.end('event: bye\ndata: 1\n\n'); server.close(); setTimeout(() => server.closeAllConnections(), 200); },
  };
  const push = () => { const s = `data: ${JSON.stringify({ prompt, log, notice, busy, canStop, steps, guide, ...facts() })}\n\n`; for (const c of clients) c.write(s); };
  const quit = why => { ui.closed = true; ui.why = why; const w = waiting; waiting = null; w?.no(new Quit()); };
  const known = k => { const a = Buffer.from(String(k ?? '')), b = Buffer.from(secret); return a.length === b.length && timingSafeEqual(a, b); };

  const server = createServer((q, r) => {
    const { port } = server.address();
    const url = new URL(q.url, `http://127.0.0.1:${port}`);
    const end = (code, text = '') => { r.statusCode = code; r.end(text); };
    r.setHeader('cache-control', 'no-store'); r.setHeader('x-content-type-options', 'nosniff'); r.setHeader('referrer-policy', 'no-referrer');
    if (q.headers.host !== `127.0.0.1:${port}`) return end(403); // a foreign site name that points to this computer
    if (q.method === 'GET' && url.pathname === '/') {
      if (!known(url.searchParams.get('k'))) return end(403, 'Open Promot Agent from its icon.');
      const nonce = randomBytes(12).toString('base64');
      r.setHeader('content-type', 'text/html; charset=utf-8');
      r.setHeader('content-security-policy', `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
      return end(200, html.replaceAll('%NONCE%', nonce));
    }
    if (q.method === 'GET' && url.pathname === '/events') {
      if (!known(url.searchParams.get('k'))) return end(403);
      r.setHeader('content-type', 'text/event-stream');
      clients.add(r);
      if (!ui.seen) onSeen?.();
      ui.seen = true;
      clearTimeout(leaving);
      bye = false;
      q.on('close', () => {
        clients.delete(r);
        clearTimeout(leaving);
        if (!clients.size && !ui.closed) leaving = setTimeout(quit, bye ? Math.min(2000, graceMs) : graceMs, bye ? 'the window was closed' : 'the page was lost'); // a reload comes back at once
        bye = false;
      });
      return push();
    }
    if (q.method === 'POST' && url.pathname === '/bye' && known(url.searchParams.get('k'))) {
      bye = true;
      if (!clients.size && !ui.closed && ui.seen) { clearTimeout(leaving); leaving = setTimeout(quit, Math.min(2000, graceMs), 'the window was closed'); bye = false; }
      return end(204);
    }
    if (q.method !== 'POST' || !known(q.headers['x-key'])) return end(403);
    let body = '';
    q.setEncoding('utf8').on('data', d => { body += d; if (body.length > 200000) q.destroy(); });
    q.on('end', () => {
      let m;
      try { m = JSON.parse(body); } catch { return end(400); }
      if (url.pathname === '/stop') { if (canStop) ui.stopped = true; return end(204); }
      // An answer to an older question (a double click) is not an answer to this one.
      if (!waiting || m.id !== prompt?.id) return end(409);
      if (url.pathname === '/edit') {
        const wrong = prompt.type === 'home' ? edit(m) : 'Something else is running right now.';
        push();
        return wrong ? end(422, wrong) : end(204);
      }
      if (url.pathname !== '/answer') return end(404);
      const w = waiting;
      waiting = null;
      if (prompt.type === 'home') { log = []; notice = null; }
      prompt = null; busy = 'One moment...';
      push();
      end(204);
      m.back ? w.no(new Back()) : w.ok(m.value);
    });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  ui.url = `http://127.0.0.1:${server.address().port}/?k=${secret}`;
  return ui;
}
