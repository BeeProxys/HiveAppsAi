// ============================================================
// preview.js — Live HTML/CSS/JS preview. Assembles the current
// project's files into a single blob URL document, injects a
// console-forwarding shim so page logs show up in the Terminal's
// Console tab, and reports runtime errors there too.
// ============================================================
import { projectManager } from './projects.js';
import { bus, log } from './bus.js';

const CONSOLE_SHIM = `
<script>
(function(){
  const send = (level, args) => {
    try {
      parent.postMessage({ __hiveapps_console: true, level, args: args.map(a => {
        try { return typeof a === 'object' ? JSON.stringify(a) : String(a); } catch { return String(a); }
      }) }, '*');
    } catch(e) {}
  };
  ['log','info','warn','error'].forEach(level => {
    const orig = console[level];
    console[level] = function(...args){ send(level, args); orig.apply(console, args); };
  });
  window.addEventListener('error', (e) => send('error', [e.message + ' (' + e.filename + ':' + e.lineno + ')']));
  window.addEventListener('unhandledrejection', (e) => send('error', ['Unhandled rejection: ' + e.reason]));
})();
<\/script>`;

export class PreviewManager {
  constructor() {
    this.iframe = null;
    this.currentBlobUrl = null;
  }

  init(iframeEl) {
    this.iframe = iframeEl;
    window.addEventListener('message', (e) => {
      if (e.data?.__hiveapps_console) {
        bus.emit('console:line', { level: e.data.level, text: e.data.args.join(' ') });
      }
    });
    bus.on('preview:run', () => this.render());
    bus.on('files:changed', () => { if (this._autoRefresh) this.render(); });
    this._autoRefresh = true;
  }

  /** Resolve relative asset paths (css/js links) by inlining project files. */
  assembleHtml() {
    const indexFile = projectManager.findFile('/index.html');
    if (!indexFile) {
      return `<html><body style="font-family:sans-serif;background:#111;color:#eee;padding:40px;">
        <h2>No index.html found</h2>
        <p>Create an /index.html file to see a live preview.</p>
      </body></html>`;
    }
    let html = indexFile.content;

    // Inline local <link rel=stylesheet href="..."> and <script src="...">
    html = html.replace(/<link[^>]+href=["']([^"':][^"']*)["'][^>]*>/gi, (match, href) => {
      if (/^https?:|^\/\//.test(href)) return match;
      const file = projectManager.findFile(href.startsWith('/') ? href : '/' + href);
      if (file && /\.css$/i.test(href)) return `<style>\n${file.content}\n</style>`;
      return match;
    });
    html = html.replace(/<script([^>]*)\ssrc=["']([^"':][^"']*)["']([^>]*)><\/script>/gi, (match, pre, src, post) => {
      if (/^https?:|^\/\//.test(src)) return match;
      const file = projectManager.findFile(src.startsWith('/') ? src : '/' + src);
      if (file) return `<script${pre}${post}>\n${file.content}\n<\/script>`;
      return match;
    });

    // Inject console shim right after <head> (or at top)
    if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head([^>]*)>/i, `<head$1>${CONSOLE_SHIM}`);
    } else {
      html = CONSOLE_SHIM + html;
    }
    return html;
  }

  render() {
    try {
      const html = this.assembleHtml();
      const blob = new Blob([html], { type: 'text/html' });
      if (this.currentBlobUrl) URL.revokeObjectURL(this.currentBlobUrl);
      this.currentBlobUrl = URL.createObjectURL(blob);
      this.iframe.src = this.currentBlobUrl;
      log.info('Preview refreshed');
      bus.emit('terminal:show', 'preview');
    } catch (e) {
      log.error(`Preview render failed: ${e.message}`);
    }
  }

  setAutoRefresh(v) { this._autoRefresh = v; }
}

export const previewManager = new PreviewManager();
