import { useState, type ChangeEvent } from 'react';
import { LockKeyhole } from 'lucide-react';
import type { ConfigValue } from './api';
import {
  BYTE_UNITS,
  DURATION_UNITS,
  defaultByteUnit,
  defaultDurationUnit,
  formatConfigValue,
  fromDisplayValue,
  toDisplayValue,
  type ByteUnit,
  type ConfigCatalogEntry,
  type DurationUnit
} from './configCatalog';

interface ConfigFieldProps {
  id: string;
  entry: ConfigCatalogEntry;
  value: ConfigValue;
  disabled: boolean;
  labelledBy: string;
  describedBy: string;
  invalid?: boolean;
  onChange: (value: ConfigValue) => void;
  onClear: () => void;
}

interface NumericFieldProps {
  id: string;
  entry: ConfigCatalogEntry;
  value: number;
  disabled: boolean;
  labelledBy: string;
  describedBy: string;
  invalid?: boolean;
  onChange: (value: number) => void;
  onClear: () => void;
}

function SwitchField({ id, value, disabled, labelledBy, describedBy, invalid, onChange }: {
  id: string;
  value: ConfigValue;
  disabled: boolean;
  labelledBy: string;
  describedBy: string;
  invalid?: boolean;
  onChange: (value: boolean) => void;
}) {
  const active = value === true;
  return (
    <button id={id} type="button" role="switch" aria-checked={active}
      aria-labelledby={labelledBy} aria-describedby={describedBy || undefined} aria-invalid={invalid || undefined}
      className={`settings-switch${active ? ' is-on' : ''}`} disabled={disabled}
      onClick={() => onChange(!active)}>
      <span className="settings-switch-track" aria-hidden="true"><span className="settings-switch-thumb" /></span>
      <span>{active ? 'Activado' : 'Desactivado'}</span>
    </button>
  );
}

function EnumField({ id, entry, value, disabled, labelledBy, describedBy, invalid, onChange }: {
  id: string;
  entry: ConfigCatalogEntry;
  value: ConfigValue;
  disabled: boolean;
  labelledBy: string;
  describedBy: string;
  invalid?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <select id={id} value={String(value)} disabled={disabled}
      aria-labelledby={labelledBy} aria-describedby={describedBy || undefined} aria-invalid={invalid || undefined}
      onChange={event => onChange(event.currentTarget.value)}>
      {entry.options?.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

function DurationField({ id, entry, value, disabled, labelledBy, describedBy, invalid, onChange, onClear }: NumericFieldProps) {
  const [unit, setUnit] = useState<DurationUnit>(() => defaultDurationUnit(value));
  const [text, setText] = useState<string | null>(null);
  const option = DURATION_UNITS.find(candidate => candidate.value === unit) ?? DURATION_UNITS[0];
  const shown = text ?? toDisplayValue(value, option.factor);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const raw = event.currentTarget.value;
    setText(raw);
    if (raw === '') { onClear(); return; }
    const next = fromDisplayValue(raw, option.factor);
    if (next !== null) onChange(next);
  }

  return (
    <div className="settings-control-group">
      <input id={id} type="number" inputMode="decimal" step="any" min="0" value={shown} disabled={disabled}
        aria-labelledby={labelledBy} aria-describedby={describedBy || undefined} aria-invalid={invalid || undefined}
        onChange={handleChange} onBlur={() => setText(null)} />
      <select aria-label={`Unidad de ${entry.label}`} value={unit} disabled={disabled}
        onChange={event => { setText(null); setUnit(event.currentTarget.value as DurationUnit); }}>
        {DURATION_UNITS.map(candidate => <option key={candidate.value} value={candidate.value}>{candidate.label}</option>)}
      </select>
    </div>
  );
}

function BytesField({ id, entry, value, disabled, labelledBy, describedBy, invalid, onChange, onClear }: NumericFieldProps) {
  const [unit, setUnit] = useState<ByteUnit>(() => defaultByteUnit(value));
  const [text, setText] = useState<string | null>(null);
  const option = BYTE_UNITS.find(candidate => candidate.value === unit) ?? BYTE_UNITS[0];
  const shown = text ?? toDisplayValue(value, option.factor);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const raw = event.currentTarget.value;
    setText(raw);
    if (raw === '') { onClear(); return; }
    const next = fromDisplayValue(raw, option.factor);
    if (next !== null) onChange(next);
  }

  return (
    <div className="settings-control-group">
      <input id={id} type="number" inputMode="decimal" step="any" min="0" value={shown} disabled={disabled}
        aria-labelledby={labelledBy} aria-describedby={describedBy || undefined} aria-invalid={invalid || undefined}
        onChange={handleChange} onBlur={() => setText(null)} />
      <select aria-label={`Unidad de ${entry.label}`} value={unit} disabled={disabled}
        onChange={event => { setText(null); setUnit(event.currentTarget.value as ByteUnit); }}>
        {BYTE_UNITS.map(candidate => <option key={candidate.value} value={candidate.value}>{candidate.label}</option>)}
      </select>
    </div>
  );
}

function PercentField({ id, value, disabled, labelledBy, describedBy, invalid, onChange, onClear }: NumericFieldProps) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? toDisplayValue(value, 0.01);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const raw = event.currentTarget.value;
    setText(raw);
    if (raw === '') { onClear(); return; }
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) onChange(parsed / 100);
  }

  return (
    <div className="settings-control-group">
      <input id={id} type="number" inputMode="decimal" step="any" min="0" max="100" value={shown} disabled={disabled}
        aria-labelledby={labelledBy} aria-describedby={describedBy || undefined} aria-invalid={invalid || undefined}
        onChange={handleChange} onBlur={() => setText(null)} />
      <span className="settings-suffix" aria-hidden="true">%</span>
    </div>
  );
}

function NumberField({ id, entry, value, disabled, labelledBy, describedBy, invalid, onChange, onClear }: NumericFieldProps) {
  const [text, setText] = useState<string | null>(null);
  const suffix = entry.kind === 'seconds' ? 's' : entry.kind === 'ms_per_char' ? 'ms/carácter' : entry.unit;
  const shown = text ?? String(value);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const raw = event.currentTarget.value;
    setText(raw);
    if (raw === '') { onClear(); return; }
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) onChange(parsed);
  }

  return (
    <div className="settings-control-group">
      <input id={id} type="number" inputMode="numeric" step="1" min="0" value={shown} disabled={disabled}
        aria-labelledby={labelledBy} aria-describedby={describedBy || undefined} aria-invalid={invalid || undefined}
        onChange={handleChange} onBlur={() => setText(null)} />
      {suffix && <span className="settings-suffix">{suffix}</span>}
    </div>
  );
}

function TextField({ id, value, disabled, labelledBy, describedBy, invalid, onChange }: {
  id: string;
  value: ConfigValue;
  disabled: boolean;
  labelledBy: string;
  describedBy: string;
  invalid?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <input id={id} type="text" maxLength={512} value={String(value)} disabled={disabled}
      aria-labelledby={labelledBy} aria-describedby={describedBy || undefined} aria-invalid={invalid || undefined}
      onChange={event => onChange(event.currentTarget.value)} />
  );
}

export function ConfigField(props: ConfigFieldProps) {
  if (props.entry.kind === 'boolean') {
    return <SwitchField {...props} value={props.value} onChange={props.onChange} />;
  }
  if (props.entry.kind === 'enum') {
    return <EnumField {...props} value={props.value} onChange={props.onChange} />;
  }
  if (props.entry.kind === 'duration') {
    return <DurationField {...props} value={Number(props.value)} onChange={props.onChange} />;
  }
  if (props.entry.kind === 'bytes') {
    return <BytesField {...props} value={Number(props.value)} onChange={props.onChange} />;
  }
  if (props.entry.kind === 'percent') {
    return <PercentField {...props} value={Number(props.value)} onChange={props.onChange} />;
  }
  if (props.entry.kind === 'integer' || props.entry.kind === 'seconds' || props.entry.kind === 'ms_per_char') {
    return <NumberField {...props} value={Number(props.value)} onChange={props.onChange} />;
  }
  return <TextField {...props} value={props.value} onChange={props.onChange} />;
}

export function ReadonlyConfigValue({ entry, value, describedBy }: {
  entry: ConfigCatalogEntry;
  value: ConfigValue;
  describedBy?: string;
}) {
  return (
    <div className="settings-readonly" aria-describedby={describedBy || undefined}>
      <LockKeyhole aria-hidden="true" size={14} />
      <span>{formatConfigValue(entry, value)}</span>
    </div>
  );
}
