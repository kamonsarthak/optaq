import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import {
  Check,
  Copy,
  File,
  FileArchive,
  FileCode,
  FileHeadphone,
  FilePlay,
  FileSpreadsheet,
  FileText,
  Image,
  Moon,
  Presentation,
  Sun,
  Type,
  type LucideIcon,
} from 'lucide-react';
import { copyText } from '../lib/clipboard';
import { linkify } from '../lib/format';
import { settled } from '../lib/live';

/** The tail of the "q" is an arrow landing on your laptop. */
export function Wordmark({ className = 'h-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 107 41"
      className={className}
      role="img"
      aria-label="optaq"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="5"
    >
      <g stroke="currentColor">
        <circle cx="10" cy="18" r="7.5" />
        <path d="M26.5 10.5V36" />
        <circle cx="34" cy="18" r="7.5" />
        <path d="M50 3.5V21a4.5 4.5 0 0 0 4.5 4.5h1M46 10.5h9.5" />
        <circle cx="69" cy="18" r="7.5" />
        <path d="M76.5 10.5v15" />
        <circle cx="91" cy="18" r="7.5" />
      </g>
      <path stroke="var(--brand)" d="M98.5 10.5V37M92.8 31.5l5.7 5.7 5.7-5.7" />
    </svg>
  );
}

type Variant = 'primary' | 'soft' | 'outline';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand text-white hover:brightness-110 disabled:bg-sunken disabled:text-soft disabled:hover:brightness-100',
  soft: 'bg-brand-wash text-brand-ink hover:brightness-[0.97] dark:hover:brightness-125',
  outline: 'border border-line bg-card text-ink hover:bg-sunken',
};

export function buttonClass(variant: Variant = 'outline', size: 'md' | 'lg' = 'md') {
  const sizing = size === 'lg' ? 'h-12 px-4 text-[15px] rounded-[14px]' : 'h-9 px-3 text-sm rounded-xl';
  return `press inline-flex shrink-0 items-center justify-center gap-2 font-semibold whitespace-nowrap ${sizing} ${VARIANTS[variant]}`;
}

export function Button({
  variant,
  size,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'md' | 'lg' }) {
  return <button type="button" className={`${buttonClass(variant, size)} ${className}`} {...rest} />;
}

export function IconButton({
  label,
  className = 'size-9',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`press grid shrink-0 place-items-center rounded-xl text-soft hover:bg-sunken hover:text-ink ${className}`}
      {...rest}
    />
  );
}

export function ThemeToggle({ className }: { className?: string }) {
  const isDark = () => document.documentElement.classList.contains('dark');
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const sync = () => setDark(isDark());
    window.addEventListener('optaq-theme', sync);
    return () => window.removeEventListener('optaq-theme', sync);
  }, []);
  return (
    <IconButton
      label={dark ? 'Use light theme' : 'Use dark theme'}
      className={className}
      onClick={() => window.optaqTheme?.toggle()}
    >
      {dark ? <Sun size={18} /> : <Moon size={18} />}
    </IconButton>
  );
}

export function StatusDot({ on }: { on: boolean }) {
  return (
    <span className={`size-2 shrink-0 rounded-full transition-colors duration-300 ${on ? 'bg-lime' : 'bg-soft/50'}`} />
  );
}

export function Tick({ size = 20 }: { size?: number }) {
  return (
    <svg className="tick shrink-0" width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="9" fill="var(--lime-wash)" />
      <path
        d="m6 10.4 2.7 2.7L14 7.6"
        fill="none"
        stroke="var(--lime-ink)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Progress({ value, label }: { value: number; label: string }) {
  const pct = Math.round(value * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-1.5 w-full overflow-hidden rounded-full bg-sunken"
    >
      <div
        className="h-full w-full origin-left rounded-full bg-brand transition-transform duration-200 ease-out"
        style={{ transform: `scaleX(${value})` }}
      />
    </div>
  );
}

const TYPES: [RegExp, LucideIcon, string][] = [
  [/\.(png|jpe?g|gif|webp|avif|bmp|heic|heif|svg|tiff?)$/i, Image, 'bg-sky-wash text-sky-ink'],
  [/\.(mp4|mov|m4v|webm|mkv|avi)$/i, FilePlay, 'bg-brand-wash text-brand-ink'],
  [/\.(mp3|m4a|wav|flac|ogg|aac)$/i, FileHeadphone, 'bg-brand-wash text-brand-ink'],
  [/\.(zip|7z|rar|tar|gz|iso|dmg)$/i, FileArchive, 'bg-sunken text-soft'],
  [/\.(xlsx?|csv|ods|numbers)$/i, FileSpreadsheet, 'bg-lime-wash text-lime-ink'],
  [/\.(pptx?|odp|key)$/i, Presentation, 'bg-coral-wash text-coral-ink'],
  [/\.pdf$/i, FileText, 'bg-coral-wash text-coral-ink'],
  [/\.(docx?|odt|rtf|txt|md|pages|epub)$/i, FileText, 'bg-sky-wash text-sky-ink'],
  [/\.(js|ts|tsx|jsx|json|html?|css|py|rb|go|rs|java|c|cpp|sh|xml|ya?ml)$/i, FileCode, 'bg-lime-wash text-lime-ink'],
];

export function FileIcon({ name = '', className = 'size-11' }: { name?: string; className?: string }) {
  const [, Icon, tint] = TYPES.find(([re]) => re.test(name)) ?? [null, File, 'bg-sunken text-soft'];
  return (
    <span className={`grid shrink-0 place-items-center rounded-xl ${tint} ${className}`}>
      <Icon size={20} strokeWidth={1.9} />
    </span>
  );
}

export function TextIcon({ className }: { className: string }) {
  return (
    <span className={`grid shrink-0 place-items-center rounded-xl bg-sky-wash text-sky-ink ${className}`}>
      <Type size={18} />
    </span>
  );
}

/** An image that becomes a file icon if the original has since been moved or deleted. */
export function Thumb({ src, name, className }: { src: string; name?: string; className: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <FileIcon name={name} className={className} />;
  return (
    <img
      src={src}
      alt={name ?? ''}
      loading="lazy"
      decoding="async"
      onError={() => setBroken(true)}
      className={`shrink-0 bg-sunken object-cover ${className}`}
    />
  );
}

function Linked({ text }: { text: string }) {
  return linkify(text).map((part, i) =>
    typeof part === 'string' ? (
      part
    ) : (
      <a
        key={i}
        href={part.href}
        target="_blank"
        rel="noreferrer noopener"
        className="font-medium text-brand-ink underline decoration-brand/30 underline-offset-2 hover:decoration-brand"
      >
        {part.label}
      </a>
    ),
  );
}

/** Text that folds when long. */
export function TextPreview({ text }: { text: string }) {
  const long = text.length > 600 || text.split('\n').length > 10;
  const [open, setOpen] = useState(false);
  // Putting megabytes of text in the page would freeze it. Copy still copies all of it.
  const shown = text.slice(0, open ? 50_000 : 1500);
  return (
    <div>
      <p
        className={`text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] ${long && !open ? 'line-clamp-[8]' : ''}`}
      >
        <Linked text={shown} />
        {open && shown.length < text.length && '…'}
      </p>
      {long && (
        <button type="button" onClick={() => setOpen(!open)} className="mt-1 py-1 text-sm font-semibold text-brand-ink">
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}

export function CopyButton({ text, size, onError }: { text: string; size?: 'md' | 'lg'; onError: (message: string) => void }) {
  const [done, flash] = useFlash();
  return (
    <Button
      variant="soft"
      size={size}
      onClick={() => copyText(text).then(flash, () => onError('Your browser blocked copying'))}
    >
      {done ? <Check size={16} /> : <Copy size={16} />}
      {done ? 'Copied' : 'Copy'}
    </Button>
  );
}

export function useFlash(ms = 1600) {
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (!at) return;
    const t = setTimeout(() => setAt(0), ms);
    return () => clearTimeout(t);
  }, [at, ms]);
  return [at > 0, () => setAt(performance.now())] as const;
}

/** Re-render now and then so "2 min ago" stays true. */
export function useNow(every = 20_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

/** How long an Undo stays on offer. */
export const UNDO_MS = 7000;

export interface ToastAction {
  label: string;
  run: () => void;
}

export function useToast() {
  const [toast, setToast] = useState<{ text: string; id: number; action?: ToastAction }>();
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(undefined), toast.action ? UNDO_MS : 4500);
    return () => clearTimeout(t);
  }, [toast]);
  const view = (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 bottom-[max(1.5rem,env(safe-area-inset-bottom))] z-50 flex justify-center"
    >
      {toast && (
        <div
          key={toast.id}
          className="pop flex max-w-md items-center gap-4 rounded-xl bg-ink px-4 py-3 text-sm font-medium text-canvas shadow-lg"
        >
          {toast.text}
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                toast.action!.run();
                setToast(undefined);
              }}
              className="press pointer-events-auto -my-1.5 -mr-2 rounded-lg bg-canvas/15 px-3 py-1.5 font-bold hover:bg-canvas/25"
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
  return [view, (text: string, action?: ToastAction) => setToast({ text, action, id: performance.now() })] as const;
}

/** Wraps a list entry. Slides in, unless it was already there when the page loaded. */
export function Arrive({ id, children }: { id: string; children: ReactNode }) {
  const [fresh] = useState(() => !settled.has(id));
  // Coming back to this list later shouldn't replay the animation.
  useEffect(() => void settled.add(id), [id]);
  return (
    <div className="arrive" data-fresh={fresh || undefined}>
      <div>{children}</div>
    </div>
  );
}
