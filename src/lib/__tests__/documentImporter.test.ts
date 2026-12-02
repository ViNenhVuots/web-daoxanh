import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import JSZip from 'jszip';
import { parseDocxBuffer } from '../documentImporter';
import { estimateReadTime, extractExcerpt, generateBlogSlug } from '../blogUtils';

async function buildSampleDocx(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/photo1.jpg"/>
      <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/photo2.png"/>
    </Relationships>`
  );
  zip.file('word/media/photo1.jpg', new Uint8Array([1, 2, 3, 4]));
  zip.file('word/media/photo2.png', new Uint8Array([5, 6, 7, 8]));
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
                xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
                xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <w:body>
        <w:p>
          <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
          <w:r><w:t>Tin Giải Chạy Sinh Thái Đảo Xanh</w:t></w:r>
        </w:p>
        <w:p>
          <w:r><w:rPr><w:b/><w:i/></w:rPr><w:t>Sáng nay 300 vận động viên đã tham gia giải chạy.</w:t></w:r>
        </w:p>
        <w:p>
          <w:r><a:blip r:embed="rId1"/></w:r>
        </w:p>
        <w:p>
          <w:pPr><w:jc w:val="center"/></w:pPr>
          <w:r><w:rPr><w:i/></w:rPr><w:t>Quang cảnh giải chạy (Ảnh: Đảo Xanh)</w:t></w:r>
        </w:p>
        <w:p>
          <w:r><a:blip r:embed="rId2"/></w:r>
        </w:p>
        <w:p>
          <w:r><w:t>Đoạn văn tiếp theo không phải chú thích ảnh.</w:t></w:r>
        </w:p>
        <w:p>
          <w:pPr><w:jc w:val="right"/></w:pPr>
          <w:r><w:rPr><w:b/></w:rPr><w:t>Như Ý</w:t></w:r>
        </w:p>
      </w:body>
    </w:document>`
  );
  return zip.generateAsync({ type: 'uint8array' });
}

describe('blogUtils', () => {
  it('generates clean Vietnamese slugs', () => {
    expect(generateBlogSlug('Đắk Lắk - Giải chạy bảo vệ môi trường!')).toBe(
      'dak-lak-giai-chay-bao-ve-moi-truong'
    );
  });

  it('extracts excerpt skipping image markdown', () => {
    const md = '![ảnh](https://example.com/a.jpg)\n\n**Đoạn mở đầu** giới thiệu giải chạy.';
    expect(extractExcerpt(md)).toBe('Đoạn mở đầu giới thiệu giải chạy.');
  });

  it('estimates read time at least 1 minute', () => {
    expect(estimateReadTime('Một bài viết ngắn')).toBe('1 phút đọc');
  });
});

describe('parseDocxBuffer', () => {
  it('extracts title, sapo, captioned and uncaptioned images, and trailing author', async () => {
    const buf = await buildSampleDocx();
    const parsed = await parseDocxBuffer(buf, 'sample.docx');

    expect(parsed.title).toBe('Tin Giải Chạy Sinh Thái Đảo Xanh');
    expect(parsed.author).toBe('Như Ý');
    expect(parsed.images).toHaveLength(2);
    expect(parsed.images[0].caption).toBe('Quang cảnh giải chạy (Ảnh: Đảo Xanh)');
    expect(parsed.images[1].caption).toBe('');
    expect(parsed.contentMarkdown).toContain('***Sáng nay 300 vận động viên đã tham gia giải chạy.***');
    expect(parsed.contentMarkdown).toContain('![Quang cảnh giải chạy (Ảnh: Đảo Xanh)](__IMG_0__)');
    expect(parsed.contentMarkdown).toContain('![](__IMG_1__)');
    expect(parsed.contentMarkdown).toContain('Đoạn văn tiếp theo không phải chú thích ảnh.');
    expect(parsed.contentMarkdown).not.toContain('Như Ý');
  });

  const realDocxPath = 'c:\\Users\\VanVi\\Downloads\\Tin Giải chạy.docx';
  it.skipIf(!fs.existsSync(realDocxPath))('parses the user sample Tin Giải chạy.docx accurately', async () => {
    const buf = fs.readFileSync(realDocxPath);
    const parsed = await parseDocxBuffer(buf, 'Tin Giải chạy.docx');

    expect(parsed.title).toBe(
      'ĐắkLắk - Giải chạy bảo vệ môi trường tại nông trại sinh thái Đảo Xanh, đầu nguồn sông Sêrêpốk'
    );
    expect(parsed.images).toHaveLength(6);
    expect(parsed.images[0].caption).toBe('Giải chạy thu hút nhiều đối tượng tham gia (Ảnh: Đảo Xanh Ecofarm)');
    expect(parsed.images[2].caption).toBe('');
    expect(parsed.images[5].caption).toContain('CLB Bước Chân Yêu Thương');
    expect(parsed.author).toBe('Như Ý');
    expect(parsed.excerpt.startsWith('Sáng 29/11, 300 vận động viên')).toBe(true);
  });
});
