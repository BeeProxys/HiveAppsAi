// ============================================================
// zip.js — export the current project as a downloadable ZIP,
// and import a ZIP file into a new project.
// ============================================================
import { projectManager } from './projects.js';
import { log } from './bus.js';

export async function exportProjectZip() {
  const project = projectManager.getCurrentProject();
  if (!project) return;
  const zip = new JSZip();
  for (const file of projectManager.files) {
    if (file.type === 'folder') {
      zip.folder(file.path.slice(1));
    } else {
      const path = file.path.startsWith('/') ? file.path.slice(1) : file.path;
      if (typeof file.content === 'string' && file.content.startsWith('data:')) {
        const base64 = file.content.split(',')[1];
        zip.file(path, base64, { base64: true });
      } else {
        zip.file(path, file.content || '');
      }
    }
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${project.name.replace(/\s+/g, '-').toLowerCase()}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  log.success(`Exported project "${project.name}" as ZIP`);
}

export async function importProjectZip(file) {
  const zip = await JSZip.loadAsync(file);
  const name = file.name.replace(/\.zip$/i, '') || 'Imported Project';
  await projectManager.createProject(name, false);

  const entries = Object.values(zip.files);
  for (const entry of entries) {
    if (entry.dir) {
      await projectManager.createFolder('/' + entry.name.replace(/\/$/, ''), { silent: true });
      continue;
    }
    const path = '/' + entry.name;
    const isText = /\.(html?|css|js|jsx|ts|tsx|json|md|txt|svg|xml|py)$/i.test(entry.name);
    if (isText) {
      const content = await entry.async('string');
      await projectManager.createFile(path, content, { silent: true });
    } else {
      const base64 = await entry.async('base64');
      const mime = guessMime(entry.name);
      await projectManager.createFile(path, `data:${mime};base64,${base64}`, { silent: true });
    }
  }
  log.success(`Imported project "${name}" (${entries.length} entries)`);
}

function guessMime(name) {
  const ext = name.split('.').pop().toLowerCase();
  const map = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2' };
  return map[ext] || 'application/octet-stream';
}
