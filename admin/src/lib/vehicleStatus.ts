/*
 * A car taken out of use by hand — it can't be booked or swapped in until it is set back to Available:
 *   Maintenance    being repaired (also set by a breakdown)
 *   Service        in for its regular service
 *   Not available  kept off for any other reason (the owner has it, papers, …)
 * Reserved / Ongoing follow the car's bookings by themselves.
 */
import type { VehicleStatus } from '../types';

export const OUT_OF_USE: VehicleStatus[] = ['Maintenance', 'Service', 'Not available'];

export const isOutOfUse = (s: VehicleStatus | string | undefined | null): boolean => !!s && (OUT_OF_USE as string[]).includes(s);

/** how it reads in a sentence: "… is under maintenance / in for service / not available" */
export const outOfUseText = (s: VehicleStatus | string | undefined | null): string =>
  s === 'Service' ? 'in for service' : s === 'Not available' ? 'not available' : 'under maintenance';
