import { readWatch } from './watchRequest';
export type ReservationWatchState = typeof ReservationWatchState[keyof typeof ReservationWatchState];


export const ReservationWatchState = {
  IDLE: 'IDLE',
  WAITING: 'WAITING',
  SUBMITTING: 'SUBMITTING',
  PENDING: 'PENDING',
  CONFIRMED: 'CONFIRMED',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'EXPIRED',
  STOPPED: 'STOPPED',
  CHECK_RESULT: 'CHECK_RESULT',
} as const;

export interface ReservationWatch {
  state: ReservationWatchState;
  /** @nullable */
  id?: string | null;
  /**
     * @maxLength 150
     * @nullable
     */
  name?: string | null;
  /** @nullable */
  date?: string | null;
  /** @nullable */
  from?: string | null;
  /** @nullable */
  until?: string | null;
  /**
     * @minimum 0
     * @maximum 20
     */
  guests?: number;
  expiresAt?: number;
  /** @nullable */
  time?: string | null;
}

export type ReadReservationWatch200 = {
  success: true;
  data: ReservationWatch;
};

type SecondParameter<T extends (...args: never) => unknown> = Parameters<T>[1];


  export const getReserve = () => {
const readReservationWatch = (

 options?: SecondParameter<typeof readWatch<ReadReservationWatch200>>,) => {
      return readWatch<ReadReservationWatch200>(
      {url: `/api/ai/reservation-watch`, method: 'GET'
    },
      options);
    }

return {readReservationWatch}};
export type ReadReservationWatchResult = NonNullable<Awaited<ReturnType<ReturnType<typeof getReserve>['readReservationWatch']>>>
