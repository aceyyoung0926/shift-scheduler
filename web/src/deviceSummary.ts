// 「iPhone・iOS 18.2・Safari 18.2・主畫面 App」: what a 問題回報 says about the phone and browser. Pure (unit tested
// under Node); `readDevice` asks the browser. Browsers do not tell everything: an iPhone never says which model it
// is, and Android Chrome says it only through userAgentData.

export interface DeviceHints {
  /** userAgentData high-entropy values, where the browser has them. */
  model?: string;
  platformVersion?: string;
  /** More than one touch point: an iPad that calls itself a Mac. */
  touchPoints?: number;
  /** Opened from the home-screen icon. */
  standalone?: boolean;
  /** Window size, e.g. "390×844". */
  size?: string;
}

const BROWSERS: [RegExp, string][] = [
  [/\bLine\/([\d.]+)/, 'LINE 內建瀏覽器'],
  [/\bFB(?:AN|AV)\b/, 'Facebook 內建瀏覽器'],
  [/\bSamsungBrowser\/(\d+)/, 'Samsung 瀏覽器'],
  [/\bEdg(?:e|A|iOS)?\/(\d+)/, 'Edge'],
  [/\b(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'],
  [/\b(?:Chrome|CriOS)\/(\d+)/, 'Chrome'],
  [/\bVersion\/([\d.]+).*Safari\//, 'Safari'],
];

export function deviceSummary(ua: string, hints: DeviceHints = {}): string {
  const parts: string[] = [];
  const ios = ua.match(/\bOS (\d+(?:_\d+)*) like Mac OS X/);
  const android = ua.match(/\bAndroid ([\d.]+)(?:;[^;)]*?)??(?:; ([^;)]+?))?(?: Build\/[^)]*)?\)/);
  if (/\biPhone\b/.test(ua)) parts.push('iPhone');
  else if (/\biPad\b/.test(ua) || (/\bMacintosh\b/.test(ua) && (hints.touchPoints ?? 0) > 1)) parts.push('iPad');
  else if (/\bAndroid\b/.test(ua)) {
    // "K" is what Chrome puts in place of the real model.
    const model = hints.model || (android?.[2] && android[2] !== 'K' ? android[2] : '');
    parts.push(model ? `Android 手機 ${model}` : 'Android 手機');
  } else if (/\bWindows\b/.test(ua)) parts.push('Windows 電腦');
  else if (/\bMacintosh\b/.test(ua)) parts.push('Mac 電腦');
  else parts.push('其他裝置');

  if (ios) parts.push(`iOS ${ios[1].replace(/_/g, '.')}`);
  else if (/\bAndroid\b/.test(ua)) {
    const version = hints.platformVersion?.replace(/(\.0)+$/, '') || android?.[1];
    if (version) parts.push(`Android ${version}`);
  }

  for (const [re, name] of BROWSERS) {
    const m = ua.match(re);
    if (!m) continue;
    parts.push(m[1] ? `${name} ${m[1]}` : name);
    break;
  }
  if (hints.standalone) parts.push('主畫面 App');
  if (hints.size) parts.push(hints.size);
  return parts.join('・');
}

interface UaData {
  getHighEntropyValues?(names: string[]): Promise<{ model?: string; platformVersion?: string }>;
}

export async function readDevice(): Promise<string> {
  const nav = navigator as Navigator & { userAgentData?: UaData; standalone?: boolean };
  let high: { model?: string; platformVersion?: string } = {};
  try {
    high = (await nav.userAgentData?.getHighEntropyValues?.(['model', 'platformVersion'])) ?? {};
  } catch {
    // not allowed: the user agent text has to do
  }
  return deviceSummary(nav.userAgent, {
    model: high.model,
    platformVersion: high.platformVersion,
    touchPoints: nav.maxTouchPoints,
    standalone: nav.standalone === true || matchMedia('(display-mode: standalone)').matches,
    size: `${window.innerWidth}×${window.innerHeight}`,
  });
}
