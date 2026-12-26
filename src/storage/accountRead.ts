import { requestTimeout } from '../lib/requestTimeout';
import { accountSignal } from './accountIdentity';

/** Each page has its own deadline. All pages share the original account scope. */
export function accountRead<T>(start: (signal: AbortSignal) => PromiseLike<T>, scope = accountSignal()) {
  return requestTimeout(start, 15_000, scope);
}
