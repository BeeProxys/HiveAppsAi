// ============================================================
// modals.js — lightweight modal helpers (generic prompt dialog,
// open/close plumbing for settings modal).
// ============================================================
export function openModal(id) {
  document.getElementById(id)?.classList.remove('hidden');
}
export function closeModal(id) {
  document.getElementById(id)?.classList.add('hidden');
}

export function promptModal(title, defaultValue = '') {
  return new Promise((resolve) => {
    const modal = document.getElementById('prompt-modal');
    const titleEl = document.getElementById('prompt-modal-title');
    const input = document.getElementById('prompt-modal-input');
    titleEl.textContent = title;
    input.value = defaultValue;
    modal.classList.remove('hidden');
    setTimeout(() => { input.focus(); input.select(); }, 30);

    const cleanup = () => {
      modal.classList.add('hidden');
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      input.removeEventListener('keydown', onKey);
    };
    const okBtn = document.getElementById('prompt-modal-ok');
    const cancelBtn = document.getElementById('prompt-modal-cancel');
    const onOk = () => { const v = input.value.trim(); cleanup(); resolve(v || null); };
    const onCancel = () => { cleanup(); resolve(null); };
    const onKey = (e) => {
      if (e.key === 'Enter') onOk();
      if (e.key === 'Escape') onCancel();
    };
    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    input.addEventListener('keydown', onKey);
  });
}

// generic close-buttons wiring
document.addEventListener('click', (e) => {
  const closeId = e.target.dataset?.close;
  if (closeId) closeModal(closeId);
  if (e.target.classList?.contains('modal')) e.target.classList.add('hidden');
});
