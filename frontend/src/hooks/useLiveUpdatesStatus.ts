import { createContext, useContext } from 'react';

type LiveUpdatesStatus = { present: boolean; connected: boolean; domains: readonly string[] };

export const LiveUpdatesContext = createContext<LiveUpdatesStatus>({ present: false, connected: false, domains: [] });
export default function useLiveUpdatesStatus() { return useContext(LiveUpdatesContext); }
