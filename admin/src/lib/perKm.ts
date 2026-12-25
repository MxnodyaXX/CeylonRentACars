import type { Vehicle } from '../types';

/*
 * Cars charged only by the km (electric cars): no daily rent and no free km — the customer pays the
 * car's rate for every km driven. Kept in the car's usual price fields, so the whole km machinery
 * (return form, extra-km charge, invoice, owner share from the final bill) works unchanged:
 *   dailyRent 0 · includedKmPerDay 0 · extraKmRate = Rs per km
 * The booking's total stays Rs 0 until the return; the km charge at the return is the bill.
 */
type Priced = Pick<Vehicle, 'dailyRent' | 'includedKmPerDay' | 'extraKmRate'>;

export const isPerKm = (v?: Partial<Priced> | null): boolean =>
  !!v && !v.dailyRent && v.includedKmPerDay === 0 && (v.extraKmRate ?? 0) > 0;

/** "Rs 120 / km" for a per-km car, else "Rs 9,000 / day" */
export const rateText = (v: Priced, short = false): string =>
  isPerKm(v) ? `Rs ${(v.extraKmRate ?? 0).toLocaleString()}${short ? '/km' : ' / km'}` : `Rs ${v.dailyRent.toLocaleString()}${short ? '/day' : ' / day'}`;

/** The price fields of a per-km car */
export const perKmFields = (rate: number): Priced => ({ dailyRent: 0, includedKmPerDay: 0, extraKmRate: rate });
