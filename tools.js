// ============================================================
// tools.js — the HiveApps AI Tool System.
//
// Every loaded model is taught (via the system prompt) that it
// can emit special tool-call strings using the syntax:
//
//   %tool-name-(arg1)|(arg2)%
//
// HiveApps scans the model's streamed output for these patterns,
// executes the matching tool, and feeds the result back to the
// model as a new user-role message so it can continue reasoning.
//
// Tools are registered in a plugin-style registry (TOOLS map) so
// new tools can be added later without touching the parser.
// ============================================================
import { projectManager } from './projects.js';
import { bus, log } from './bus.js';

// ---- Registry -------------------------------------------------
// Each tool: { id, description, permissionKey, run(args, ctx) }
export const TOOLS = new Map();

export function registerTool(tool) {
  TOOLS.set(tool.id, tool);
}

// ---- Permission handling --------------------------------------
const PERM_KEY = 'hiveapps:toolPermissions';
export function getPermissions() {
  try { return JSON.parse(localStorage.getItem(PERM_KEY)) || {}; } catch { return {}; }
}
export function setPermission(toolId, allowed) {
  const perms = getPermissions();
  perms[toolId] = allowed;
  localStorage.setItem(PERM_KEY, JSON.stringify(perms));
}
export function isAllowed(toolId) {
  const perms = getPermissions();
  return perms[toolId] !== false; // default allow
}

// ---- Core built-in tools ---------------------------------------

registerTool({
  id: 'search',
  label: 'Web Search',
  description: 'Search the web for a query (uses DuckDuckGo instant results).',
  async run([query]) {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    try {
      const res = await fetch(url);
      const data = await res.json();
      const topics = (data.RelatedTopics || []).slice(0, 5).map(t => t.Text).filter(Boolean);
      const summary = data.AbstractText || '';
      return { ok: true, result: JSON.stringify({ summary, topics }, null, 2) };
    } catch (e) {
      return { ok: false, result: `Search failed (network/CORS): ${e.message}. Note: some searches may be blocked by browser CORS policy.` };
    }
  }
});

registerTool({
  id: 'read-url',
  label: 'Read URL',
  description: 'Fetch and extract text content from a URL.',
  async run([url]) {
    try {
      // Use a CORS-friendly text proxy fallback if direct fetch fails
      let res;
      try { res = await fetch(url); }
      catch { res = await fetch(`https://r.jina.ai/${url}`); }
      const text = await res.text();
      const stripped = text.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      return { ok: true, result: stripped.slice(0, 4000) };
    } catch (e) {
      return { ok: false, result: `Could not read URL: ${e.message}` };
    }
  }
});

registerTool({
  id: 'download-file',
  label: 'Download File',
  description: 'Download a file from a URL and save it into the current project.',
  async run([url]) {
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      const name = url.split('/').pop().split('?')[0] || 'download.bin';
      const path = '/' + name;
      if (blob.type.startsWith('text') || /\.(js|css|html|json|md|svg|txt)$/i.test(name)) {
        const text = await blob.text();
        await projectManager.createFile(path, text);
      } else {
        // store as base64 data URL for binary assets
        const reader = new FileReader();
        const dataUrl = await new Promise((resolve, reject) => {
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        await projectManager.createFile(path, dataUrl);
      }
      return { ok: true, result: `Downloaded and saved as ${path}` };
    } catch (e) {
      return { ok: false, result: `Download failed: ${e.message}` };
    }
  }
});

registerTool({
  id: 'create-file',
  label: 'Create File',
  description: 'Create a new file with content in the current project.',
  async run([path, content]) {
    const file = await projectManager.createFile(path, content ?? '');
    return { ok: true, result: `Created ${file.path}` };
  }
});

registerTool({
  id: 'edit-file',
  label: 'Edit File',
  description: 'Overwrite a file with new content (creates it if missing).',
  async run([path, content]) {
    const file = await projectManager.editFile(path, content ?? '');
    return { ok: true, result: `Updated ${file.path}` };
  }
});

registerTool({
  id: 'delete-file',
  label: 'Delete File',
  description: 'Delete a file or folder (and its contents) from the project.',
  async run([path]) {
    await projectManager.deleteEntry(path);
    return { ok: true, result: `Deleted ${path}` };
  }
});

registerTool({
  id: 'rename-file',
  label: 'Rename File',
  description: 'Rename or move a file/folder.',
  async run([oldPath, newPath]) {
    await projectManager.renameEntry(oldPath, newPath);
    return { ok: true, result: `Renamed ${oldPath} to ${newPath}` };
  }
});

registerTool({
  id: 'create-folder',
  label: 'Create Folder',
  description: 'Create a new (possibly nested) folder.',
  async run([path]) {
    await projectManager.createFolder(path);
    return { ok: true, result: `Created folder ${path}` };
  }
});

registerTool({
  id: 'run-project',
  label: 'Run Project',
  description: 'Run the current project (builds & refreshes the live preview).',
  async run() {
    bus.emit('preview:run');
    return { ok: true, result: 'Project executed. Check the Preview panel.' };
  }
});

registerTool({
  id: 'preview-project',
  label: 'Preview Project',
  description: 'Open/refresh the live preview of the current project.',
  async run() {
    bus.emit('preview:run');
    bus.emit('terminal:show', 'preview');
    return { ok: true, result: 'Preview opened.' };
  }
});

// ---- Parser -----------------------------------------------------
// Matches %tool-name-(arg1)|(arg2)|(arg3)%
// Tool name segments are letters/digits/hyphens; args are anything
// except the closing paren-percent sequence, allowing multiline content.
const TOOL_REGEX = /%([a-z0-9-]+?)-((?:\([\s\S]*?\)\|?)+)%/gi;
const ARG_REGEX = /\(([\s\S]*?)\)(?:\||$)/g;

export function extractToolCalls(text) {
  const calls = [];
  let match;
  TOOL_REGEX.lastIndex = 0;
  while ((match = TOOL_REGEX.exec(text)) !== null) {
    const [full, name, argBlock] = match;
    const args = [];
    let argMatch;
    ARG_REGEX.lastIndex = 0;
    while ((argMatch = ARG_REGEX.exec(argBlock)) !== null) {
      args.push(argMatch[1]);
    }
    // special-case: known no-arg tools
    const id = name.toLowerCase();
    calls.push({ id, args, raw: full, index: match.index });
  }
  return calls;
}

/** Some tools have no parenthesized args, e.g. %run-project% */
const NO_ARG_REGEX = /%(run-project|preview-project)%/gi;
export function extractNoArgToolCalls(text) {
  const calls = [];
  let m;
  NO_ARG_REGEX.lastIndex = 0;
  while ((m = NO_ARG_REGEX.exec(text)) !== null) {
    calls.push({ id: m[1], args: [], raw: m[0], index: m.index });
  }
  return calls;
}

export async function executeToolCall(call) {
  const tool = TOOLS.get(call.id);
  if (!tool) {
    return { ok: false, result: `Unknown tool: ${call.id}` };
  }
  if (!isAllowed(call.id)) {
    return { ok: false, result: `Tool "${call.id}" is disabled in Settings → Tool Permissions.` };
  }
  log.info(`Executing tool: ${call.id}(${call.args.map(a => a.slice(0, 40)).join(', ')})`);
  bus.emit('tool:start', call);
  try {
    const res = await tool.run(call.args);
    bus.emit('tool:done', { call, res });
    if (res.ok) log.success(`Tool ${call.id} succeeded`);
    else log.warn(`Tool ${call.id} failed: ${res.result}`);
    return res;
  } catch (e) {
    log.error(`Tool ${call.id} threw: ${e.message}`);
    const res = { ok: false, result: `Tool error: ${e.message}` };
    bus.emit('tool:done', { call, res });
    return res;
  }
}

/** Builds the tool-teaching block injected into every system prompt. */
export function buildToolSystemPrompt() {
  const lines = [...TOOLS.values()].map(t => `- %${t.id}-(...)%  — ${t.description}`);
  return `You are the Hive AI inside HiveApps, an in-browser AI app builder.
You can take real actions in the user's project by emitting special tool commands using this exact syntax:

%tool-name-(arg1)|(arg2)%

Available tools:
${lines.join('\n')}

Rules for tool use:
1. Only emit a tool command when you actually want HiveApps to perform that action.
2. Emit the command on its own, exactly as shown, with real values in place of arg1/arg2.
3. After you emit a tool command, STOP your response — HiveApps will execute it and send you the result as a new message so you can continue.
4. To create or overwrite a file, use: %create-file-(/path/to/file.ext)|(full file content here)%
5. Never wrap tool commands in code fences. They must appear as plain text so HiveApps can detect them.
6. When building an app, prefer creating /index.html, /style.css, /script.js (or a clear file structure) and call %preview-project% when ready to show the result.
7. You do not have direct internet access — use %search-(query)%, %read-url-(url)%, or %download-file-(url)% instead.`;
}
