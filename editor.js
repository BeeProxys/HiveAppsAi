// ============================================================
// editor.js — Monaco editor wrapper: multi-tab open files,
// unsaved-change indicators, search/replace (built into Monaco
// via Ctrl+F / Ctrl+H), and autosave hook-up.
// ============================================================
import { projectManager } from './projects.js';
import { bus, log } from './bus.js';

const LANG_MAP = {
  html: 'html', htm: 'html', css: 'css', js: 'javascript', mjs: 'javascript',
  jsx: 'javascript', ts: 'typescript', tsx: 'typescript', json: 'json',
  md: 'markdown', py: 'python', xml: 'xml', svg: 'xml', txt: 'plaintext',
};

function langForPath(path) {
  const ext = path.split('.').pop().toLowerCase();
  return LANG_MAP[ext] || 'plaintext';
}

export class EditorManager {
  constructor() {
    this.monaco = null;
    this.editor = null;
    this.openTabs = []; // [{ path, model, viewState, dirty }]
    this.activeTab = null;
    this.autosaveTimer = null;
  }

  async init(containerEl) {
    await new Promise((resolve) => {
      require.config({ paths: { vs: 'https://unpkg.com/monaco-editor@0.45.0/min/vs' } });
      require(['vs/editor/editor.main'], () => resolve());
    });
    this.monaco = window.monaco;
    this.monaco.editor.defineTheme('hive-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#121110',
        'editor.lineHighlightBackground': '#1d1a1244',
        'editorCursor.foreground': '#ffc94a',
        'editorLineNumber.foreground': '#6b6353',
        'editorLineNumber.activeForeground': '#ffc94a',
        'editor.selectionBackground': '#7a651f55',
      }
    });
    this.monaco.editor.setTheme('hive-dark');

    this.editor = this.monaco.editor.create(containerEl, {
      value: '',
      language: 'plaintext',
      automaticLayout: true,
      fontSize: parseInt(localStorage.getItem('hiveapps:fontSize') || '14', 10),
      minimap: { enabled: true },
      scrollBeyondLastLine: false,
      fontFamily: "'SFMono-Regular', Consolas, Menlo, monospace",
      tabSize: 2,
    });

    this.editor.onDidChangeModelContent(() => {
      const tab = this.openTabs.find(t => t.path === this.activeTab);
      if (!tab) return;
      const file = projectManager.findFile(tab.path);
      const value = this.editor.getValue();
      tab.dirty = !file || file.content !== value;
      bus.emit('editor:tabsChanged');
      this.scheduleAutosave();
    });

    bus.on('file:openRequest', (path) => this.openFile(path));
    bus.on('file:deleted', (path) => this.closeTabsUnder(path));
    bus.on('project:switched', () => this.closeAll());

    log.info('Monaco editor initialized');
  }

  setFontSize(px) {
    this.editor?.updateOptions({ fontSize: px });
  }

  scheduleAutosave() {
    if (!document.getElementById('autosave-toggle')?.checked) return;
    clearTimeout(this.autosaveTimer);
    const interval = (parseInt(localStorage.getItem('hiveapps:autosaveInterval') || '10', 10)) * 1000;
    this.autosaveTimer = setTimeout(() => this.saveActiveTab(), Math.min(interval, 2000));
  }

  async saveActiveTab() {
    const tab = this.openTabs.find(t => t.path === this.activeTab);
    if (!tab || !tab.dirty) return;
    await projectManager.editFile(tab.path, this.editor.getValue());
    tab.dirty = false;
    bus.emit('editor:tabsChanged');
  }

  async saveAll() {
    for (const tab of this.openTabs) {
      if (tab.dirty) {
        const value = tab.path === this.activeTab ? this.editor.getValue() : tab.model.getValue();
        await projectManager.editFile(tab.path, value);
        tab.dirty = false;
      }
    }
    bus.emit('editor:tabsChanged');
  }

  openFile(path) {
    document.getElementById('empty-editor-state')?.classList.add('hidden');
    let tab = this.openTabs.find(t => t.path === path);
    if (!tab) {
      const file = projectManager.findFile(path);
      if (!file) return;
      const model = this.monaco.editor.createModel(file.content || '', langForPath(path));
      tab = { path, model, viewState: null, dirty: false };
      this.openTabs.push(tab);
    }
    this.activateTab(path);
    bus.emit('editor:tabsChanged');
  }

  activateTab(path) {
    const prev = this.openTabs.find(t => t.path === this.activeTab);
    if (prev) prev.viewState = this.editor.saveViewState();
    const tab = this.openTabs.find(t => t.path === path);
    if (!tab) return;
    this.activeTab = path;
    this.editor.setModel(tab.model);
    if (tab.viewState) this.editor.restoreViewState(tab.viewState);
    this.editor.focus();
    bus.emit('editor:tabsChanged');
  }

  closeTab(path) {
    const idx = this.openTabs.findIndex(t => t.path === path);
    if (idx === -1) return;
    const [tab] = this.openTabs.splice(idx, 1);
    tab.model.dispose();
    if (this.activeTab === path) {
      const next = this.openTabs[idx] || this.openTabs[idx - 1];
      if (next) this.activateTab(next.path);
      else {
        this.activeTab = null;
        this.editor.setModel(this.monaco.editor.createModel('', 'plaintext'));
        document.getElementById('empty-editor-state')?.classList.remove('hidden');
      }
    }
    bus.emit('editor:tabsChanged');
  }

  closeTabsUnder(path) {
    [...this.openTabs].forEach(t => {
      if (t.path === path || t.path.startsWith(path + '/')) this.closeTab(t.path);
    });
  }

  closeAll() {
    [...this.openTabs].forEach(t => this.closeTab(t.path));
  }

  /** Refresh Monaco model content if the underlying file changed externally (e.g. by AI tool). */
  refreshFileFromDisk(path) {
    const tab = this.openTabs.find(t => t.path === path);
    if (!tab) return;
    const file = projectManager.findFile(path);
    if (!file) return;
    if (tab.model.getValue() !== file.content) {
      tab.model.setValue(file.content);
      tab.dirty = false;
      bus.emit('editor:tabsChanged');
    }
  }
}

export const editorManager = new EditorManager();
