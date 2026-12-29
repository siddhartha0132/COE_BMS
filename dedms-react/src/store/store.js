/* In-memory data store. It stands in for the backend: swap `createDB()` and the functions in
   actions.js for API calls and the pages keep working.

   The data object is changed in place through `mutate()`, which then tells every subscribed
   component to re-render. Components subscribe by calling `useDB()`. */
import { useSyncExternalStore } from 'react';
import { createDB } from '../data/sampleData';

export const db = createDB();

let version = 0;
const listeners = new Set();
function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Apply a change to the data and re-render every component that reads it. */
export function mutate(change) {
  const result = change(db);
  version += 1;
  listeners.forEach((listener) => listener());
  return result;
}

/** Read the data inside a component; the component re-renders after every `mutate()`. */
export function useDB() {
  useSyncExternalStore(subscribe, () => version);
  return db;
}
