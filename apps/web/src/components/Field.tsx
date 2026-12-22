import { useId, type InputHTMLAttributes } from 'react';
import f from './form.module.css';

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  hint?: string;
  optional?: boolean;
}

/** Input berlabel dengan pesan error/hint yang terhubung lewat aria-describedby. */
export function Field({ label, error, hint, optional, id, ...input }: FieldProps) {
  const auto = useId();
  const inputId = id ?? auto;
  const describedBy = [error && `${inputId}-err`, hint && `${inputId}-hint`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={f.field}>
      <label className={f.label} htmlFor={inputId}>
        {label} {optional && <span className={f.optional}>(opsional)</span>}
      </label>
      <input className={f.input} id={inputId} aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...input} />
      {error && (
        <span className={f.error} id={`${inputId}-err`}>
          {error}
        </span>
      )}
      {hint && !error && (
        <span className={f.hint} id={`${inputId}-hint`}>
          {hint}
        </span>
      )}
    </div>
  );
}
