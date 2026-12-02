import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { ImportedBlogDraft, importDocumentToBlogDraft } from '@/lib/documentImporter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { FileUp, Loader2, CheckCircle2, FileText, Image as ImageIcon, Pencil, Send } from 'lucide-react';

interface ImportDocumentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const CATEGORY_PRESETS = ['Tin Tức', 'Du lịch', 'Trải Nghiệm', 'Ẩm thực'];

export default function ImportDocumentDialog({ open, onOpenChange }: ImportDocumentDialogProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isProcessing, setIsProcessing] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [draft, setDraft] = useState<ImportedBlogDraft | null>(null);
  const [category, setCategory] = useState('Tin Tức');
  const [publishNow, setPublishNow] = useState(true);
  const [isFeatured, setIsFeatured] = useState(false);

  const resetState = () => {
    setDraft(null);
    setStatusText('');
    setIsProcessing(false);
    setIsPublishing(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && !isProcessing && !isPublishing) {
      resetState();
    }
    onOpenChange(nextOpen);
  };

  const handleFile = async (file: File) => {
    setIsProcessing(true);
    setDraft(null);
    try {
      const result = await importDocumentToBlogDraft(file, setStatusText);
      setDraft(result);
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Không thể đọc tài liệu',
        description: err?.message || 'Vui lòng kiểm tra lại file .docx hoặc .pdf.',
      });
    } finally {
      setIsProcessing(false);
      setStatusText('');
    }
  };

  const handlePublish = async () => {
    if (!draft) return;
    setIsPublishing(true);

    try {
      const payload = {
        title: draft.title.slice(0, 200),
        slug: draft.slug.slice(0, 200),
        excerpt: draft.excerpt.slice(0, 500) || null,
        content: draft.content || null,
        category: category.trim() || 'Tin Tức',
        author: draft.author || 'Đảo Xanh Ecofarm',
        read_time: draft.read_time || '5 phút đọc',
        image_url: draft.image_url || null,
        is_featured: isFeatured,
        published: publishNow,
      };

      let { error } = await supabase.from('blog_posts').insert([payload]);

      // Retry once with unique suffix if slug already exists
      if (error?.message?.includes('duplicate key')) {
        payload.slug = `${payload.slug.slice(0, 185)}-${Date.now().toString().slice(-5)}`;
        const retry = await supabase.from('blog_posts').insert([payload]);
        error = retry.error;
      }

      if (error) throw error;

      queryClient.invalidateQueries({ queryKey: ['admin-blog-posts'] });
      queryClient.invalidateQueries({ queryKey: ['blog-posts'] });

      toast({
        title: publishNow ? 'Đã đăng bài thành công' : 'Đã lưu bản nháp',
        description: publishNow
          ? `Bài viết "${payload.title}" đã được xuất bản lên mục Tin tức.`
          : `Bài viết "${payload.title}" đã được lưu dưới dạng nháp.`,
      });

      resetState();
      onOpenChange(false);
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Lỗi khi đăng bài',
        description: err?.message || 'Không thể lưu bài viết. Vui lòng thử lại.',
      });
    } finally {
      setIsPublishing(false);
    }
  };

  const handleOpenInEditor = () => {
    if (!draft) return;
    const state = {
      importedDraft: {
        ...draft,
        category: category.trim() || 'Tin Tức',
        published: publishNow,
        is_featured: isFeatured,
      },
    };
    resetState();
    onOpenChange(false);
    navigate('/admin/blog/new', { state });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Đăng tin nhanh từ file Word / PDF</DialogTitle>
          <DialogDescription>
            Tải lên file <code>.docx</code>, <code>.pdf</code>, <code>.md</code> hoặc <code>.txt</code>. Hệ thống sẽ tự trích xuất tiêu đề, nội dung, chú thích và tải toàn bộ ảnh lên.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div
            onClick={() => !isProcessing && !isPublishing && fileInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const dropped = e.dataTransfer.files?.[0];
              if (dropped && !isProcessing && !isPublishing) handleFile(dropped);
            }}
            className="border-2 border-dashed border-muted-foreground/30 rounded-lg p-6 text-center cursor-pointer hover:border-primary/60 transition-colors"
          >
            {isProcessing ? (
              <div className="flex flex-col items-center gap-2 py-2">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-sm font-medium">{statusText || 'Đang xử lý...'}</p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <FileUp className="h-8 w-8 text-muted-foreground" />
                <p className="text-sm font-medium">
                  {draft ? 'Chọn file khác để thay thế' : 'Click hoặc kéo thả file vào đây'}
                </p>
                <p className="text-xs text-muted-foreground">
                  Hỗ trợ .docx (Word kèm ảnh), .pdf, .md, .txt
                </p>
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".docx,.pdf,.md,.txt"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFile(file);
              }}
            />
          </div>

          {draft && (
            <div className="rounded-lg border bg-muted/30 p-4 space-y-2 text-sm">
              <div className="flex items-start gap-2 text-primary font-medium">
                <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
                <span className="line-clamp-2">{draft.title}</span>
              </div>
              {draft.excerpt && (
                <p className="text-xs text-muted-foreground line-clamp-2">{draft.excerpt}</p>
              )}
              <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  <ImageIcon className="h-3.5 w-3.5" />
                  {draft.imageCount} ảnh đã tải lên
                </span>
                <span className="flex items-center gap-1">
                  <FileText className="h-3.5 w-3.5" />
                  {draft.read_time}
                </span>
                <span>Tác giả: {draft.author}</span>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="import-category">Danh mục</Label>
            <Input
              id="import-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="VD: Tin Tức"
            />
            <div className="flex flex-wrap gap-1.5">
              {CATEGORY_PRESETS.map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  variant={category === preset ? 'secondary' : 'outline'}
                  size="sm"
                  className="h-7 text-xs px-2.5"
                  onClick={() => setCategory(preset)}
                >
                  {preset}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between">
            <Label htmlFor="import-publish-now">Tự động xuất bản ngay</Label>
            <Switch
              id="import-publish-now"
              checked={publishNow}
              onCheckedChange={setPublishNow}
            />
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="import-featured">Đánh dấu nổi bật</Label>
            <Switch
              id="import-featured"
              checked={isFeatured}
              onCheckedChange={setIsFeatured}
            />
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!draft || isProcessing || isPublishing}
            onClick={handleOpenInEditor}
          >
            <Pencil className="h-4 w-4 mr-2" />
            Sửa trước khi đăng
          </Button>
          <Button
            type="button"
            disabled={!draft || isProcessing || isPublishing}
            onClick={handlePublish}
          >
            {isPublishing ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Đang lưu...
              </>
            ) : (
              <>
                <Send className="h-4 w-4 mr-2" />
                {publishNow ? 'Đăng bài ngay' : 'Lưu nháp'}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
