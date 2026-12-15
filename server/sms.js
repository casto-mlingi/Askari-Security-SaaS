// Text messages through Africa's Talking. Without AT_USERNAME and AT_API_KEY nothing is sent.
const USER = process.env.AT_USERNAME, KEY = process.env.AT_API_KEY, FROM = process.env.AT_SENDER_ID;
const URL_ = USER === 'sandbox' ? 'https://api.sandbox.africastalking.com/version1/messaging' : 'https://api.africastalking.com/version1/messaging';
export const smsReady = !!(USER && KEY);

export const toE164 = phone => { const d = String(phone || '').replace(/\D/g, ''); return d.length === 12 && d.startsWith('255') ? `+${d}` : d.length === 10 && d.startsWith('0') ? `+255${d.slice(1)}` : d.length === 9 ? `+255${d}` : null; };

/** Sends in the background, so a slow network never holds up the control room. */
export function sms(phone, message) {
  const to = toE164(phone);
  if (!smsReady || !to) return;
  fetch(URL_, {
    method: 'POST', signal: AbortSignal.timeout(15000), headers: { apiKey: KEY, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: USER, to, message: message.slice(0, 300), ...(FROM ? { from: FROM } : {}) }),
  }).then(r => { if (!r.ok) console.warn('[sms] gateway answered', r.status); }).catch(e => console.warn('[sms]', e.message));
}
