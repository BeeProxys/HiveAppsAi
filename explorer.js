// ============================================================
// explorer.js — renders the folder tree in the left panel,
// handles create/rename/delete/drag-and-drop interactions.
// ============================================================
import { projectManager } from './projects.js';
import { editorManager } from './editor.js';
import { bus } from './bus.js';
import { promptModal } from './modals.js';

const ICONS = { folder: '📁', 'folder-open': '📂', file: '📄' };

function fileIcon(name) {
  const ext = name.split('.').pop().toLowerCase();
  const map = { html: '🌐', css: '🎨', js: '⚡', json: '🔧', md: '📝', png: '🖼️', jpg: '🖼️', jpeg: '🖼️', svg: '🖼️', gif: '🖼️' };
  return map[ext] || ICONS.file;
}

export class ExplorerUI {
  constructor(el) {
    this.el = el;
    this.expanded = new Set(['/']);
    bus.on('files:changed', () => this.render());
    bus.on('editor:tabsChanged', () => this.render());
  }

  render() {
    const tree = projectManager.buildTree();
    this.el.innerHTML = '';
    if (tree.children.length === 0) {
      this.el.innerHTML = '<div class="tree-empty">No files yet.<br/>Create one, or ask the AI to build something.</div>';
      return;
    }
    this.renderNode(tree, this.el, 0);
  }

  renderNode(node, container, depth) {
    for (const child of node.children) {
      const wrap = document.createElement('div');
      wrap.className = 'tree-node';

      const row = document.createElement('div');
      row.className = 'tree-row';
      row.draggable = true;
      row.dataset.path = child.path;
      row.dataset.type = child.type;
      if (child.type === 'file' && child.path === editorManager.activeTab) row.classList.add('active');

      const isOpen = this.expanded.has(child.path);
      const icon = child.type === 'folder' ? (isOpen ? ICONS['folder-open'] : ICONS.folder) : fileIcon(child.name);
      row.innerHTML = `<span class="tree-icon">${icon}</span><span class="tree-label">${child.name}</span>`;

      row.addEventListener('click', () => {
        if (child.type === 'folder') {
          isOpen ? this.expanded.delete(child.path) : this.expanded.add(child.path);
          this.render();
        } else {
          bus.emit('file:openRequest', child.path);
        }
      });

      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.showContextMenu(e, child);
      });

      this.attachDnD(row, child);

      wrap.appendChild(row);

      if (child.type === 'folder' && isOpen && child.children.length) {
        const childrenEl = document.createElement('div');
        childrenEl.className = 'tree-children';
        this.renderNode(child, childrenEl, depth + 1);
        wrap.appendChild(childrenEl);
      }
      container.appendChild(wrap);
    }
  }

  attachDnD(row, node) {
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/hive-path', node.path);
    });
    row.addEventListener('dragover', (e) => {
      if (node.type === 'folder') { e.preventDefault(); row.classList.add('dragover'); }
    });
    row.addEventListener('dragleave', () => row.classList.remove('dragover'));
    row.addEventListener('drop', async (e) => {
      e.preventDefault();
      row.classList.remove('dragover');
      const srcPath = e.dataTransfer.getData('text/hive-path');
      if (!srcPath || node.type !== 'folder' || srcPath === node.path) return;
      const name = srcPath.split('/').pop();
      const destPath = (node.path === '/' ? '' : node.path) + '/' + name;
      if (destPath === srcPath) return;
      await projectManager.renameEntry(srcPath, destPath);
    });
  }

  showContextMenu(e, node) {
    // simple inline menu using window.confirm/prompt-style modal for lightweight footprint
    const choice = window.prompt(`"${node.name}" — type: rename / delete / newfile / newfolder (or cancel)`);
    if (!choice) return;
    const action = choice.trim().toLowerCase();
    if (action === 'rename') {
      promptModal('Rename', node.name).then(async (newName) => {
        if (!newName) return;
        const parent = node.path.split('/').slice(0, -1).join('/') || '';
        await projectManager.renameEntry(node.path, `${parent}/${newName}`);
      });
    } else if (action === 'delete') {
      if (confirm(`Delete "${node.name}"?`)) projectManager.deleteEntry(node.path);
    } else if (action === 'newfile' && node.type === 'folder') {
      promptModal('New file name', 'untitled.js').then(name => {
        if (name) projectManager.createFile(`${node.path}/${name}`, '');
      });
    } else if (action === 'newfolder' && node.type === 'folder') {
      promptModal('New folder name', 'folder').then(name => {
        if (name) projectManager.createFolder(`${node.path}/${name}`);
      });
    }
  }
}
