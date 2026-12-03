import { Children, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

function flattenOptions(children) {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement(child)) return [];
    if (child.type === 'option') {
      const label = Children.toArray(child.props.children)
        .map((part) => typeof part === 'string' || typeof part === 'number' ? String(part) : '')
        .join('');
      return [{
        value: child.props.value ?? label,
        label,
        disabled: Boolean(child.props.disabled)
      }];
    }
    if (child.type === 'optgroup') return flattenOptions(child.props.children);
    return [];
  });
}

export default function DropdownSelect({
  children,
  value,
  defaultValue,
  onChange,
  name,
  id,
  disabled = false,
  required = false,
  dir = 'rtl',
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  className = '',
  searchable = 'auto',
  ...selectProps
}) {
  const generatedId = useId();
  const selectId = id ?? `dropdown-${generatedId}`;
  const listboxId = `${selectId}-listbox`;
  const options = flattenOptions(children);
  const isControlled = value !== undefined;
  const [uncontrolledValue, setUncontrolledValue] = useState(
    defaultValue ?? options.find((option) => !option.disabled)?.value ?? ''
  );
  const selectedValue = String(isControlled ? value : uncontrolledValue);
  const selectedOption = options.find((option) => String(option.value) === selectedValue);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [invalid, setInvalid] = useState(false);
  const [query, setQuery] = useState('');
  const [popupStyle, setPopupStyle] = useState(null);
  const wrapperRef = useRef(null);
  const triggerRef = useRef(null);
  const selectRef = useRef(null);
  const listboxRef = useRef(null);
  const popupRef = useRef(null);
  const searchRef = useRef(null);
  const typeaheadRef = useRef('');
  const typeaheadTimerRef = useRef(null);
  const isSearchable = searchable === true || (searchable === 'auto' && options.length >= 8);
  const queryNorm = query.trim().toLocaleLowerCase();
  const visibleOptions = queryNorm
    ? options.filter((option) => option.label.toLocaleLowerCase().includes(queryNorm))
    : options;

  const isSearchable = searchable === true || (searchable === 'auto' && options.length >= 8);
  const queryNorm = query.trim().toLocaleLowerCase();
  const visibleOptions = queryNorm
    ? options.filter((option) => option.label.toLocaleLowerCase().includes(queryNorm))
    : options;

  useEffect(() => {
    if (!open) return undefined;
    const handleOutsidePointer = (event) => {
      if (!wrapperRef.current?.contains(event.target) && !popupRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointer);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const updatePopupPosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const below = window.innerHeight - rect.bottom - 12;
      const above = rect.top - 12;
      const placeAbove = below < 190 && above > below;
      const maxHeight = Math.max(120, Math.min(320, placeAbove ? above : below));
      setPopupStyle({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8)),
        width: Math.min(rect.width, window.innerWidth - 16),
        top: placeAbove ? Math.max(8, rect.top - maxHeight - 6) : rect.bottom + 6,
        maxHeight
      });
    };
    updatePopupPosition();
    window.addEventListener('resize', updatePopupPosition);
    window.addEventListener('scroll', updatePopupPosition, true);
    return () => {
      window.removeEventListener('resize', updatePopupPosition);
      window.removeEventListener('scroll', updatePopupPosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (isSearchable) searchRef.current?.focus();
    else listboxRef.current?.focus();
  }, [open, isSearchable]);

  useEffect(() => {
    selectRef.current?.setCustomValidity(
      required && selectedValue === '' ? 'يرجى اختيار قيمة من القائمة.' : ''
    );
  }, [required, selectedValue]);

  useEffect(() => () => {
    if (typeaheadTimerRef.current) clearTimeout(typeaheadTimerRef.current);
  }, []);

  const firstEnabledIndex = () => visibleOptions.findIndex((option) => !option.disabled);
  const lastEnabledIndex = () => {
    for (let index = visibleOptions.length - 1; index >= 0; index -= 1) {
      if (!visibleOptions[index].disabled) return index;
    }
    return -1;
  };

  const openListbox = (edge = 'selected') => {
    if (disabled) return;
    setQuery('');
    const selectedIndex = options.findIndex((option) => String(option.value) === selectedValue && !option.disabled);
    const firstOptionIndex = options.findIndex((option) => !option.disabled);
    let lastOptionIndex = -1;
    for (let index = options.length - 1; index >= 0; index -= 1) {
      if (!options[index].disabled) {
        lastOptionIndex = index;
        break;
      }
    }
    setActiveIndex(edge === 'first'
      ? firstOptionIndex
      : edge === 'last'
        ? lastOptionIndex
        : selectedIndex >= 0 ? selectedIndex : firstOptionIndex);
    setOpen(true);
  };

  const selectOption = (option) => {
    if (!option || option.disabled) return;
    if (!isControlled) setUncontrolledValue(String(option.value));
    setInvalid(false);
    onChange?.({
      target: { value: String(option.value) },
      currentTarget: { value: String(option.value) }
    });
    setOpen(false);
    triggerRef.current?.focus();
  };

  const moveActive = (direction) => {
    if (visibleOptions.length === 0) return;
    let next = activeIndex;
    for (let count = 0; count < visibleOptions.length; count += 1) {
      next = (next + direction + visibleOptions.length) % visibleOptions.length;
      if (!visibleOptions[next].disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const handleListboxKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveActive(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(firstEnabledIndex());
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(lastEnabledIndex());
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectOption(visibleOptions[activeIndex]);
    } else if (event.key === 'Tab') {
      setOpen(false);
    } else if (isSearchable) {
      return;
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      typeaheadRef.current += event.key.toLocaleLowerCase();
      const match = visibleOptions.findIndex((option) =>
        !option.disabled && option.label.toLocaleLowerCase().startsWith(typeaheadRef.current)
      );
      if (match >= 0) setActiveIndex(match);
      if (typeaheadTimerRef.current) clearTimeout(typeaheadTimerRef.current);
      typeaheadTimerRef.current = setTimeout(() => {
        typeaheadRef.current = '';
      }, 700);
    }
  };

  const handleSearchKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (activeIndex < 0) {
        setActiveIndex(event.key === 'ArrowDown' ? firstEnabledIndex() : lastEnabledIndex());
      } else {
        moveActive(event.key === 'ArrowDown' ? 1 : -1);
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = activeIndex >= 0 ? visibleOptions[activeIndex] : visibleOptions[firstEnabledIndex()];
      selectOption(target);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  const listbox = open && popupStyle ? createPortal(
    <div
      className="dropdown-select__popup"
      ref={popupRef}
      style={{ left: popupStyle.left, width: popupStyle.width, top: popupStyle.top }}
      dir={dir}
    >
      {isSearchable && (
        <input
          ref={searchRef}
          type="text"
          className="dropdown-select__search"
          placeholder="اكتب للبحث في القائمة…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(-1);
          }}
          onKeyDown={handleSearchKeyDown}
          aria-label="بحث في القائمة"
        />
      )}
      <ul
        id={listboxId}
        className="dropdown-select__listbox"
        role="listbox"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-activedescendant={activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined}
        dir={dir}
        ref={listboxRef}
        tabIndex={-1}
        style={{ maxHeight: Math.max(80, popupStyle.maxHeight - (isSearchable ? 60 : 20)) }}
        onKeyDown={handleListboxKeyDown}
      >
        {visibleOptions.length === 0 && (
          <li className="dropdown-select__empty">لا توجد نتائج مطابقة</li>
        )}
        {visibleOptions.map((option, index) => (
        <li
          id={`${listboxId}-option-${index}`}
          className={[
            'dropdown-select__option',
            index === activeIndex ? 'is-active' : '',
            String(option.value) === selectedValue ? 'is-selected' : '',
            option.disabled ? 'is-disabled' : ''
          ].filter(Boolean).join(' ')}
          key={`${option.value}-${index}`}
          role="option"
          aria-selected={String(option.value) === selectedValue}
          aria-disabled={option.disabled || undefined}
          onMouseMove={() => !option.disabled && setActiveIndex(index)}
          onClick={() => selectOption(option)}
        >
          <span>{option.label}</span>
          {String(option.value) === selectedValue && (
            <svg aria-hidden="true" viewBox="0 0 20 20">
              <path d="m4 10 4 4 8-8" />
            </svg>
          )}
        </li>
      ))}
      </ul>
    </div>,
    document.body
  ) : null;

  return (
    <div className={`dropdown-select${className ? ` ${className}` : ''}`} ref={wrapperRef} dir={dir}>
      <button
        ref={triggerRef}
        type="button"
        className={`dropdown-select__trigger${invalid ? ' is-invalid' : ''}`}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={open && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        onClick={() => open ? setOpen(false) : openListbox()}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openListbox(event.key === 'ArrowUp' ? 'last' : 'selected');
          }
        }}
      >
        <span className="dropdown-select__value">{selectedOption?.label ?? ''}</span>
        <svg className="dropdown-select__chevron" aria-hidden="true" viewBox="0 0 20 20">
          <path d="m5 7.5 5 5 5-5" />
        </svg>
      </button>
      <select
        {...selectProps}
        id={selectId}
        ref={selectRef}
        className="dropdown-select__native"
        name={name}
        value={selectedValue}
        disabled={disabled}
        required={required}
        tabIndex={-1}
        aria-hidden="true"
        onInvalid={(event) => {
          event.preventDefault();
          setInvalid(true);
          triggerRef.current?.focus();
        }}
        onChange={() => {}}
      >
        {children}
      </select>
      {invalid && <span className="dropdown-select__error" role="alert">يرجى اختيار قيمة من القائمة.</span>}
      {listbox}
    </div>
  );
}
