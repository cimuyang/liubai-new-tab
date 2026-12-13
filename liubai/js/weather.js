// 天气：默认关闭。开启后只向 Open-Meteo 发送精确到 0.1° 的坐标，不带账号、Cookie 或来源页面；缓存 30 分钟。

import { local, saveLocal } from './store.js';
import { t } from './i18n.js';

const TTL = 30 * 60 * 1000;
const STALE = 6 * 60 * 60 * 1000;
const TIMEOUT = 20 * 1000;
const RETRY = 60 * 1000;
const failedAt = new Map();
let pending = null;

/** WMO 天气代码 → [双语描述, 图标] */
export function describe(code, isDay) {
  if (code === 0) return [t('晴', 'Clear'), isDay ? 'sun' : 'moon'];
  if (code === 1) return [t('少云', 'Mostly Clear'), isDay ? 'partly' : 'moon'];
  if (code === 2) return [t('多云', 'Partly Cloudy'), isDay ? 'partly' : 'cloud'];
  if (code === 3) return [t('阴', 'Overcast'), 'cloud'];
  if (code === 45 || code === 48) return [t('雾', 'Fog'), 'fog'];
  if (code >= 51 && code <= 55) return [t('毛毛雨', 'Drizzle'), 'rain'];
  if (code === 56 || code === 57 || code === 66 || code === 67) return [t('冻雨', 'Freezing Rain'), 'rain'];
  if (code === 61) return [t('小雨', 'Light Rain'), 'rain'];
  if (code === 63) return [t('中雨', 'Rain'), 'rain'];
  if (code === 65) return [t('大雨', 'Heavy Rain'), 'rain'];
  if (code === 71) return [t('小雪', 'Light Snow'), 'snow'];
  if (code === 73) return [t('中雪', 'Snow'), 'snow'];
  if (code === 75 || code === 77) return [t('大雪', 'Heavy Snow'), 'snow'];
  if (code >= 80 && code <= 82) return [t('阵雨', 'Showers'), 'rain'];
  if (code === 85 || code === 86) return [t('阵雪', 'Snow Showers'), 'snow'];
  if (code >= 95) return [t('雷暴', 'Thunderstorm'), 'thunder'];
  return ['—', 'cloud'];
}

export const cityKey = (city) => (city ? `${city.lat},${city.lon}` : '');

const cached = (city, maxAge) => {
  const c = local.weather;
  return c && c.key === cityKey(city) && Date.now() - c.t < maxAge ? c.data : null;
};

/** 可立即显示的缓存数据。 */
export const cachedWeather = (city) => cached(city, STALE);

/** 获取天气；缓存有效期内不联网。按城市独立冷却，切换城市立即重试。 */
export async function fetchWeather(city) {
  const key = cityKey(city);
  const fresh = cached(city, TTL);
  if (fresh) return fresh;
  if (pending?.key === key) return pending.promise;
  if (Date.now() - (failedAt.get(key) || 0) < RETRY) throw new Error(t('天气服务暂时不可用', 'Weather unavailable'));
  const promise = request(city, key)
    .then((data) => { failedAt.delete(key); return data; })
    .catch((err) => { failedAt.set(key, Date.now()); throw err; })
    .finally(() => { if (pending?.promise === promise) pending = null; });
  pending = { key, promise };
  return promise;
}

async function request(city, key) {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: city.lat,
    longitude: city.lon,
    current: 'temperature_2m,weather_code,is_day',
    daily: 'temperature_2m_max,temperature_2m_min',
    timezone: 'auto',
    forecast_days: 1,
  });
  const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (!json?.current || !json?.daily) throw new Error(t('天气数据格式异常', 'Invalid weather data'));
  const data = {
    temp: json.current.temperature_2m,
    code: json.current.weather_code,
    isDay: json.current.is_day === 1,
    high: json.daily.temperature_2m_max[0],
    low: json.daily.temperature_2m_min[0],
  };
  if (pending?.key !== key) return data;
  local.weather = { key, t: Date.now(), data };
  saveLocal('weather');
  return data;
}
