import JSZip from 'jszip';
import { estimateReadTime, extractExcerpt, generateBlogSlug, uploadBlogImage } from './blogUtils';

export interface ExtractedImage {
  placeholder: string;
  blob: Blob;
  filename: string;
  caption: string;
}

export interface ParsedDocument {
  title: string;
  excerpt: string;
  contentMarkdown: string;
  author?: string;
  images: ExtractedImage[];
  readTime: string;
}

export interface ImportedBlogDraft {
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  image_url: string;
  author: string;
  read_time: string;
  imageCount: number;
}

type Alignment = 'left' | 'center' | 'right' | 'both' | '';

interface TextSegment {
  text: string;
  bold: boolean;
  italic: boolean;
  linkUrl?: string;
}

type DocBlock =
  | {
      kind: 'text';
      plainText: string;
      markdown: string;
      headingLevel: number; // 0 = paragraph, 1..3 = H1..H3
      jc: Alignment;
      isAllBold: boolean;
      isAllItalic: boolean;
      isListItem: boolean;
    }
  | {
      kind: 'image';
      zipPath: string;
      mimeType: string;
      blob: Blob;
      filename: string;
      caption: string;
    };

function getAttr(el: Element, localName: string): string | null {
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    if (attr.localName === localName || attr.name === localName) {
      return attr.value;
    }
  }
  return null;
}

function childElements(el: Element, localName?: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < el.children.length; i++) {
    const child = el.children[i];
    if (!localName || child.localName === localName) {
      out.push(child);
    }
  }
  return out;
}

function firstDescendant(el: Element, localName: string): Element | null {
  const stack: Element[] = [el];
  while (stack.length > 0) {
    const cur = stack.shift()!;
    for (let i = 0; i < cur.children.length; i++) {
      const child = cur.children[i];
      if (child.localName === localName) return child;
      stack.push(child);
    }
  }
  return null;
}

function allDescendants(el: Element, localName: string): Element[] {
  const out: Element[] = [];
  const walk = (node: Element) => {
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i];
      if (child.localName === localName) out.push(child);
      walk(child);
    }
  };
  walk(el);
  return out;
}

function guessMimeFromName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  return 'image/jpeg';
}

function formatRunMarkdown(seg: TextSegment): string {
  if (!seg.text) return '';
  if (!seg.text.trim()) return seg.text;

  const leading = seg.text.match(/^\s*/)?.[0] || '';
  const trailing = seg.text.match(/\s*$/)?.[0] || '';
  let core = seg.text.trim();

  if (seg.linkUrl) {
    core = `[${core}](${seg.linkUrl})`;
  }
  if (seg.bold && seg.italic) {
    core = `***${core}***`;
  } else if (seg.bold) {
    core = `**${core}**`;
  } else if (seg.italic) {
    core = `*${core}*`;
  }

  return `${leading}${core}${trailing}`;
}

function mergeSegments(segments: TextSegment[]): TextSegment[] {
  const merged: TextSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.bold === seg.bold &&
      prev.italic === seg.italic &&
      prev.linkUrl === seg.linkUrl
    ) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

function isToggleEnabled(rPr: Element | null, tagName: string): boolean {
  if (!rPr) return false;
  const tag = childElements(rPr, tagName)[0];
  if (!tag) return false;
  const val = getAttr(tag, 'val');
  return val !== '0' && val !== 'false' && val !== 'off';
}

function parseHeadingLevel(pStyle: string | null): number {
  if (!pStyle) return 0;
  const normalized = pStyle.toLowerCase();
  if (normalized === 'title' || normalized === 'heading1' || normalized === 'heading 1') return 1;
  if (normalized === 'heading2' || normalized === 'heading 2' || normalized === 'subtitle') return 2;
  if (normalized === 'heading3' || normalized === 'heading 3') return 3;
  return 0;
}

function normalizeDocxTarget(target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  if (target.startsWith('word/')) return target;
  return `word/${target.replace(/^\.\//, '')}`;
}

function stripTitleFromName(filename: string): string {
  return filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Bài viết mới';
}

/**
 * Parses a `.docx` file into structured Markdown + extracted image blobs.
 */
export async function parseDocxBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fallbackFilename = 'bai-viet.docx'
): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('File Word (.docx) không hợp lệ hoặc thiếu nội dung.');
  }

  const docXml = await docFile.async('string');
  const parser = new DOMParser();
  const docTree = parser.parseFromString(docXml, 'application/xml');

  const relMap = new Map<string, { target: string; isExternal: boolean }>();
  const relsFile = zip.file('word/_rels/document.xml.rels');
  if (relsFile) {
    const relsXml = await relsFile.async('string');
    const relsTree = parser.parseFromString(relsXml, 'application/xml');
    for (const rel of allDescendants(relsTree.documentElement, 'Relationship')) {
      const id = getAttr(rel, 'Id');
      const target = getAttr(rel, 'Target');
      const targetMode = getAttr(rel, 'TargetMode');
      if (id && target) {
        relMap.set(id, {
          target,
          isExternal: targetMode === 'External',
        });
      }
    }
  }

  const body = firstDescendant(docTree.documentElement, 'body');
  if (!body) {
    throw new Error('Không tìm thấy nội dung trong file Word.');
  }

  const rawBlocks: DocBlock[] = [];

  const processParagraph = async (p: Element) => {
    const pPr = childElements(p, 'pPr')[0] || null;
    const pStyleEl = pPr ? childElements(pPr, 'pStyle')[0] : null;
    const jcEl = pPr ? childElements(pPr, 'jc')[0] : null;
    const numPrEl = pPr ? childElements(pPr, 'numPr')[0] : null;

    const headingLevel = parseHeadingLevel(pStyleEl ? getAttr(pStyleEl, 'val') : null);
    const jc = ((jcEl ? getAttr(jcEl, 'val') : '') || '') as Alignment;
    const isListItem = !!numPrEl;

    const segments: TextSegment[] = [];
    const imageRelIds: string[] = [];

    const collectRun = (r: Element, linkUrl?: string) => {
      const rPr = childElements(r, 'rPr')[0] || null;
      const bold = isToggleEnabled(rPr, 'b');
      const italic = isToggleEnabled(rPr, 'i');

      for (const blip of allDescendants(r, 'blip')) {
        const rid = getAttr(blip, 'embed');
        if (rid) imageRelIds.push(rid);
      }
      for (const imgData of allDescendants(r, 'imagedata')) {
        const rid = getAttr(imgData, 'id');
        if (rid) imageRelIds.push(rid);
      }

      let runText = '';
      for (let i = 0; i < r.children.length; i++) {
        const child = r.children[i];
        if (child.localName === 't') {
          runText += child.textContent || '';
        } else if (child.localName === 'tab') {
          runText += ' ';
        } else if (child.localName === 'br') {
          runText += '\n';
        }
      }

      if (runText) {
        segments.push({ text: runText, bold, italic, linkUrl });
      }
    };

    for (let i = 0; i < p.children.length; i++) {
      const child = p.children[i];
      if (child.localName === 'r') {
        collectRun(child);
      } else if (child.localName === 'hyperlink') {
        const rid = getAttr(child, 'id');
        const rel = rid ? relMap.get(rid) : undefined;
        const linkUrl = rel?.isExternal ? rel.target : undefined;
        for (const r of childElements(child, 'r')) {
          collectRun(r, linkUrl);
        }
      }
    }

    const merged = mergeSegments(segments);
    const plainText = merged.map((s) => s.text).join('').replace(/\s+\n/g, '\n').trim();

    if (plainText) {
      const nonEmptySegs = merged.filter((s) => s.text.trim().length > 0);
      const isAllBold = nonEmptySegs.length > 0 && nonEmptySegs.every((s) => s.bold);
      const isAllItalic = nonEmptySegs.length > 0 && nonEmptySegs.every((s) => s.italic);

      let markdown = '';
      if (headingLevel > 0) {
        markdown = `${'#'.repeat(headingLevel)} ${plainText}`;
      } else {
        const formatted = merged.map(formatRunMarkdown).join('').trim();
        markdown = isListItem ? `- ${formatted}` : formatted;
      }

      rawBlocks.push({
        kind: 'text',
        plainText,
        markdown,
        headingLevel,
        jc,
        isAllBold,
        isAllItalic,
        isListItem,
      });
    }

    for (const rid of imageRelIds) {
      const rel = relMap.get(rid);
      if (!rel || rel.isExternal) continue;
      const zipPath = normalizeDocxTarget(rel.target);
      const mediaFile = zip.file(zipPath);
      if (!mediaFile) continue;
      const blobData = await mediaFile.async('uint8array');
      const mimeType = guessMimeFromName(zipPath);
      const filename = zipPath.split('/').pop() || 'image.jpg';
      rawBlocks.push({
        kind: 'image',
        zipPath,
        mimeType,
        blob: new Blob([blobData], { type: mimeType }),
        filename,
        caption: '',
      });
    }
  };

  for (let i = 0; i < body.children.length; i++) {
    const child = body.children[i];
    if (child.localName === 'p') {
      await processParagraph(child);
    } else if (child.localName === 'tbl') {
      const rows = childElements(child, 'tr');
      const tableLines: string[] = [];
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const cells = childElements(rows[rIdx], 'tc').map((tc) => {
          const text = allDescendants(tc, 't')
            .map((t) => t.textContent || '')
            .join('')
            .replace(/\|/g, '\\|')
            .replace(/\s+/g, ' ')
            .trim();
          return text;
        });
        if (cells.length === 0) continue;
        tableLines.push(`| ${cells.join(' | ')} |`);
        if (rIdx === 0) {
          tableLines.push(`| ${cells.map(() => '---').join(' | ')} |`);
        }
      }
      if (tableLines.length > 0) {
        const tableMd = tableLines.join('\n');
        rawBlocks.push({
          kind: 'text',
          plainText: tableMd,
          markdown: tableMd,
          headingLevel: 0,
          jc: '',
          isAllBold: false,
          isAllItalic: false,
          isListItem: false,
        });
      }
    }
  }

  return finalizeParsedBlocks(rawBlocks, fallbackFilename);
}

function finalizeParsedBlocks(rawBlocks: DocBlock[], fallbackFilename: string): ParsedDocument {
  const blocks = [...rawBlocks];

  // 1. Extract Title from first text block if it looks like a headline
  let title = stripTitleFromName(fallbackFilename);
  const firstTextIdx = blocks.findIndex((b) => b.kind === 'text');
  if (firstTextIdx !== -1) {
    const first = blocks[firstTextIdx];
    if (
      first.kind === 'text' &&
      (first.headingLevel === 1 || (first.plainText.length <= 180 && (first.isAllBold || firstTextIdx === 0)))
    ) {
      title = first.plainText.slice(0, 200);
      blocks.splice(firstTextIdx, 1);
    }
  }

  // 2. Attach captions to images when followed by centered/italic/photo-credit caption
  const processed: DocBlock[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const cur = blocks[i];
    if (cur.kind === 'image') {
      const next = blocks[i + 1];
      if (
        next &&
        next.kind === 'text' &&
        next.headingLevel === 0 &&
        next.plainText.length <= 240 &&
        (next.jc === 'center' ||
          next.isAllItalic ||
          /\(ảnh:|\(nguồn:|^ảnh:/i.test(next.plainText))
      ) {
        processed.push({ ...cur, caption: next.plainText });
        i++; // consume caption paragraph
      } else {
        processed.push(cur);
      }
    } else {
      processed.push(cur);
    }
  }

  // 3. Extract trailing right-aligned author byline (e.g. "Như Ý")
  let author: string | undefined;
  for (let i = processed.length - 1; i >= 0; i--) {
    const last = processed[i];
    if (last.kind === 'text') {
      if (
        (last.jc === 'right' || last.isAllBold) &&
        last.plainText.length <= 50 &&
        !last.plainText.endsWith('.')
      ) {
        author = last.plainText;
        processed.splice(i, 1);
      }
      break;
    }
  }

  // 4. Build Markdown and collect image placeholders
  const images: ExtractedImage[] = [];
  const mdParts: string[] = [];

  for (const block of processed) {
    if (block.kind === 'image') {
      const placeholder = `__IMG_${images.length}__`;
      images.push({
        placeholder,
        blob: block.blob,
        filename: block.filename,
        caption: block.caption,
      });
      const safeAlt = block.caption.replace(/[\[\]\r\n]/g, ' ').trim();
      mdParts.push(`![${safeAlt}](${placeholder})`);
    } else {
      mdParts.push(block.markdown);
    }
  }

  const contentMarkdown = mdParts.join('\n\n').trim();
  return {
    title,
    excerpt: extractExcerpt(contentMarkdown),
    contentMarkdown,
    author,
    images,
    readTime: estimateReadTime(contentMarkdown),
  };
}

/**
 * Parses a `.pdf` file in the browser using `pdfjs-dist`, extracting text and embedded raster images.
 */
async function parsePdfFile(file: File): Promise<ParsedDocument> {
  const pdfjsLib = await import('pdfjs-dist');
  const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;

  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;

  const rawBlocks: DocBlock[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const styles = (textContent.styles || {}) as Record<string, { fontFamily?: string }>;

    interface PdfLine {
      y: number;
      items: Array<{ str: string; x: number; height: number; bold: boolean; italic: boolean }>;
    }

    const lines: PdfLine[] = [];
    for (const rawItem of textContent.items) {
      if (!('str' in rawItem) || !rawItem.str) continue;
      const y = rawItem.transform[5];
      const x = rawItem.transform[4];
      const height = Math.abs(rawItem.height || rawItem.transform[0] || 12);
      const fontMeta = `${rawItem.fontName || ''} ${styles[rawItem.fontName]?.fontFamily || ''}`.toLowerCase();
      const bold = /bold|black|heavy|semibold|demi/.test(fontMeta);
      const italic = /italic|oblique/.test(fontMeta);

      let line = lines.find((l) => Math.abs(l.y - y) < Math.max(3, height * 0.4));
      if (!line) {
        line = { y, items: [] };
        lines.push(line);
      }
      line.items.push({ str: rawItem.str, x, height, bold, italic });
    }

    lines.sort((a, b) => b.y - a.y);

    // Group lines into paragraphs based on vertical gap
    const heights = lines.flatMap((l) => l.items.map((it) => it.height)).sort((a, b) => a - b);
    const medianHeight = heights[Math.floor(heights.length / 2)] || 12;

    let currentLines: PdfLine[] = [];
    const flushParagraph = () => {
      if (currentLines.length === 0) return;
      const segments: TextSegment[] = [];
      let maxLineHeight = 0;

      currentLines.forEach((ln, idx) => {
        ln.items.sort((a, b) => a.x - b.x);
        if (idx > 0) segments.push({ text: ' ', bold: false, italic: false });
        for (const item of ln.items) {
          maxLineHeight = Math.max(maxLineHeight, item.height);
          segments.push({ text: item.str, bold: item.bold, italic: item.italic });
        }
      });

      const merged = mergeSegments(segments);
      const plainText = merged.map((s) => s.text).join('').replace(/\s+/g, ' ').trim();
      if (plainText) {
        const nonEmptySegs = merged.filter((s) => s.text.trim().length > 0);
        const isAllBold = nonEmptySegs.length > 0 && nonEmptySegs.every((s) => s.bold);
        const isAllItalic = nonEmptySegs.length > 0 && nonEmptySegs.every((s) => s.italic);
        const headingLevel =
          maxLineHeight >= medianHeight * 1.45
            ? 1
            : maxLineHeight >= medianHeight * 1.2
              ? 2
              : 0;

        const markdown =
          headingLevel > 0
            ? `${'#'.repeat(headingLevel)} ${plainText}`
            : merged.map(formatRunMarkdown).join('').replace(/\s+/g, ' ').trim();

        rawBlocks.push({
          kind: 'text',
          plainText,
          markdown,
          headingLevel,
          jc: '',
          isAllBold,
          isAllItalic,
          isListItem: false,
        });
      }
      currentLines = [];
    };

    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (currentLines.length > 0) {
        const prev = currentLines[currentLines.length - 1];
        const gap = prev.y - ln.y;
        const lineH = ln.items[0]?.height || medianHeight;
        if (gap > lineH * 1.65) {
          flushParagraph();
        }
      }
      currentLines.push(ln);
    }
    flushParagraph();

    // Best-effort extraction of embedded raster images on the page
    try {
      const opList = await page.getOperatorList();
      const seenObjs = new Set<string>();
      for (let i = 0; i < opList.fnArray.length; i++) {
        const fn = opList.fnArray[i];
        if (fn === pdfjsLib.OPS.paintImageXObject || fn === pdfjsLib.OPS.paintJpegXObject) {
          const objId = opList.argsArray[i]?.[0];
          if (typeof objId !== 'string' || seenObjs.has(objId)) continue;
          seenObjs.add(objId);

          const imgData: any = await new Promise((resolve) => {
            try {
              page.objs.get(objId, (obj: unknown) => resolve(obj));
            } catch {
              resolve(null);
            }
          });
          if (!imgData || !imgData.width || !imgData.height) continue;
          if (imgData.width < 80 || imgData.height < 80) continue; // skip tiny icons

          const canvas = document.createElement('canvas');
          canvas.width = imgData.width;
          canvas.height = imgData.height;
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          if (imgData.bitmap) {
            ctx.drawImage(imgData.bitmap, 0, 0);
          } else if (imgData.data) {
            const rgba = new Uint8ClampedArray(imgData.width * imgData.height * 4);
            const src = imgData.data as Uint8ClampedArray | Uint8Array;
            const pixelCount = imgData.width * imgData.height;
            if (src.length === pixelCount * 4) {
              rgba.set(src);
            } else if (src.length === pixelCount * 3) {
              for (let p = 0, q = 0; p < src.length; p += 3, q += 4) {
                rgba[q] = src[p];
                rgba[q + 1] = src[p + 1];
                rgba[q + 2] = src[p + 2];
                rgba[q + 3] = 255;
              }
            } else {
              continue;
            }
            ctx.putImageData(new ImageData(rgba, imgData.width, imgData.height), 0, 0);
          } else {
            continue;
          }

          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9)
          );
          if (blob) {
            rawBlocks.push({
              kind: 'image',
              zipPath: `pdf-p${pageNum}-${objId}.jpg`,
              mimeType: 'image/jpeg',
              blob,
              filename: `pdf-p${pageNum}.jpg`,
              caption: '',
            });
          }
        }
      }
    } catch {
      // Text extraction already succeeded; ignore image extraction failures on exotic PDFs
    }
  }

  return finalizeParsedBlocks(rawBlocks, file.name);
}

/**
 * Parses `.md` or `.txt` files.
 */
function parsePlainOrMarkdown(text: string, filename: string): ParsedDocument {
  const lines = text.replace(/\r\n/g, '\n').trim().split('\n');
  let title = stripTitleFromName(filename);
  let bodyStart = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('# ')) {
      title = trimmed.slice(2).trim().slice(0, 200);
      bodyStart = i + 1;
    } else if (trimmed.length <= 160) {
      title = trimmed.replace(/^[*#]+|[*#]+$/g, '').trim().slice(0, 200);
      bodyStart = i + 1;
    }
    break;
  }

  const contentMarkdown = lines.slice(bodyStart).join('\n').trim();
  return {
    title,
    excerpt: extractExcerpt(contentMarkdown),
    contentMarkdown,
    images: [],
    readTime: estimateReadTime(contentMarkdown),
  };
}

/**
 * Parses a `.docx`, `.pdf`, `.md`, or `.txt` file into a ParsedDocument.
 */
export async function parseDocumentFile(file: File): Promise<ParsedDocument> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext === 'docx') {
    return parseDocxBuffer(await file.arrayBuffer(), file.name);
  }
  if (ext === 'pdf') {
    return parsePdfFile(file);
  }
  if (ext === 'md' || ext === 'txt') {
    return parsePlainOrMarkdown(await file.text(), file.name);
  }
  throw new Error('Định dạng chưa hỗ trợ. Vui lòng chọn file .docx, .pdf, .md hoặc .txt.');
}

/**
 * Parses a document file, uploads any extracted images to Supabase Storage,
 * and returns a ready-to-save blog post draft.
 */
export async function importDocumentToBlogDraft(
  file: File,
  onProgress?: (message: string) => void
): Promise<ImportedBlogDraft> {
  onProgress?.('Đang đọc nội dung tài liệu...');
  const parsed = await parseDocumentFile(file);

  let content = parsed.contentMarkdown;
  let coverUrl = '';

  if (parsed.images.length > 0) {
    onProgress?.(`Đang tải lên ${parsed.images.length} hình ảnh...`);
    const uploaded = await Promise.all(
      parsed.images.map(async (img) => ({
        placeholder: img.placeholder,
        url: await uploadBlogImage(img.blob, img.filename, 'blog'),
      }))
    );

    coverUrl = uploaded[0]?.url || '';
    for (const item of uploaded) {
      content = content.split(item.placeholder).join(item.url);
    }
  }

  return {
    title: parsed.title,
    slug: generateBlogSlug(parsed.title) || `tin-tuc-${Date.now()}`,
    excerpt: parsed.excerpt,
    content,
    image_url: coverUrl,
    author: parsed.author || 'Đảo Xanh Ecofarm',
    read_time: parsed.readTime,
    imageCount: parsed.images.length,
  };
}
