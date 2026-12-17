import { notify } from '../components/ui';
export interface Here { lat: number; lng: number; accuracy: number }
/** Where this phone is. Explains what to do when the browser will not say. */
export async function locate(timeout = 20000, quiet = false): Promise<Here | null> {
  try {
    const p = await new Promise<GeolocationPosition>((ok, no) => (navigator.geolocation ? navigator.geolocation.getCurrentPosition(ok, no, { enableHighAccuracy: true, timeout, maximumAge: 10000 }) : no(new Error('none'))));
    return { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
  } catch (e: any) {
    if (!quiet) notify('error', e?.code === 1 ? 'AMINI cannot see your location. Allow location for this site in your browser, then try again.' : 'Your location was not found. Step outside for a moment and try again.');
    return null;
  }
}
