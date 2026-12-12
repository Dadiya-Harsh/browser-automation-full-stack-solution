import { MODAL_FORCE_VALUE, MODAL_QUERY_PARAM, MODAL_RANDOM_PROBABILITY, MODAL_SUPPRESS_VALUE } from "../config";

// `?modal=1` forces the consent dialog, `?modal=0` suppresses it, anything else is random.
export function shouldShowConsentModal(search: string, random: () => number = Math.random): boolean {
  const flag = new URLSearchParams(search).get(MODAL_QUERY_PARAM);
  if (flag === MODAL_FORCE_VALUE) return true;
  if (flag === MODAL_SUPPRESS_VALUE) return false;
  return random() < MODAL_RANDOM_PROBABILITY;
}
