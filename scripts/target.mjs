// Imported first by every script that creates and deletes data through the API.
// They run against a local server only; pointing one at the live site needs LIVE=1 on purpose.
const url = process.argv[2] || '';
if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/.test(url) && process.env.LIVE !== '1') {
  console.error(`Refusing to run against ${url || '(no URL)'}: this script creates and deletes accounts, classes and tests.
Use a local server (e.g. http://127.0.0.1:8788), or set LIVE=1 if you really mean that site.`);
  process.exit(1);
}
