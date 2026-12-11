"use client";
import { FileText, Image as ImageIcon, Paperclip, X } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import { cn } from "@/lib/cn";

/** The upload limit of every document route (vehicle, driver and load documents). */
export const DOCUMENT_MAX_BYTES = 15 * 1024 * 1024;
export const DOCUMENT_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";

/** "312 KB", "2.4 MB". */
export function fileSize(bytes: number): string {
  return bytes > 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function accepts(file: File, accept: string): boolean {
  const rules = accept.split(",").map((r) => r.trim().toLowerCase()).filter(Boolean);
  if (!rules.length) return true;
  const type = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  return rules.some((r) => (r.startsWith(".") ? name.endsWith(r) : r.endsWith("/*") ? type.startsWith(r.slice(0, -1)) : type === r || (r === "image/heic" && /\.hei[cf]$/.test(name))));
}

/**
 * The app's file field, instead of the browser's "Choose file · No file chosen" box: same height,
 * border, radius and focus ring as <Input>. Click or press Enter/Space to browse, or drop a file on
 * it. Shows the chosen file's name and size with a × to clear it. The real <input type="file"> is
 * visually hidden and labelled, so it works with keyboards and screen readers.
 *
 * Controlled: the parent keeps the File and adds it to its FormData.
 */
export function FileDrop({
  id,
  value,
  onChange,
  accept = DOCUMENT_ACCEPT,
  maxBytes = DOCUMENT_MAX_BYTES,
  placeholder = "Choose a PDF or photo · up to 15 MB",
  error,
  disabled,
  required,
  className,
  "aria-describedby": describedBy
}: {
  id: string;
  value: File | null;
  onChange: (file: File | null) => void;
  accept?: string;
  maxBytes?: number;
  placeholder?: string;
  /** A message from the form; shown under the field. */
  error?: string | null;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  "aria-describedby"?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = error || problem;

  function pick(file: File | null | undefined) {
    if (!file) return;
    if (!accepts(file, accept)) return setProblem("Choose a PDF or a photo (JPG, PNG, WebP or HEIC).");
    if (file.size > maxBytes) return setProblem(`That file is ${fileSize(file.size)}. The limit is ${fileSize(maxBytes)}.`);
    setProblem(null);
    onChange(file);
  }
  function drop(e: DragEvent) {
    e.preventDefault();
    setOver(false);
    if (!disabled) pick(e.dataTransfer.files?.[0]);
  }
  const Icon = value ? (value.type.startsWith("image/") ? ImageIcon : FileText) : Paperclip;
  const errorId = `${id}-error`;

  return (
    <div className={cn("grid gap-1.5", className)}>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn(
          "relative flex h-9 w-full min-w-0 items-center rounded-md border bg-background text-sm text-foreground shadow-card transition-colors",
          "has-[input:focus-visible]:border-ring has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-ring/30",
          over ? "border-primary border-dashed bg-primary-soft/40" : shown ? "border-danger" : "border-input",
          disabled ? "cursor-not-allowed bg-muted opacity-70" : !value && "hover:border-primary/50"
        )}
      >
        <input
          ref={input}
          id={id}
          type="file"
          accept={accept}
          disabled={disabled}
          required={required && !value}
          aria-invalid={shown ? true : undefined}
          aria-describedby={[shown ? errorId : null, describedBy].filter(Boolean).join(" ") || undefined}
          className="sr-only"
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = ""; // choosing the same file again still fires onChange
          }}
        />
        <label htmlFor={id} className={cn("flex h-full min-w-0 flex-1 items-center gap-2 px-3", disabled ? "cursor-not-allowed" : "cursor-pointer")}>
          <Icon className={cn("size-4 shrink-0", value ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />
          {value ? (
            <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
              <span className="truncate font-medium">{value.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{fileSize(value.size)}</span>
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{over ? "Drop the file here" : placeholder}</span>
          )}
          {!value && <span className="hidden shrink-0 text-ui font-semibold text-primary sm:inline">Browse</span>}
        </label>
        {value && !disabled && (
          <button
            type="button"
            aria-label={`Remove ${value.name}`}
            title="Remove file"
            onClick={() => {
              onChange(null);
              input.current?.focus();
            }}
            className="mr-1.5 grid size-6 shrink-0 cursor-pointer place-items-center rounded-md border-0 bg-muted text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
      {shown && (
        <p id={errorId} role="alert" className="m-0 text-xs text-danger">
          {shown}
        </p>
      )}
    </div>
  );
}
