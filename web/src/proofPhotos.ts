import type { StoredPhoto } from '../../src/app/ports';
import type { ProofInfo } from '../../src/app/proofs';
import type { ProofFormType } from '../../src/domain/types';

// 證明照片 on the form pages: pick photos while filling in (shrunk on the
// device to ~1600 px JPEG before upload), list a form's photos, open one in a
// full-screen view, add or remove photos while the form is still open. Photos
// come only through the API (after login): never a public link.

export const MAX_PROOFS = 3;
const MAX_SIDE = 1600;
const QUALITY = 0.85;
/** Height / width from which a picture is a scrolled (long) screenshot; phone screens go up to about 2.3. */
const TALL = 2.5;

/** A photo picked in the editor, not uploaded yet. */
export interface PendingPhoto {
  mimeType: string;
  /** Base64 bytes (no data: prefix). */
  data: string;
}

export interface ProofApi {
  add(formType: ProofFormType, formId: string, photo: PendingPhoto): Promise<ProofInfo>;
  remove(proofId: string): Promise<unknown>;
  photo(proofId: string): Promise<StoredPhoto>;
}

/** A form as far as its photos go. */
export interface WithProofs {
  id: string;
  proofs: ProofInfo[];
  can: { proof: boolean };
}

const dataUrl = (p: { mimeType: string; data?: string; base64?: string }) => `data:${p.mimeType};base64,${p.data ?? p.base64}`;

/** How a picked file is shrunk: the scale for its size (at most 1), and the most base64 characters it may take. */
export interface ShrinkRule {
  scale(width: number, height: number): number;
  maxBase64: number;
}

/** 證明照片: at most 1600 px on the long side. */
const PROOF_RULE: ShrinkRule = { scale: (w, h) => Math.min(1, MAX_SIDE / Math.max(w, h)), maxBase64: Infinity };

/** Decodes a picked file and shrinks it by `rule`, as JPEG. */
export async function shrinkPhoto(file: File, rule: ShrinkRule = PROOF_RULE): Promise<PendingPhoto> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    // Browsers apply the EXIF orientation when decoding into an <img>.
    await img.decode();
    const canvas = document.createElement('canvas');
    for (let scale = rule.scale(img.naturalWidth, img.naturalHeight); ; scale *= 0.8) {
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('這台裝置無法處理照片');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const out = canvas.toDataURL('image/jpeg', QUALITY);
      const data = out.slice(out.indexOf(',') + 1);
      if (data.length <= rule.maxBase64) return { mimeType: 'image/jpeg', data };
    }
  } catch (err) {
    throw err instanceof Error && err.message.includes('裝置') ? err : new Error('讀不到這張照片，請換一張或改拍照');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Editor block: thumbnails of the picked photos and a picker (room = how many more fit). */
export function pickerHtml(formType: ProofFormType, pending: PendingPhoto[], room = MAX_PROOFS): string {
  const thumbs = pending
    .map(
      (p, i) => `<span class="proof-thumb"><img src="${dataUrl(p)}" alt="照片 ${i + 1}">
        <button class="proof-drop" data-photo-drop="${i}" aria-label="移除照片 ${i + 1}">✕</button></span>`,
    )
    .join('');
  const more = pending.length < room;
  return `<h3>證明照片</h3>
    <div class="proof-row">${thumbs}${
      more ? `<label class="chip proof-pick">＋ 拍照或選照片<input type="file" accept="image/*" multiple hidden data-photo-pick></label>` : ''
    }</div>
    <p class="fine">可不附；最多 ${MAX_PROOFS} 張（${room < MAX_PROOFS ? `這張單已有 ${MAX_PROOFS - room} 張，` : ''}送出時上傳）。${formType === 'leave' ? '店長' : ''}核准前可以補傳或刪除，核准後鎖住。只有你、店長、主管看得到。</p>`;
}

/** A form's photos in a list line: open each; add / remove while the viewer may. */
export function proofsHtml(formType: ProofFormType, f: WithProofs, busy: boolean): string {
  const liveCount = f.proofs.filter((p) => !p.expired).length;
  if (!f.proofs.length && !f.can.proof) return '<div class="fine">證明照片：無</div>';
  const items = f.proofs
    .map((p, i) =>
      p.expired
        ? `<span class="fine">照片 ${i + 1}（已過保存年限刪除）</span>`
        : `<span class="proof-item"><button class="chip" data-view-proof="${p.id}">📷 照片 ${i + 1}</button>${
            f.can.proof ? `<button class="link" data-proof-remove="${p.id}" ${busy ? 'disabled' : ''}>刪除</button>` : ''
          }</span>`,
    )
    .join('');
  const add =
    f.can.proof && liveCount < MAX_PROOFS
      ? `<label class="chip proof-pick">＋ 補傳照片<input type="file" accept="image/*" hidden data-proof-add="${formType}:${f.id}" ${busy ? 'disabled' : ''}></label>`
      : '';
  return `<div class="proof-row"><span class="fine">證明照片：</span>${items || '<span class="fine">無</span>'}${add}</div>`;
}

/** Uploads picked photos one by one; returns a warning when some failed (the form itself is saved). */
export async function uploadAll(api: ProofApi, formType: ProofFormType, formId: string, photos: PendingPhoto[]): Promise<string> {
  let done = 0;
  try {
    for (const p of photos) {
      await api.add(formType, formId, p);
      done++;
    }
    return '';
  } catch (err) {
    return `照片只上傳了 ${done}／${photos.length} 張（${(err as Error).message}），請在清單上補傳。`;
  }
}

function showViewer(app: HTMLElement, html: string): HTMLElement {
  app.querySelector('.proof-viewer')?.remove();
  const box = document.createElement('div');
  box.className = 'proof-viewer';
  box.innerHTML = html;
  app.append(box);
  box.addEventListener('click', () => box.remove());
  return box;
}

/**
 * Handles the photo controls on a page. pending: the draft's picked photos
 * (null when no editor is open). changed: re-render after a pick; reload:
 * fetch the forms again after an upload or removal; say: show a message.
 * 問題回報 only: shrink = its own size rule; scrollTall = open a long screenshot
 * at full width and scroll it, instead of fitting its whole height on the screen.
 */
export function bindProofs(
  app: HTMLElement,
  api: ProofApi,
  signal: AbortSignal,
  hooks: {
    pending: () => PendingPhoto[] | null;
    room?: () => number;
    changed: () => void;
    reload: () => Promise<void>;
    say: (html: string) => void;
    shrink?: ShrinkRule;
    scrollTall?: boolean;
  },
): void {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

  app.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!t) return;
    if (t.dataset.viewProof) {
      const id = t.dataset.viewProof;
      const box = showViewer(app, '<p>讀取照片中…</p>');
      api.photo(id).then(
        (p) => {
          box.innerHTML = `<img src="${dataUrl(p)}" alt="證明照片"><p class="fine">點一下關閉</p>`;
          const img = hooks.scrollTall ? box.querySelector('img') : null;
          img?.addEventListener('load', () => box.classList.toggle('tall', img.naturalHeight > img.naturalWidth * TALL));
        },
        (err) => {
          box.innerHTML = `<p class="error">${esc((err as Error).message)}</p><p class="fine">點一下關閉</p>`;
        },
      );
    } else if (t.dataset.photoDrop) {
      const list = hooks.pending();
      if (!list) return;
      list.splice(Number(t.dataset.photoDrop), 1);
      hooks.changed();
    } else if (t.dataset.proofRemove) {
      const id = t.dataset.proofRemove;
      t.setAttribute('disabled', '');
      api.remove(id).then(
        () => hooks.reload().then(() => hooks.say('<p class="ok">照片已刪除</p>')),
        (err) => hooks.say(`<p class="error">${esc((err as Error).message)}</p>`),
      );
    }
  }, { signal });

  app.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.type !== 'file' || !input.files?.length) return;
    const files = [...input.files];
    input.value = '';
    if (input.hasAttribute('data-photo-pick')) {
      const list = hooks.pending();
      if (!list) return;
      const room = (hooks.room?.() ?? MAX_PROOFS) - list.length;
      void (async () => {
        try {
          for (const f of files.slice(0, Math.max(0, room))) list.push(await shrinkPhoto(f, hooks.shrink));
          if (files.length > room) hooks.say(`<p class="error">每張單最多 ${MAX_PROOFS} 張照片，多的沒有加入</p>`);
        } catch (err) {
          hooks.say(`<p class="error">${esc((err as Error).message)}</p>`);
        }
        hooks.changed();
      })();
    } else if (input.dataset.proofAdd) {
      const [formType, formId] = input.dataset.proofAdd.split(/:(.*)/s) as [ProofFormType, string];
      hooks.say('<p>照片上傳中…</p>');
      void (async () => {
        try {
          await api.add(formType, formId, await shrinkPhoto(files[0], hooks.shrink));
          await hooks.reload();
          hooks.say('<p class="ok">照片已補傳</p>');
        } catch (err) {
          hooks.say(`<p class="error">${esc((err as Error).message)}</p>`);
        }
      })();
    }
  }, { signal });
}
