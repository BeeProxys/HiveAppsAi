// ============================================================
// main.js — HiveApps entry point. Boots all subsystems, wires
// DOM events to the managers, and owns small pieces of transient
// UI state (panel toggles, modal tabs, terminal tabs).
// ============================================================
import { bus, log } from './bus.js';
import { projectManager } from './projects.js';
import { chatManager } from './chat.js';
import { llmManager, AVAILABLE_MODELS } from './llm.js';
import { editorManager } from './editor.js';
import { previewManager } from './preview.js';
import { ExplorerUI } from './explorer.js';
import { ChatUI } from './chatui.js';
import { promptModal, openModal, closeModal } from './modals.js';
import { exportProjectZip, importProjectZip } from './zip.js';
import { TOOLS, getPermissions, setPermission } from './tools.js';
import './plugins/example-plugin.js'; // demonstrates the plugin architecture

// ------------------------------------------------------------
// Boot sequence
// ------------------------------------------------------------
async function boot() {
  await projectManager.init();
  await chatManager.init();

  renderProjectSelector();
  renderModelSelector();

  const explorer = new ExplorerUI(document.getElementById('file-tree'));
  explorer.render();

  const chatUI = new ChatUI(document.getElementById('chat-messages'), document.getElementById('conversation-selector'));
  chatUI.renderMessages();
  chatUI.renderConversationSelector();
  window.__hiveChatUI = chatUI;

  await editorManager.init(document.getElementById('monaco-editor'));
  previewManager.init(document.getElementById('preview-frame'));

  wireToolbar(chatUI);
  wireExplorerButtons();
  wireChatButtons(chatUI);
  wireTerminal();
  wireSettings();
  wireLogs();
  wireProjectNameDisplay();
  wireResponsivePanels();

  // Try to restore previously loaded model automatically
  const lastModel = localStorage.getItem('hiveapps:lastModel');
  if (lastModel) document.getElementById('model-selector').value = lastModel;

  document.getElementById('boot-screen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');

  log.success('HiveApps ready. Load a local model to start chatting with the Hive AI.');
}

// ------------------------------------------------------------
// Toolbar wiring
// ------------------------------------------------------------
function renderModelSelector() {
  const sel = document.getElementById('model-selector');
  sel.innerHTML = '';
  AVAILABLE_MODELS.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.label;
    sel.appendChild(opt);
  });
}

function setModelStatus(text, cls) {
  const el = document.getElementById('model-status');
  el.textContent = text;
  el.className = `model-status ${cls || ''}`;
}

function wireToolbar(chatUI) {
  document.getElementById('btn-load-model').addEventListener('click', async () => {
    const modelId = document.getElementById('model-selector').value;
    if (!llmManager.supportsWebGPU()) {
      alert('WebGPU is required for local AI. Please use a recent Chrome or Edge browser.');
      return;
    }
    openModal('model-progress-modal');
    setModelStatus('Loading…', 'loading');
    try {
      await llmManager.loadModel(modelId, (report) => {
        const pct = Math.round((report.progress || 0) * 100);
        document.getElementById('model-progress-text').textContent = report.text || `Loading… ${pct}%`;
        document.getElementById('model-progress-fill').style.width = `${pct}%`;
      });
      setModelStatus('Ready ✓', 'ready');
      closeModal('model-progress-modal');
    } catch (e) {
      setModelStatus('Error', 'error');
      closeModal('model-progress-modal');
      alert(`Could not load model: ${e.message}`);
    }
  });

  document.getElementById('btn-preview').addEventListener('click', () => {
    bus.emit('preview:run');
    bus.emit('terminal:show', 'preview');
    expandTerminal();
  });
  document.getElementById('btn-run').addEventListener('click', () => {
    bus.emit('preview:run');
    log.info('Project run.');
  });

  document.getElementById('btn-export').addEventListener('click', () => exportProjectZip());
  document.getElementById('btn-import').addEventListener('click', () => document.getElementById('import-file-input').click());
  document.getElementById('import-file-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (file) await importProjectZip(file);
    e.target.value = '';
  });

  document.getElementById('btn-settings').addEventListener('click', () => openModal('settings-modal'));
  document.getElementById('btn-toggle-explorer').addEventListener('click', () => {
    document.getElementById('explorer-panel').classList.toggle('open');
  });
  document.getElementById('btn-toggle-chat').addEventListener('click', () => {
    document.getElementById('chat-panel').classList.toggle('open');
  });
}

function expandTerminal() {
  document.getElementById('terminal-panel').classList.remove('collapsed');
}

// ------------------------------------------------------------
// Project selector / explorer buttons
// ------------------------------------------------------------
function renderProjectSelector() {
  const sel = document.getElementById('project-selector');
  sel.innerHTML = '';
  projectManager.projects.forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    if (p.id === projectManager.currentProjectId) opt.selected = true;
    sel.appendChild(opt);
  });
}
bus.on('projects:changed', renderProjectSelector);

function wireProjectNameDisplay() {
  const update = () => {
    const p = projectManager.getCurrentProject();
    document.getElementById('project-name-display').textContent = p ? p.name : 'No project open';
  };
  update();
  bus.on('project:switched', update);
  bus.on('projects:changed', update);
}

function wireExplorerButtons() {
  document.getElementById('project-selector').addEventListener('change', (e) => {
    projectManager.switchProject(e.target.value);
  });

  document.getElementById('btn-new-project').addEventListener('click', async () => {
    const name = await promptModal('New project name', 'My New App');
    if (name) await projectManager.createProject(name, true);
  });

  document.getElementById('btn-new-file').addEventListener('click', async () => {
    const name = await promptModal('New file path', '/untitled.js');
    if (name) {
      await projectManager.createFile(name, '');
      bus.emit('file:openRequest', name.startsWith('/') ? name : '/' + name);
    }
  });

  document.getElementById('btn-new-folder').addEventListener('click', async () => {
    const name = await promptModal('New folder path', '/new-folder');
    if (name) await projectManager.createFolder(name);
  });
}

// ------------------------------------------------------------
// Editor tabs rendering
// ------------------------------------------------------------
function renderEditorTabs() {
  const tabsEl = document.getElementById('editor-tabs');
  tabsEl.innerHTML = '';
  editorManager.openTabs.forEach(tab => {
    const el = document.createElement('div');
    el.className = `editor-tab ${tab.path === editorManager.activeTab ? 'active' : ''} ${tab.dirty ? 'unsaved' : ''}`;
    el.innerHTML = `<span class="dot-unsaved"></span><span>${tab.path.split('/').pop()}</span><span class="tab-close">✕</span>`;
    el.addEventListener('click', (e) => {
      if (e.target.classList.contains('tab-close')) {
        editorManager.closeTab(tab.path);
      } else {
        editorManager.activateTab(tab.path);
      }
    });
    tabsEl.appendChild(el);
  });
}
bus.on('editor:tabsChanged', renderEditorTabs);

// ------------------------------------------------------------
// Chat panel buttons
// ------------------------------------------------------------
function wireChatButtons(chatUI) {
  const input = document.getElementById('chat-input');
  const send = async () => {
    const text = input.value;
    if (!text.trim()) return;
    input.value = '';
    await chatUI.send(text);
  };
  document.getElementById('btn-send-chat').addEventListener('click', send);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });

  document.getElementById('btn-new-chat').addEventListener('click', () => chatManager.newConversation());
  document.getElementById('conversation-selector').addEventListener('change', (e) => chatManager.switchConversation(e.target.value));
  document.getElementById('btn-clear-chat').addEventListener('click', () => {
    if (confirm('Clear this conversation?')) chatManager.clearCurrent();
  });
  document.getElementById('btn-chat-history').addEventListener('click', () => {
    document.getElementById('conversation-selector').focus();
  });
}

// ------------------------------------------------------------
// Terminal (logs / console / preview tabs)
// ------------------------------------------------------------
function wireTerminal() {
  const tabs = document.querySelectorAll('.terminal-tab[data-tab]');
  const contents = {
    logs: document.getElementById('terminal-logs'),
    console: document.getElementById('terminal-console'),
    preview: document.getElementById('terminal-preview-wrap'),
  };
  function showTab(name) {
    tabs.forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    Object.entries(contents).forEach(([k, el]) => el.classList.toggle('active', k === name));
    expandTerminal();
  }
  tabs.forEach(t => t.addEventListener('click', () => showTab(t.dataset.tab)));
  bus.on('terminal:show', showTab);

  document.getElementById('btn-terminal-collapse').addEventListener('click', () => {
    document.getElementById('terminal-panel').classList.toggle('collapsed');
  });

  document.getElementById('btn-refresh-preview').addEventListener('click', () => bus.emit('preview:run'));

  document.querySelectorAll('.device-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.device-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const wrap = document.getElementById('preview-frame-wrap');
      wrap.className = `preview-frame-wrap device-${btn.dataset.device}`;
    });
  });

  showTab('logs');
}

function wireLogs() {
  const logsEl = document.getElementById('terminal-logs');
  const consoleEl = document.getElementById('terminal-console');
  const timestamp = () => new Date().toLocaleTimeString();

  bus.on('log', ({ level, msg }) => {
    const line = document.createElement('div');
    line.className = `log-line log-${level}`;
    line.innerHTML = `<span class="log-time">${timestamp()}</span>${escapeHtml(msg)}`;
    logsEl.appendChild(line);
    logsEl.scrollTop = logsEl.scrollHeight;
  });

  bus.on('console:line', ({ level, text }) => {
    const line = document.createElement('div');
    line.className = `log-line log-${level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'info'}`;
    line.innerHTML = `<span class="log-time">${timestamp()}</span>${escapeHtml(text)}`;
    consoleEl.appendChild(line);
    consoleEl.scrollTop = consoleEl.scrollHeight;
  });

  // Keep the editor's Monaco model in sync when AI tools edit a currently-open file
  bus.on('file:updated', (file) => editorManager.refreshFileFromDisk(file.path));
}

function escapeHtml(s) {
  return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

// ------------------------------------------------------------
// Settings modal
// ------------------------------------------------------------
function wireSettings() {
  // tabs
  document.querySelectorAll('.modal-tab').forEach(tabBtn => {
    tabBtn.addEventListener('click', () => {
      document.querySelectorAll('.modal-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.modal-tab-content').forEach(c => c.classList.remove('active'));
      tabBtn.classList.add('active');
      document.querySelector(`.modal-tab-content[data-content="${tabBtn.dataset.tab}"]`).classList.add('active');
    });
  });

  const sysPromptEl = document.getElementById('setting-system-prompt');
  sysPromptEl.value = chatManager.getSystemPrompt();
  sysPromptEl.addEventListener('input', () => chatManager.setSystemPrompt(sysPromptEl.value));

  const tempEl = document.getElementById('setting-temperature');
  const tempVal = document.getElementById('setting-temperature-val');
  tempEl.value = localStorage.getItem('hiveapps:temperature') || '0.7';
  tempVal.textContent = tempEl.value;
  tempEl.addEventListener('input', () => {
    tempVal.textContent = tempEl.value;
    localStorage.setItem('hiveapps:temperature', tempEl.value);
  });

  const maxTokEl = document.getElementById('setting-max-tokens');
  maxTokEl.value = localStorage.getItem('hiveapps:maxTokens') || '1024';
  maxTokEl.addEventListener('input', () => localStorage.setItem('hiveapps:maxTokens', maxTokEl.value));

  const fontSizeEl = document.getElementById('setting-font-size');
  const fontSizeVal = document.getElementById('setting-font-size-val');
  fontSizeEl.value = localStorage.getItem('hiveapps:fontSize') || '14';
  fontSizeVal.textContent = `${fontSizeEl.value}px`;
  fontSizeEl.addEventListener('input', () => {
    fontSizeVal.textContent = `${fontSizeEl.value}px`;
    localStorage.setItem('hiveapps:fontSize', fontSizeEl.value);
    editorManager.setFontSize(parseInt(fontSizeEl.value, 10));
  });

  const autosaveIntervalEl = document.getElementById('setting-autosave-interval');
  autosaveIntervalEl.value = localStorage.getItem('hiveapps:autosaveInterval') || '10';
  autosaveIntervalEl.addEventListener('input', () => localStorage.setItem('hiveapps:autosaveInterval', autosaveIntervalEl.value));

  document.getElementById('btn-clear-all-data').addEventListener('click', async () => {
    if (confirm('This will erase ALL HiveApps projects, files, and conversations. Continue?')) {
      const { db } = await import('./db.js');
      await db.clearAll();
      localStorage.clear();
      location.reload();
    }
  });

  renderToolPermissions();
}

function renderToolPermissions() {
  const list = document.getElementById('tool-permission-list');
  list.innerHTML = '';
  const perms = getPermissions();
  TOOLS.forEach((tool) => {
    const row = document.createElement('div');
    row.className = 'tool-permission-row';
    const allowed = perms[tool.id] !== false;
    row.innerHTML = `
      <span>%${tool.id}%</span>
      <label class="switch">
        <input type="checkbox" ${allowed ? 'checked' : ''} data-tool="${tool.id}" />
        <span class="switch-slider"></span>
      </label>`;
    row.querySelector('input').addEventListener('change', (e) => setPermission(tool.id, e.target.checked));
    list.appendChild(row);
  });
}

// ------------------------------------------------------------
// Responsive panel toggles (close on outside click, mobile)
// ------------------------------------------------------------
function wireResponsivePanels() {
  document.addEventListener('click', (e) => {
    if (window.innerWidth > 900) return;
    const explorer = document.getElementById('explorer-panel');
    const chat = document.getElementById('chat-panel');
    if (explorer.classList.contains('open') && !explorer.contains(e.target) && e.target.id !== 'btn-toggle-explorer') {
      explorer.classList.remove('open');
    }
    if (chat.classList.contains('open') && !chat.contains(e.target) && e.target.id !== 'btn-toggle-chat') {
      chat.classList.remove('open');
    }
  });
}

boot().catch(e => {
  console.error(e);
  document.getElementById('boot-screen').innerHTML = `<div style="color:#ff6b5e;font-family:monospace;padding:20px;text-align:center;">Failed to start HiveApps:<br/>${e.message}</div>`;
});
