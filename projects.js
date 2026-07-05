// ============================================================
// projects.js — Project + virtual file system manager.
// Files are stored flat in IndexedDB keyed by id, each carrying
// a `path` like "/index.html" or "/src/app.js". Folders are
// implicit (derived from paths) plus explicit folder markers
// for empty folders.
// ============================================================
import { db, uid } from './db.js';
import { bus, log } from './bus.js';

const DEFAULT_FILES = [
  { path: '/index.html', content: `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>My Hive App</title>
  <link rel="stylesheet" href="style.css" />
</head>
<body>
  <h1>🐝 Welcome to HiveApps</h1>
  <p>Ask the AI in the chat panel to build something, or start editing these files.</p>
  <script src="script.js"></script>
</body>
</html>
` },
  { path: '/style.css', content: `body {
  font-family: sans-serif;
  background: #0a0908;
  color: #f1ead9;
  padding: 40px;
}
h1 { color: #ffc94a; }
` },
  { path: '/script.js', content: `console.log("Hello from your new Hive app!");
` },
];

export class ProjectManager {
  constructor() {
    this.projects = [];
    this.currentProjectId = null;
    this.files = []; // files for current project, cached in memory
  }

  async init() {
    this.projects = await db.getAll('projects');
    if (this.projects.length === 0) {
      await this.createProject('My First Hive', true);
    } else {
      const last = localStorage.getItem('hiveapps:lastProject');
      this.currentProjectId = this.projects.find(p => p.id === last)?.id || this.projects[0].id;
      await this.loadFiles(this.currentProjectId);
    }
  }

  getCurrentProject() {
    return this.projects.find(p => p.id === this.currentProjectId) || null;
  }

  async createProject(name, seedTemplate = false) {
    const project = { id: uid('proj'), name, createdAt: Date.now(), updatedAt: Date.now() };
    await db.put('projects', project);
    this.projects.push(project);
    this.currentProjectId = project.id;
    this.files = [];
    if (seedTemplate) {
      for (const f of DEFAULT_FILES) {
        await this.createFile(f.path, f.content, { silent: true });
      }
    }
    localStorage.setItem('hiveapps:lastProject', project.id);
    log.success(`Created project "${name}"`);
    bus.emit('projects:changed');
    bus.emit('project:switched', project);
    return project;
  }

  async renameProject(id, newName) {
    const p = this.projects.find(pr => pr.id === id);
    if (!p) return;
    p.name = newName;
    p.updatedAt = Date.now();
    await db.put('projects', p);
    bus.emit('projects:changed');
  }

  async deleteProject(id) {
    const files = await db.getAll('files');
    const toDelete = files.filter(f => f.projectId === id);
    for (const f of toDelete) await db.delete('files', f.id);
    await db.delete('projects', id);
    this.projects = this.projects.filter(p => p.id !== id);
    if (this.currentProjectId === id) {
      if (this.projects.length) {
        await this.switchProject(this.projects[0].id);
      } else {
        await this.createProject('New Project', true);
      }
    }
    bus.emit('projects:changed');
  }

  async switchProject(id) {
    this.currentProjectId = id;
    localStorage.setItem('hiveapps:lastProject', id);
    await this.loadFiles(id);
    bus.emit('project:switched', this.getCurrentProject());
  }

  async loadFiles(projectId) {
    const all = await db.getAll('files');
    this.files = all.filter(f => f.projectId === projectId).sort((a, b) => a.path.localeCompare(b.path));
    bus.emit('files:changed', this.files);
  }

  normalizePath(p) {
    if (!p.startsWith('/')) p = '/' + p;
    return p.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
  }

  findFile(path) {
    path = this.normalizePath(path);
    return this.files.find(f => f.path === path && f.type !== 'folder');
  }

  async createFile(path, content = '', opts = {}) {
    path = this.normalizePath(path);
    if (this.findFile(path)) {
      if (!opts.silent) log.warn(`File already exists: ${path}`);
      return this.findFile(path);
    }
    const file = { id: uid('file'), projectId: this.currentProjectId, path, content, type: 'file', updatedAt: Date.now() };
    await db.put('files', file);
    this.files.push(file);
    if (!opts.silent) log.success(`Created file ${path}`);
    bus.emit('files:changed', this.files);
    return file;
  }

  async createFolder(path, opts = {}) {
    path = this.normalizePath(path);
    if (this.files.find(f => f.path === path && f.type === 'folder')) return;
    const folder = { id: uid('folder'), projectId: this.currentProjectId, path, type: 'folder', updatedAt: Date.now() };
    await db.put('files', folder);
    this.files.push(folder);
    if (!opts.silent) log.success(`Created folder ${path}`);
    bus.emit('files:changed', this.files);
    return folder;
  }

  async editFile(path, content) {
    const file = this.findFile(path);
    if (!file) {
      // AI convenience: edit-file on a non-existent path creates it
      return this.createFile(path, content);
    }
    file.content = content;
    file.updatedAt = Date.now();
    await db.put('files', file);
    bus.emit('files:changed', this.files);
    bus.emit('file:updated', file);
    return file;
  }

  async deleteEntry(path) {
    path = this.normalizePath(path);
    const toDelete = this.files.filter(f => f.path === path || f.path.startsWith(path + '/'));
    for (const f of toDelete) await db.delete('files', f.id);
    this.files = this.files.filter(f => !toDelete.includes(f));
    log.success(`Deleted ${path}`);
    bus.emit('files:changed', this.files);
    bus.emit('file:deleted', path);
  }

  async renameEntry(oldPath, newPath) {
    oldPath = this.normalizePath(oldPath);
    newPath = this.normalizePath(newPath);
    const affected = this.files.filter(f => f.path === oldPath || f.path.startsWith(oldPath + '/'));
    for (const f of affected) {
      const suffix = f.path.slice(oldPath.length);
      f.path = newPath + suffix;
      f.updatedAt = Date.now();
      await db.put('files', f);
    }
    log.success(`Renamed ${oldPath} → ${newPath}`);
    bus.emit('files:changed', this.files);
  }

  /** Build a nested tree structure from the flat file list, for the Explorer UI */
  buildTree() {
    const root = { name: '/', path: '/', type: 'folder', children: [] };
    const nodeMap = new Map([['/', root]]);

    const ensureFolder = (path) => {
      if (nodeMap.has(path)) return nodeMap.get(path);
      const parentPath = path.split('/').slice(0, -1).join('/') || '/';
      const parent = ensureFolder(parentPath);
      const node = { name: path.split('/').pop(), path, type: 'folder', children: [] };
      parent.children.push(node);
      nodeMap.set(path, node);
      return node;
    };

    const sorted = [...this.files].sort((a, b) => a.path.localeCompare(b.path));
    for (const f of sorted) {
      if (f.type === 'folder') {
        ensureFolder(f.path);
      } else {
        const parentPath = f.path.split('/').slice(0, -1).join('/') || '/';
        const parent = ensureFolder(parentPath);
        parent.children.push({ name: f.path.split('/').pop(), path: f.path, type: 'file', id: f.id });
      }
    }
    // folders first, then files, alphabetically
    const sortChildren = (node) => {
      node.children.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      node.children.forEach(c => c.type === 'folder' && sortChildren(c));
    };
    sortChildren(root);
    return root;
  }

  /** Return the html/css/js entry files assembled for live preview */
  getEntryHtml() {
    return this.findFile('/index.html');
  }
}

export const projectManager = new ProjectManager();
