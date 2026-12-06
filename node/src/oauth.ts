import crypto from 'crypto';

/**
 * OAuth1 signing for WooCommerce REST.
 *
 * WooCommerce accepts Basic auth over HTTPS, but over HTTP it only accepts OAuth1.
 * This function signs requests when HTTPS is not available, so local development
 * (http://localhost) works too.
 */

/** RFC3986 percent-encoding as required by OAuth. */
function rfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!*'()]/g,
    (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase(),
  );
}

export function oauthAuthorization(
  method: string,
  url: string,
  consumerKey: string,
  consumerSecret: string,
): string {
  const parsed = new URL(url);
  const query: Record<string, string> = {};
  parsed.searchParams.forEach((value, key) => {
    query[key] = value;
  });

  const oauth: Record<string, string> = {
    oauth_consumer_key: consumerKey,
    oauth_nonce: crypto.randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_version: '1.0',
  };

  const all: Record<string, string> = { ...query, ...oauth };
  const paramString = Object.keys(all)
    .sort()
    .map((key) => `${rfc3986(key)}=${rfc3986(all[key])}`)
    .join('&');

  const baseUrl = url.split('?')[0];
  const baseString = [method.toUpperCase(), rfc3986(baseUrl), rfc3986(paramString)].join('&');
  const signingKey = `${rfc3986(consumerSecret)}&`;

  oauth.oauth_signature = crypto
    .createHmac('sha1', signingKey)
    .update(baseString)
    .digest('base64');

  return (
    'OAuth ' +
    Object.keys(oauth)
      .sort()
      .map((key) => `${rfc3986(key)}="${rfc3986(oauth[key])}"`)
      .join(', ')
  );
}
