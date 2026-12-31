/* What every page needs: the masters, and the settings for those allowed to change them. Filled from the
   server at sign-in and on every page change (session.jsx). Documents are never kept here; pages ask for
   the ones they show (lib/useApi.js).

   The object is changed in place through `mutate()`, which then tells every subscribed component to
   re-render. Components subscribe by calling `useDB()`. */
import { useSyncExternalStore } from 'react';

export const db = { departments: [], programs: [], docTypes: [], metaFields: [], settings: null };

let version = 0;
const listeners = new Set();
function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Apply a change to the data and re-render every component that reads it. */
export function mutate(change) {
  change(db);
  version += 1;
  listeners.forEach((listener) => listener());
}

/** Read the data inside a component; the component re-renders after every `mutate()`. */
export function useDB() {
  useSyncExternalStore(subscribe, () => version);
  return db;
}
