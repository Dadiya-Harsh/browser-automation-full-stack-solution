import { useState } from "react";

type MenuDropdownProps = {
  id: string;
  name: string;
  label: string;
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
};

const PLACEHOLDER = "Choose...";

// v2 re-implementation: a menu of radio-style buttons inside a div, no listbox/option/combobox roles.
export function MenuDropdown({ id, name, label, options, value, onChange }: MenuDropdownProps) {
  const [open, setOpen] = useState(false);
  const menuId = `${id}-menu`;

  function choose(option: string) {
    onChange(option);
    setOpen(false);
  }

  return (
    <div className="field select-v2">
      <label htmlFor={id}>{label}</label>
      <button
        type="button"
        id={id}
        name={name}
        className="select-v2-toggle"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((prev) => !prev)}
      >
        {value === "" ? PLACEHOLDER : value}
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label={label} className="select-v2-menu">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              role="menuitemradio"
              aria-checked={option === value}
              className="select-v2-item"
              onClick={() => choose(option)}
            >
              {option}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
