const TRANSIT_MAP: Record<string, string> = {
  TBCTPBUS: 'Tbilisi Bus',
  TBCTPMIN: 'Tbilisi Minibus',
  TBCTPCCA: 'Tbilisi Cable Car',
  TBCTPRUB: 'Tbilisi Transit',
  METRO_TBILISI: 'Tbilisi Metro',
};

const BRAND_MAP: Record<string, string> = {
  yandexgo: 'Yandex Go',
  'yandex go': 'Yandex Go',
  youtubepremium: 'YouTube Premium',
  'google one': 'Google One',
  'iherb iherb.com': 'iHerb',
  'temu.com': 'Temu',
  'ozon.com': 'Ozon',
  ozon: 'Ozon',
};

const ACRONYMS = new Set(['GPP', 'GPC', 'SPAR', 'TB9', 'SKA', 'ATM', 'TBC', 'JSC']);

export function normalizeSmsMerchant(raw: string | null | undefined): {
  merchant: string | null;
  city: string | null;
  country: string | null;
} {
  if (!raw || !raw.trim()) return { merchant: null, city: null, country: null };

  let s = raw.trim();
  let city: string | null = null;
  let country: string | null = null;

  const gtIdx = s.indexOf('>');
  if (gtIdx !== -1) {
    const right = s.slice(gtIdx + 1).trim();
    s = s.slice(0, gtIdx).trim();
    const locMatch = /^(.+?)\s+([A-Z]{2})$/.exec(right);
    if (locMatch) {
      city = locMatch[1].trim().replace(/\s+/g, ' ');
      country = locMatch[2];
    }
  }

  const transit = TRANSIT_MAP[s.toUpperCase()];
  if (transit) return { merchant: transit, city, country };

  const pspMatch =
    /^(?:LTD\s+)?(?:KEEPZ\.ME|GOOGLE|APPLE\.COM\/BILL|PAYPAL)\s*\*\s*(.+)$/i.exec(s);
  if (pspMatch) s = pspMatch[1].trim();

  if (/^ATM\b/i.test(s)) {
    return {
      merchant: s.replace(/\(\s*/g, ' (').replace(/\s+/g, ' ').trim(),
      city,
      country,
    };
  }

  let cleaned = s
    .replace(/^p\/e\s+/i, '')
    .replace(/^(?:LTD|LLC|JSC)\s+/i, '')
    .replace(/\s+(?:LTD|LLC|JSC)$/i, '')
    .replace(/\(\s*/g, ' (')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) cleaned = s;

  const mapped = BRAND_MAP[cleaned.toLowerCase()];
  if (mapped) return { merchant: mapped, city, country };

  if (cleaned === cleaned.toUpperCase() || cleaned === cleaned.toLowerCase()) {
    cleaned = cleaned
      .split(' ')
      .map((w) => {
        const bare = w.replace(/[()#0-9]/g, '').toUpperCase();
        if (ACRONYMS.has(bare)) return w.toUpperCase();
        if (w.startsWith('(') && w.length > 1) {
          return '(' + w[1].toUpperCase() + w.slice(2).toLowerCase();
        }
        return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      })
      .join(' ');
  }

  return { merchant: cleaned, city, country };
}
