/**
 * The portrait in a sheet editor's header, which opens the file picker.
 *
 * The label over the hidden file box takes the pointer. The button lying on it
 * takes the keyboard: it has focus and a ring, and pointers go straight
 * through it to the label.
 */

import { useRef, type ChangeEvent, type ReactNode } from 'react';

interface PortraitPickerProps {
  inputId: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  /** Set while the sheet is being saved, which is when the picture is sent. */
  disabled: boolean;
  labelClassName: string;
  /** The picture, or what stands in for it. */
  children: ReactNode;
}

export default function PortraitPicker({ inputId, onChange, disabled, labelClassName, children }: PortraitPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <input ref={inputRef} type="file" id={inputId} accept="image/*" onChange={onChange} className="hidden" />
      {/* As big as the picture, so the ring goes round it and not the notes under it. */}
      <div className="relative">
        <label htmlFor={inputId} className={labelClassName}>
          {children}
        </label>
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          className="pointer-events-none absolute inset-0 rounded-full focus:outline-hidden focus-visible:ring-2 focus-visible:ring-current focus-visible:ring-offset-2"
        >
          <span className="sr-only">Choose a portrait picture</span>
        </button>
      </div>
    </>
  );
}
