// How many requests to the server have not been answered. A button that is off
// while one is open may be waiting for it (hooks/useFocusKeptOverWork.ts).

let open = 0;

export const requestOpened = (): void => { open += 1; };
export const requestAnswered = (): void => { open = Math.max(0, open - 1); };
export const requestsOpen = (): number => open;
