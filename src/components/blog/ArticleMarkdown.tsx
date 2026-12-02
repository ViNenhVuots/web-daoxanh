import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import { cn } from '@/lib/utils';

interface ArticleMarkdownProps {
  content: string;
  compact?: boolean;
  className?: string;
}

/**
 * Renders blog/news Markdown with newspaper-style figures and captions for inline images.
 */
export function ArticleMarkdown({ content, compact = false, className }: ArticleMarkdownProps) {
  return (
    <div
      className={cn(
        'prose max-w-none prose-headings:font-serif prose-headings:text-foreground prose-p:leading-relaxed prose-p:text-foreground/90 prose-strong:text-foreground prose-a:text-primary prose-blockquote:border-l-accent prose-blockquote:text-muted-foreground',
        compact ? 'prose-sm' : 'prose-lg',
        className
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        components={{
          p({ node, children }) {
            const hasImage = node?.children?.some(
              (child) => child.type === 'element' && child.tagName === 'img'
            );
            if (hasImage) {
              return <div className="not-prose my-6 space-y-6">{children}</div>;
            }
            return <p>{children}</p>;
          },
          img({ src, alt }) {
            if (!src) return null;
            return (
              <figure className="not-prose my-6 flex flex-col items-center">
                <img
                  src={src}
                  alt={alt || ''}
                  loading="lazy"
                  className={cn(
                    'w-full object-contain rounded-xl bg-muted/20 shadow-soft',
                    compact ? 'max-h-72' : 'max-h-[75vh]'
                  )}
                />
                {alt && (
                  <figcaption className="mt-2.5 text-center text-sm italic text-muted-foreground leading-relaxed max-w-2xl px-2">
                    {alt}
                  </figcaption>
                )}
              </figure>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
