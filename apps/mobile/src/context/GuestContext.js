import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './AuthContext';
import { navigationRef } from '../navigation/navigationRef';

// Guest browsing is a presentation mode for the signed-out user, NOT a session.
//
//  - It lives in React state only. It is never written to AsyncStorage or
//    SecureStore, never produces or reads a token, and a restart returns the
//    user to Landing.
//  - It can never be `isLoggedIn`. RootNavigator mounts the guest stack only
//    while `isLoggedIn` is false, and this provider clears itself the moment a
//    real session appears, so signing in or registering always lands on the
//    authenticated stack.
//  - The data a guest sees comes from the public, read-only API (see
//    api/publicCatalogService.js). Nothing the client decides here unlocks
//    anything on the server.
const GuestContext = createContext({
  isGuestBrowsing: false,
  enterGuestBrowsing: () => {},
  exitGuestBrowsing: () => {},
  leaveGuestTo: () => {},
});

export function GuestProvider({ children }) {
  const { isLoggedIn } = useAuth();
  const [browsing, setBrowsing] = useState(false);
  const [pendingRoute, setPendingRoute] = useState(null);

  useEffect(() => {
    if (isLoggedIn) setBrowsing(false);
  }, [isLoggedIn]);

  // Ends guest browsing and then opens a signed-out screen (Login / Register).
  // The destination is applied only after the signed-out stack has mounted, so
  // the navigate call never targets the guest stack that is being torn down.
  const leaveGuestTo = useCallback((routeName) => {
    setPendingRoute(routeName);
    setBrowsing(false);
  }, []);

  useEffect(() => {
    if (!browsing && pendingRoute && !isLoggedIn && navigationRef.isReady()) {
      navigationRef.navigate(pendingRoute);
      setPendingRoute(null);
    }
  }, [browsing, pendingRoute, isLoggedIn]);

  const enterGuestBrowsing = useCallback(() => setBrowsing(true), []);
  const exitGuestBrowsing = useCallback(() => setBrowsing(false), []);

  const value = useMemo(
    () => ({
      // Defence in depth: even if state were stale, a signed-in user is never a guest.
      isGuestBrowsing: browsing && !isLoggedIn,
      enterGuestBrowsing,
      exitGuestBrowsing,
      leaveGuestTo,
    }),
    [browsing, isLoggedIn, enterGuestBrowsing, exitGuestBrowsing, leaveGuestTo]
  );

  return <GuestContext.Provider value={value}>{children}</GuestContext.Provider>;
}

export function useGuest() {
  return useContext(GuestContext);
}
