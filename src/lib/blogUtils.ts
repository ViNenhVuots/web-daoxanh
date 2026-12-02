import { supabase } from '@/integrations/supabase/client';

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;

/**
 * Generates a URL-safe slug from a Vietnamese title.
 */
export function generateBlogSlug(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .trim();
}

/**
 * Uploads an image File or Blob to the public `content-images` Supabase bucket.
 */
export async function uploadBlogImage(
  file: Blob,
  originalName = 'image.jpg',
  folder = 'blog'
): Promise<string> {
  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    throw new Error(`Ảnh "${originalName}" vượt quá giới hạn 5MB.`);
  }

  const extMatch = originalName.match(/\.([a-zA-Z0-9]+)$/);
  const extFromType = file.type?.split('/')[1]?.replace('jpeg', 'jpg');
  const fileExt = (extMatch?.[1] || extFromType || 'jpg').toLowerCase();
  const fileName = `${folder}/${Date.now()}-${Math.random().toString(36).substring(2, 8)}.${fileExt}`;

  const { data, error } = await supabase.storage
    .from('content-images')
    .upload(fileName, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || undefined,
    });

  if (error) throw error;

  const { data: urlData } = supabase.storage
    .from('content-images')
    .getPublicUrl(data.path);

  return urlData.publicUrl;
}

/**
 * Estimates Vietnamese reading time from plain or Markdown text.
 */
export function estimateReadTime(text: string): string {
  const plain = text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/[#*_`>\-[\]()]/g, ' ');
  const words = plain.trim().split(/\s+/).filter(Boolean).length;
  const minutes = Math.max(1, Math.round(words / 220));
  return `${minutes} phút đọc`;
}

/**
 * Extracts a clean excerpt from the first non-image paragraph of Markdown content.
 */
export function extractExcerpt(markdown: string, maxLen = 220): string {
  const blocks = markdown
    .split(/\n\n+/)
    .map((b) => b.trim())
    .filter((b) => b && !b.startsWith('![') && !b.startsWith('#'));

  const first = (blocks[0] || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/[*_`>#]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (first.length <= maxLen) return first;
  const cut = first.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 80 ? cut.slice(0, lastSpace) : cut).trim() + '...';
}
