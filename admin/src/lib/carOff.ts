import type { Booking, Vehicle } from '../types';
import { blocksAvailability } from './availability';
import { plannedSteps } from './exchange';
import { isOutOfUse, outOfUseText } from './vehicleStatus';

/**
 * A live booking (Confirmed / Ongoing) whose car has been taken out of use (Maintenance / Service /
 * Not available) — someone has to move it to another car, exchange the car or cancel it.
 * Looks at the booked car and any start cars still to come. A breakdown replacement already out
 * for the booking means it is being handled: no warning.
 */
export function carOffNote(b: Booking, vehicles: Vehicle[], hasReplacement = false): { vehicle: Vehicle; text: string } | null {
  if (!blocksAvailability(b) || hasReplacement) return null;
  const ids = [...plannedSteps(b).map((e) => e.fromVehicleId).filter(Boolean), b.vehicleId];
  for (const id of ids) {
    const v = vehicles.find((x) => x.id === id);
    if (v && isOutOfUse(v.status)) {
      return { vehicle: v, text: `${v.brand} ${v.model} (${v.vehicleNumber}) is ${outOfUseText(v.status)} — ${b.status === 'Ongoing' ? 'exchange the car or end the rental' : 'move this booking to another car or cancel it'}.` };
    }
  }
  return null;
}

/** The live bookings that would need another car if this vehicle is taken out of use */
export const liveBookingsOf = (vehicleId: string, bookings: Booking[]) =>
  bookings.filter((b) => blocksAvailability(b) && (b.vehicleId === vehicleId || plannedSteps(b).some((e) => e.fromVehicleId === vehicleId)))
    .sort((a, c) => a.startDate.localeCompare(c.startDate));
