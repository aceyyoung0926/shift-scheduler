// Minimal, dependency-free .xlsx/.xlsm reader: unzips with the platform's
// DecompressionStream (browsers and Node 18+) and pulls cell values and fill
// colours of the first worksheet out of the XML with targeted regexes. Macros
// are never read, let alone run.

/** One worksheet cell: its displayed value (formula result) and background fill. */
export interface SheetCell {
  value: string;
  /** Normalized fill: "theme:<index>:<tint>", "rgb:<AARRGGBB>", "indexed:<n>", or null. */
  fill: string | null;
}

/** Cells by A1 reference, e.g. "K7". */
export type SheetCells = Map<string, SheetCell>;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Extracts the named entries from a zip archive. */
async function unzip(buf: ArrayBuffer, wanted: (name: string) => boolean): Promise<Map<string, string>> {
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('不是有效的 Excel 檔（找不到 zip 目錄）');

  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const out = new Map<string, string>();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error('Excel 檔損毀（zip 目錄錯誤）');
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!wanted(name)) continue;

    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const start = localOffset + 30 + localNameLen + localExtraLen;
    const raw = bytes.subarray(start, start + compSize);
    const data = method === 0 ? raw : method === 8 ? await inflateRaw(raw) : null;
    if (!data) throw new Error(`不支援的壓縮方式：${method}`);
    out.set(name, decoder.decode(data));
  }
  return out;
}

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(([, si]) =>
    // Phonetic runs (<rPh>) are furigana-like annotations, not part of the text.
    decodeXml([...si.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join('')),
  );
}

/** Fill per cell style index (cellXfs order). */
function parseStyleFills(xml: string | undefined): (string | null)[] {
  if (!xml) return [];
  const fillsXml = xml.match(/<fills[^>]*>([\s\S]*?)<\/fills>/)?.[1] ?? '';
  const fills = [...fillsXml.matchAll(/<fill>([\s\S]*?)<\/fill>|<fill\/>/g)].map(([, inner]) => {
    const fg = inner?.match(/<fgColor[^>]*\/?>/)?.[0];
    if (!fg) return null;
    const rgb = attr(fg, 'rgb');
    if (rgb) return `rgb:${rgb.toUpperCase()}`;
    const theme = attr(fg, 'theme');
    if (theme !== undefined) return `theme:${theme}:${Number(attr(fg, 'tint') ?? 0).toFixed(2)}`;
    const indexed = attr(fg, 'indexed');
    return indexed !== undefined && indexed !== '64' ? `indexed:${indexed}` : null;
  });
  const xfsXml = xml.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? '';
  return [...xfsXml.matchAll(/<xf\b[^>]*>/g)].map(([xf]) => fills[Number(attr(xf, 'fillId') ?? 0)] ?? null);
}

/** Reads the first worksheet's cells (values and fills) from an .xlsx/.xlsm file. */
export async function readFirstSheet(file: ArrayBuffer): Promise<SheetCells> {
  const files = await unzip(file, (n) =>
    ['xl/sharedStrings.xml', 'xl/styles.xml', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels'].includes(n) ||
    n.startsWith('xl/worksheets/sheet'),
  );

  // Resolve the first sheet in workbook order rather than assuming sheet1.xml.
  const firstRel = attr(files.get('xl/workbook.xml')?.match(/<sheet\b[^>]*>/)?.[0] ?? '', 'r:id');
  const relTag = [...(files.get('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\b[^>]*>/g)]
    .map((m) => m[0])
    .find((t) => attr(t, 'Id') === firstRel);
  const target = relTag ? attr(relTag, 'Target')!.replace(/^\/?(xl\/)?/, 'xl/') : 'xl/worksheets/sheet1.xml';
  const sheetXml = files.get(target);
  if (!sheetXml) throw new Error('Excel 檔裡找不到工作表');

  const strings = parseSharedStrings(files.get('xl/sharedStrings.xml'));
  const styleFills = parseStyleFills(files.get('xl/styles.xml'));
  const cells: SheetCells = new Map();
  for (const [, open, body] of sheetXml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const ref = attr(open, 'r');
    if (!ref) continue;
    const type = attr(open, 't');
    const raw = body?.match(/<v>([\s\S]*?)<\/v>/)?.[1];
    const inline = body?.match(/<is>([\s\S]*?)<\/is>/)?.[1];
    let value = '';
    if (type === 's' && raw !== undefined) value = strings[Number(raw)] ?? '';
    else if (type === 'inlineStr' && inline) value = decodeXml(inline.replace(/<[^>]+>/g, ''));
    else if (raw !== undefined) value = decodeXml(raw);
    const fill = styleFills[Number(attr(open, 's') ?? 0)] ?? null;
    if (value !== '' || fill) cells.set(ref, { value: value.trim(), fill });
  }
  return cells;
}
