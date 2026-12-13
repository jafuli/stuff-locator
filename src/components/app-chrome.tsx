"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

interface AppChromeValue {
  navHidden: boolean;
  setNavHidden: (hidden: boolean) => void;
}

const AppChromeContext = createContext<AppChromeValue | null>(null);

/**
 * State the (app) layout's frame shares with the pages inside it. Today
 * that is one thing: whether the floating nav is hidden, which the guided
 * onboarding asks for while it runs (for every household, not only demos).
 * The wizard is the one way forward and has its own "Skip guided setup", so
 * tabs and the household button under it would be a second, unguided exit.
 *
 * The nav lives in the layout, above the Stuff views shell whose
 * RegisterStuffView already says "onboarding", so the signal has to be lifted
 * to here; see useHideNavWhile.
 */
export function AppChromeProvider({ children }: { children: ReactNode }) {
  const [navHidden, setNavHidden] = useState(false);
  const value = useMemo(() => ({ navHidden, setNavHidden }), [navHidden]);
  return <AppChromeContext.Provider value={value}>{children}</AppChromeContext.Provider>;
}

/** Whether the floating nav should be hidden. False outside the provider. */
export function useNavHidden(): boolean {
  return useContext(AppChromeContext)?.navHidden ?? false;
}

/**
 * Hides the floating nav while `hidden` is true and this component is
 * mounted; shows it again on unmount. A no-op outside the provider (a
 * component test rendering a page on its own).
 */
export function useHideNavWhile(hidden: boolean): void {
  const setNavHidden = useContext(AppChromeContext)?.setNavHidden;
  useEffect(() => {
    if (!setNavHidden) {
      return;
    }
    setNavHidden(hidden);
    return () => {
      setNavHidden(false);
    };
  }, [setNavHidden, hidden]);
}
