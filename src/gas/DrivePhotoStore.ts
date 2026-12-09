import type { PhotoStore, StoredPhoto } from '../app/ports';

// Proof photos in the deployer's (主管's) Google Drive, through the Drive REST
// API with the script's own token. Scope drive.file: the app sees only the
// folder and files it created itself, nothing else in that Drive. The folder
// is created on first use; its id is kept in script property PROOF_FOLDER_ID.
// Files are never shared: the PWA gets the bytes through doPost after login.

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';
const FOLDER_PROPERTY = 'PROOF_FOLDER_ID';
const FOLDER_NAME = '排班 App 證明照片（請勿分享）';

type Options = GoogleAppsScript.URL_Fetch.URLFetchRequestOptions;

function call(url: string, options: Options): GoogleAppsScript.URL_Fetch.HTTPResponse {
  return UrlFetchApp.fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}`, ...(options.headers ?? {}) },
    muteHttpExceptions: true,
  });
}

function ok(res: GoogleAppsScript.URL_Fetch.HTTPResponse, what: string): GoogleAppsScript.URL_Fetch.HTTPResponse {
  const code = res.getResponseCode();
  if (code < 200 || code >= 300) throw new Error(`Drive ${what} failed: HTTP ${code} ${res.getContentText().slice(0, 300)}`);
  return res;
}

export class DrivePhotoStore implements PhotoStore {
  private folder(): string {
    const props = PropertiesService.getScriptProperties();
    const known = props.getProperty(FOLDER_PROPERTY);
    if (known) {
      const res = call(`${API}/${encodeURIComponent(known)}?fields=id,trashed`, { method: 'get' });
      if (res.getResponseCode() === 200 && !JSON.parse(res.getContentText()).trashed) return known;
    }
    const res = ok(
      call(`${API}?fields=id`, {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
      }),
      'create folder',
    );
    const id = String(JSON.parse(res.getContentText()).id);
    props.setProperty(FOLDER_PROPERTY, id);
    return id;
  }

  save(name: string, photo: StoredPhoto): string {
    const boundary = `proof${Date.now()}`;
    const meta = JSON.stringify({ name, parents: [this.folder()], mimeType: photo.mimeType });
    const head =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
      `--${boundary}\r\nContent-Type: ${photo.mimeType}\r\n\r\n`;
    const tail = `\r\n--${boundary}--`;
    const bytes = [
      ...Utilities.newBlob(head).getBytes(),
      ...Utilities.base64Decode(photo.base64),
      ...Utilities.newBlob(tail).getBytes(),
    ];
    const res = ok(
      call(UPLOAD, { method: 'post', contentType: `multipart/related; boundary=${boundary}`, payload: bytes }),
      'upload',
    );
    return String(JSON.parse(res.getContentText()).id);
  }

  read(fileId: string): StoredPhoto {
    const res = ok(call(`${API}/${encodeURIComponent(fileId)}?alt=media`, { method: 'get' }), 'read');
    const blob = res.getBlob();
    return { mimeType: blob.getContentType() || 'image/jpeg', base64: Utilities.base64Encode(blob.getBytes()) };
  }

  remove(fileId: string): void {
    const res = call(`${API}/${encodeURIComponent(fileId)}`, { method: 'delete' });
    // 404: already gone (deleted by hand), which is what we wanted.
    if (res.getResponseCode() !== 404) ok(res, 'delete');
  }
}
