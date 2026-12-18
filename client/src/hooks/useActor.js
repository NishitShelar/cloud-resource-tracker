import { useState } from 'react';

const STORAGE_KEY = 'tracker.actor';

/**
 * "Who am I?" for the audit trail. It is a name the person types, remembered in this browser.
 * This is attribution, not login: nothing proves the person is who they say they are.
 */
export function useActor() {
  const [actor, setActorState] = useState(() => localStorage.getItem(STORAGE_KEY) ?? '');

  function setActor(value) {
    setActorState(value);
    localStorage.setItem(STORAGE_KEY, value);
  }

  return [actor.trim(), actor, setActor];
}
