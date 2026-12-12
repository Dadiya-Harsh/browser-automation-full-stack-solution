import { useState } from "react";

type CustomDropdownProps = {
  id: string;
  name: string;
  label: string;
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
};

const PLACEHOLDER = "Select an option";

// Deliberately not a native <select>: a button toggles a list of <li role="option"> items.
export function CustomDropdown({ id, name, label, options, value, onChange }: CustomDropdownProps) {
  const [open, setOpen] = useState(false);
  const listId = `${id}-list`;

  function choose(option: string) {
    onChange(option);
    setOpen(false);
  }

  return (
    <div className="field dropdown">
      <label htmlFor={id}>{label}</label>
      <button
        type="button"
        id={id}
        name={name}
        className="dropdown-trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((prev) => !prev)}
      >
        {value === "" ? PLACEHOLDER : value}
      </button>
      {open && (
        <ul id={listId} role="listbox" aria-label={label} className="dropdown-list">
          {options.map((option) => (
            <li
              key={option}
              role="option"
              aria-selected={option === value}
              tabIndex={0}
              onClick={() => choose(option)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  choose(option);
                }
              }}
            >
              {option}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
