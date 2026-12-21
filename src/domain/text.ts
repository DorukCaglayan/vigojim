/** Turkish letters that NFD decomposition does not reduce to ASCII on its own. */
const TURKISH: Record<string, string> = { ı: 'i', İ: 'i', ş: 's', Ş: 's', ğ: 'g', Ğ: 'g', ç: 'c', Ç: 'c', ö: 'o', Ö: 'o', ü: 'u', Ü: 'u' };

/**
 * Lowercase, Turkish letters and accents folded to ASCII: "Şınav" → "sinav",
 * "GÖĞÜS" → "gogus". Locale-independent on purpose (`toLocaleLowerCase('tr')`
 * would turn ASCII "I" into "ı").
 */
export function foldText(text: string): string {
  return text
    .replace(/[ıİşŞğĞçÇöÖüÜ]/g, (letter) => TURKISH[letter])
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/**
 * Identity of a name for duplicate checks: folded and without spaces or
 * punctuation, so "Pull-Up", "pull up", "Pullup" and "PULLUP" are one name,
 * and so are "Göğüs Günü" and "GÖĞÜS GÜNÜ".
 */
export function nameKey(name: string): string {
  return foldText(name).replace(/[^a-z0-9]/g, '');
}
