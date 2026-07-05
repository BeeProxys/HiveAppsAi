// ============================================================
// bus.js — tiny pub/sub event bus used to decouple modules,
// plus the shared logger that feeds the bottom Terminal panel.
// This is what lets new plugins/tools "hook in" later without
// editing core files.
// ============================================================
class EventBus {
  constructor() { this.listeners = new Map(); }
  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.off(event, fn);
  }
  off(event, fn) { this.listeners.get(event)?.delete(fn); }
  emit(event, payload) {
    this.listeners.get(event)?.forEach(fn => {
      try { fn(payload); } catch (e) { console.error(`[bus] listener error for "${event}"`, e); }
    });
  }
}

export const bus = new EventBus();

export const log = {
  info: (msg) => bus.emit('log', { level: 'info', msg }),
  success: (msg) => bus.emit('log', { level: 'success', msg }),
  warn: (msg) => bus.emit('log', { level: 'warn', msg }),
  error: (msg) => bus.emit('log', { level: 'error', msg }),
};
