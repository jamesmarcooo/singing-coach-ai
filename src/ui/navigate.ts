/** Goes to a hash route, adding a history entry. */
export function navigate(hash: `#/${string}`): void {
  window.location.hash = hash;
}

/** Goes to a hash route in place of the current entry, so Back doesn't bounce off a redirect. */
export function redirect(hash: `#/${string}`): void {
  window.location.replace(hash);
}
