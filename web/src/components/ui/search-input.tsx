import { Search, X } from "lucide-react";
import cn from "@/lib/cn";
import { Input } from "./inputs";

/**
 * Input pencarian dengan ikon di dalam kolom dan tombol hapus (×) yang muncul
 * saat ada isi. `className` mengatur lebar wadahnya (mis. `w-64 max-w-full`);
 * gaya input-nya sendiri tetap dari komponen `Input`. Tombol × memanggil `onChange('')`
 * lewat jalur yang sama seperti ketikan, jadi pemakai cukup menangani satu
 * sumber perubahan.
 */
export default function SearchInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className = "",
  id,
  name,
  autoComplete = "off",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel: string;
  className?: string;
  id?: string;
  name?: string;
  autoComplete?: string;
}) {
  return (
    <div className={cn("relative", className)}>
      <Search
        size={13}
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-faint"
      />
      <Input
        id={id}
        name={name}
        type="search"
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className={cn(
          "touch-manipulation pl-7 [&::-webkit-search-cancel-button]:appearance-none",
          value && "pr-8",
        )}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Hapus pencarian"
          className={cn(
            "flex h-7 w-7 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none touch-manipulation motion-reduce:transition-none",
            "absolute top-1/2 right-1.5 -translate-y-1/2",
          )}
        >
          <X size={13} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
