// Short test links: ctlab.pages.dev/48213 → the student page with that code filled in.
export function onRequest({ params, request, next }) {
  if (/^\d{5}$/.test(params.code)) return Response.redirect(new URL(`/?t=${params.code}`, request.url), 302);
  return next(); // anything else (/teacher, /style.css…) is a normal file
}
