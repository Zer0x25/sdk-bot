import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme, type ThemePreference } from '../shared/useTheme';

const OPTIONS: { value: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { value: 'system', label: 'Tema: seguir el sistema', Icon: Monitor },
  { value: 'light', label: 'Tema: claro', Icon: Sun },
  { value: 'dark', label: 'Tema: oscuro', Icon: Moon }
];

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const current = OPTIONS.find((option) => option.value === theme) ?? OPTIONS[0];
  const CurrentIcon = current.Icon;

  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={`Cambiar tema (actual: ${theme === 'system' ? 'sistema' : theme === 'light' ? 'claro' : 'oscuro'})`}
      title={`Tema actual: ${theme}. Pulsa para alternar entre sistema, claro y oscuro.`}
      onClick={() => {
        const index = OPTIONS.findIndex((option) => option.value === theme);
        setTheme(OPTIONS[(index + 1) % OPTIONS.length].value);
      }}
    >
      <CurrentIcon aria-hidden="true" size={18} strokeWidth={1.9} />
    </button>
  );
}