import { beforeEach, describe, expect, it } from 'vitest';
import { useStore, unavailableReason } from '../../src/store/useStore';
import { isOutOfUse, outOfUseText } from '../../src/lib/vehicleStatus';
import type { Vehicle } from '../../src/types';

const car = (id: string, status: Vehicle['status']) => ({ id, brand: 'Toyota', model: 'Aqua', vehicleNumber: id, status } as Vehicle);

describe('a car taken out of use — Maintenance, Service, Not available', () => {
  beforeEach(() => {
    useStore.setState({ bookings: [], vehicles: [car('a', 'Available'), car('m', 'Maintenance'), car('s', 'Service'), car('n', 'Not available')] });
  });

  it('only those three are out of use', () => {
    expect(['Available', 'Reserved', 'Ongoing', 'Maintenance', 'Service', 'Not available'].map(isOutOfUse)).toEqual([false, false, false, true, true, true]);
    expect(outOfUseText('Service')).toBe('in for service');
    expect(outOfUseText('Not available')).toBe('not available');
  });

  it("can't be booked for any dates, and says why", () => {
    const free = (id: string) => useStore.getState().isVehicleAvailable(id, '2027-01-10', '2027-01-12');
    expect(['a', 'm', 's', 'n'].map(free)).toEqual([true, false, false, false]);
    expect(unavailableReason('s', '2027-01-10', '2027-01-12')).toEqual({ kind: 'maintenance', status: 'Service' });
    expect(unavailableReason('n', '2027-01-10', '2027-01-12')).toEqual({ kind: 'maintenance', status: 'Not available' });
  });

  it('a booking ending does not put it back to Available by itself', () => {
    useStore.getState().setVehicleStatus('s', 'Available');
    // setVehicleStatus is what bookings use to move a car along: a car out of use stays out of use
    expect(useStore.getState().vehicles.find((v) => v.id === 's')?.status).toBe('Service');
  });
});
