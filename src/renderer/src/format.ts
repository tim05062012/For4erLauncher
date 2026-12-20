export function formatBytes(n: number | undefined | null): string {
  if (!n || !Number.isFinite(n) || n <= 0) return '0 Б';
  if (n < 1024) return `${Math.round(n)} Б`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} КБ`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} МБ`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} ГБ`;
}

export function formatNumber(n: number | undefined | null): string {
  if (!n || !Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('ru-RU');
}

export function formatGb(mb: number): string {
  const gb = mb / 1024;
  const txt = Number.isInteger(gb) ? String(gb) : gb.toFixed(1).replace('.', ',');
  return `${txt} ГБ`;
}

export function formatDate(iso: string | number | undefined | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return '';
  }
}

export function loaderName(type: string | null | undefined): string {
  switch (type) {
    case 'fabric':
      return 'Fabric';
    case 'quilt':
      return 'Quilt';
    case 'forge':
      return 'Forge';
    case 'neoforge':
      return 'NeoForge';
    default:
      return 'Ванилла';
  }
}

export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}
