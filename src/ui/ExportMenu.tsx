import { ChevronDown, Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface ExportItem {
  name: string;
  detail: string;
  disabled?: boolean;
  run: () => void;
}

export function ExportMenu({ items }: { items: ExportItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div className="menu" ref={root}>
      <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Download size={15} />
        导出
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="menu-pop">
          {items.map((item) => (
            <button
              key={item.name}
              type="button"
              aria-label={item.name}
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.run();
              }}
            >
              <span>{item.name}</span>
              <small>{item.disabled ? "请先规划出一条路径" : item.detail}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
