export const languages = Object.freeze({
  en:'English', de:'Deutsch', es:'Español', fr:'Français', it:'Italiano',
  pl:'Polski', pt_BR:'Português (Brasil)', ru:'Русский', uk:'Українська',
  zh_CN:'简体中文', zh_TW:'繁體中文', ja:'日本語', ko:'한국어'
});

export function resolveLanguage(choice, browser) {
  if (Object.hasOwn(languages, choice)) return choice;
  const [base, ...parts] = String(browser).toLowerCase().split(/[-_]/);
  if (base === 'pt') return 'pt_BR';
  if (base === 'zh') {
    if (parts.includes('hans')) return 'zh_CN';
    return parts.some(s => ['hant','tw','hk','mo'].includes(s)) ? 'zh_TW' : 'zh_CN';
  }
  return Object.hasOwn(languages, base) ? base : 'en';
}
