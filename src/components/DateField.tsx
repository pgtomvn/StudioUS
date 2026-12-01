import { useEffect, useRef, useState } from "react";
import { Icon } from "./ui";

/** yyyy-mm-dd → dd/mm/yyyy (rỗng giữ rỗng). */
export function toDisplayDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "";
}

/** dd/mm/yyyy → yyyy-mm-dd nếu là ngày có thật, sai thì null. */
export function parseDisplayDate(text: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim());
  if (!match) return null;
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day)
    return null;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** Chỉ giữ chữ số, tự thêm “/”: 01122026 → 01/12/2026. */
export function maskDate(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/**
 * Ô ngày luôn hiện dd/mm/yyyy (ô ngày của trình duyệt hiện theo ngôn ngữ máy, VD mm/dd/yyyy). Gõ số
 * (tự thêm “/”) hoặc bấm nút lịch để chọn. `min`/`max` (yyyy-mm-dd) giới hạn ngày chọn được, VD năm
 * học 2026–2027 chỉ chọn ngày trong năm 2026 hoặc 2027. Ngày sai hoặc ngoài khoảng: viền đỏ, báo lỗi.
 */
export function DateField(props: {
  value: string;
  onChange: (iso: string) => void;
  label: string;
  min?: string;
  max?: string;
  /** Câu giải thích khoảng cho phép, VD “Năm học 2026–2027: chọn ngày trong năm 2026 hoặc 2027”. */
  rangeHint?: string;
  /** Lỗi từ bên ngoài (VD bắt buộc nhập, kết thúc trước bắt đầu): chỉ tô viền đỏ. */
  invalid?: boolean;
}) {
  const [text, setText] = useState(toDisplayDate(props.value));
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setText(toDisplayDate(props.value));
    setError(null);
  }, [props.value]);

  const outOfRange = (iso: string) =>
    (props.min !== undefined && iso < props.min) || (props.max !== undefined && iso > props.max);
  const commit = () => {
    if (text.trim() === "") {
      setError(null);
      if (props.value) props.onChange("");
      return;
    }
    const iso = parseDisplayDate(text);
    if (!iso) return setError("Ngày không hợp lệ, nhập dạng dd/mm/yyyy");
    if (outOfRange(iso)) return setError(props.rangeHint ?? "Ngày ngoài khoảng cho phép");
    setError(null);
    if (iso !== props.value) props.onChange(iso);
  };

  return (
    <span className="date-field">
      <input
        className={`input${error || props.invalid ? " is-error" : ""}`}
        inputMode="numeric"
        placeholder="dd/mm/yyyy"
        aria-label={props.label}
        aria-invalid={!!error || props.invalid}
        value={text}
        onChange={(event) => setText(maskDate(event.target.value))}
        onBlur={commit}
        onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
      />
      {/* Biểu tượng lịch nằm trong ô (bên phải): ô ngày gốc trong suốt phủ lên, bấm là mở bảng chọn ngày */}
      <span className="date-pick" aria-hidden="true" title="Chọn ngày trên lịch">
        {/* Biểu tượng lịch pixel nét viền tối (tự vẽ trong scripts/generate-pixel-assets.mjs) */}
        <Icon name="datePick" size={1} />
        <input
          ref={picker}
          type="date"
          tabIndex={-1}
          min={props.min}
          max={props.max}
          value={props.value}
          onClick={(event) => {
            try {
              event.currentTarget.showPicker?.();
            } catch {
              /* trình duyệt cũ: tự mở khi bấm */
            }
          }}
          onChange={(event) => {
            const iso = event.target.value;
            if (iso && outOfRange(iso)) return setError(props.rangeHint ?? null);
            setError(null);
            props.onChange(iso);
          }}
        />
      </span>
      {error && <span className="field-error date-error">{error}</span>}
    </span>
  );
}
